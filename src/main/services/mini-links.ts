import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { UI_TEXT_LIMIT } from '../../shared/constants'
import type { GenerateRequest, MiniLinkRequest, MiniLinkResult } from '../../shared/types'
import { writeTextAtomic } from './atomic-file'
import { AppError } from './errors'
import { isSquareLink } from './mini-url'

export const MINI_LINK_FILE = 'mini-links.json'
const MAX_LINKS = 256
const MAX_FILE_BYTES = 3 * 1024 * 1024

export interface SquareIntent {
  key?: string
  // A null destination is a text-only export and can never be confirmed.
  target: string | null
}

interface SquarePreview {
  id: string
  square: SquareIntent
}

interface StoredLink {
  target: string
  verifiedAt: string
}

function payloadKey(payload: string): string {
  if (typeof payload !== 'string' || payload.length > UI_TEXT_LIMIT || !payload.trim() || /[\uD800-\uDFFF]/u.test(payload)) {
    throw new AppError('INVALID_PAYLOAD', '小程序码原文无效，请重新解析原图')
  }
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

export function prepareSquare(
  { squareLink, squareRaw, miniPayload, content }: Pick<GenerateRequest, 'squareLink' | 'squareRaw' | 'miniPayload' | 'content'>
): SquareIntent | null {
  if ((squareLink !== undefined && typeof squareLink !== 'boolean') ||
      (squareRaw !== undefined && typeof squareRaw !== 'boolean')) {
    throw new AppError('INVALID_REQUEST', '方形码生成方式无效')
  }
  if (!squareLink) {
    if (!squareRaw && miniPayload === undefined) return null
    throw new AppError('INVALID_REQUEST', '小程序码只能在本地生成方形码')
  }
  const key = miniPayload === undefined ? undefined : payloadKey(miniPayload)
  if (squareRaw === true) {
    if (!key || content !== miniPayload) throw new AppError('INVALID_PAYLOAD', '原文已变化，请重新解析小程序码')
    return { key, target: null }
  }
  if (!isSquareLink(content)) {
    throw new AppError('INVALID_LINK', '请粘贴有效的微信 URL Link 或已配置小程序跳转的网页链接')
  }
  return { key, target: content === miniPayload ? 'self' : content }
}

function invalidFile(): AppError {
  return new AppError('MINI_LINK_FILE', '小程序码关联文件损坏或过大，已保留原文件。请检查数据目录中的 mini-links.json。')
}

export async function readMiniLinks(file: string): Promise<Buffer | null> {
  try {
    const handle = await open(file, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > MAX_FILE_BYTES) throw invalidFile()
      const bytes = await handle.readFile()
      if (bytes.length > MAX_FILE_BYTES) throw invalidFile()
      return bytes
    } finally {
      await handle.close()
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function parseMiniLinks(bytes: Buffer): Map<string, StoredLink> {
  if (bytes.length > MAX_FILE_BYTES) throw invalidFile()
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw invalidFile()
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalidFile()
  const entries = Object.entries(data)
  if (entries.length > MAX_LINKS) throw invalidFile()
  const links = new Map<string, StoredLink>()
  for (const [key, value] of entries) {
    if (!/^[a-f0-9]{64}$/.test(key) || !value || typeof value !== 'object' ||
        Object.keys(value).length !== 2) throw invalidFile()
    const { target, verifiedAt } = value as StoredLink
    if (typeof verifiedAt !== 'string' || !Number.isFinite(Date.parse(verifiedAt)) ||
        new Date(verifiedAt).toISOString() !== verifiedAt ||
        (target !== 'self' && !isSquareLink(target))) throw invalidFile()
    links.set(key, { target, verifiedAt })
  }
  return links
}

export class MiniLinkStore {
  private readonly file: string
  private pending: Promise<void> = Promise.resolve()

  constructor(configDir: string) {
    this.file = path.join(configDir, MINI_LINK_FILE)
  }

  flush(): Promise<void> {
    return this.pending
  }

  run(request: MiniLinkRequest, preview?: SquarePreview | null): Promise<MiniLinkResult | null> {
    const task = this.pending.then(() => this.apply(request, preview))
    this.pending = task.then(() => undefined, () => undefined)
    return task
  }

  private async apply(request: MiniLinkRequest, preview?: SquarePreview | null): Promise<MiniLinkResult | null> {
    if (!request || !['lookup', 'confirm', 'forget'].includes(request.action)) {
      throw new AppError('INVALID_REQUEST', '小程序码关联操作无效')
    }
    const { action, payload, recordId } = request
    const key = payloadKey(payload)
    const bytes = await readMiniLinks(this.file)
    const links = bytes ? parseMiniLinks(bytes) : new Map<string, StoredLink>()
    let entry = links.get(key)
    if (entry?.target === 'self' && !isSquareLink(payload)) throw invalidFile()
    if (action === 'confirm') {
      // Resolve the destination from the verified preview, never from renderer-supplied link text.
      if (!preview || preview.id !== recordId || preview.square.key !== key) {
        throw new AppError('TARGET_CHANGED', '当前方形码预览已失效，请重新生成后再确认')
      }
      const { target } = preview.square
      if (target === null || !isSquareLink(target === 'self' ? payload : target)) {
        throw new AppError('INVALID_LINK', '文本方码不能作为跳转目标，请提供已实扫核对的网页链接')
      }
      entry = { target, verifiedAt: new Date().toISOString() }
      links.delete(key)
      links.set(key, entry)
      if (links.size > MAX_LINKS) links.delete(links.keys().next().value!)
    } else if (action === 'forget') {
      if (!links.delete(key)) return null
      entry = undefined
    }
    if (action !== 'lookup') {
      const raw = JSON.stringify(Object.fromEntries(links)) + '\n'
      if (Buffer.byteLength(raw) > MAX_FILE_BYTES) throw invalidFile()
      await writeTextAtomic(this.file, raw)
    }
    return entry ? { content: entry.target === 'self' ? payload : entry.target, verifiedAt: entry.verifiedAt } : null
  }
}
