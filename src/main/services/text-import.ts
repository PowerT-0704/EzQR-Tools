import path from 'node:path'
import { spawn } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import type { TextImportResult } from '../../shared/types'
import { XMLParser } from 'fast-xml-parser'
import { MAX_TEXT_FILE_BYTES, UI_TEXT_LIMIT } from '../../shared/constants'

const PLAIN_TEXT_SUFFIXES = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.log',
  '.csv',
  '.tsv',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.ini',
  '.cfg',
  '.yml',
  '.yaml',
  '.sql',
  '.bat',
  '.cmd',
  '.ps1',
  '.py',
  '.js',
  '.css'
])
const OFFICE_SUFFIXES = new Set(['.docx', '.docm', '.odt'])
const SUPPORTED_SUFFIXES = new Set([
  ...PLAIN_TEXT_SUFFIXES,
  ...OFFICE_SUFFIXES,
  '.doc',
  '.rtf'
])
const ENCODINGS = ['utf-8', 'gb18030', 'big5', 'windows-1252'] as const

export interface TextExtractionResult {
  excessLength?: number
  ok: boolean
  text: string
  message: string
  name: string
}

function normalizeText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2)
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      swapped[index - 2] = bytes[index + 1] ?? 0
      swapped[index - 1] = bytes[index] ?? 0
    }
    return new TextDecoder('utf-16le').decode(swapped)
  }
  for (const encoding of ENCODINGS) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      // 尝试下一种常见编码。
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

function stripRtf(bytes: Uint8Array): string {
  let text = new TextDecoder('latin1').decode(bytes)
  text = text.replace(/\\'([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  )
  text = text.replace(/\\u(-?\d+)\??/g, (_, value: string) =>
    String.fromCharCode(Number(value) % 65536)
  )
  text = text.replace(/\{\\\*.*?\}/gs, '')
  text = text.replace(/\\(?:par|line)\b ?/g, '\n')
  text = text.replace(/\\tab\b ?/g, '\t')
  text = text.replace(/\\[a-zA-Z]+-?\d* ?/g, '')
  text = text.replace(/\\\{/g, '{').replace(/\\\}/g, '}').replace(/\\\\/g, '\\')
  text = text.replace(/[{}]/g, '')
  return text.trim()
}

class DocumentTooLong extends Error {
  constructor(readonly length: number) {
    super('文档正文超过 ' + UI_TEXT_LIMIT + ' 字符，请精简后重试')
  }
}

const MAX_DOCUMENT_XML_BYTES = 16 * 1024 * 1024
const MAX_DOCUMENT_ENTRIES = 10_000

function readDocumentXml(bytes: Uint8Array, name: string): string {
  let entries = 0
  let expectedSize: number | undefined
  // Skip attachments before inflation. fflate allocates the declared originalSize.
  const files = unzipSync(bytes, {
    filter(file) {
      if (++entries > MAX_DOCUMENT_ENTRIES) throw new Error('文档中的文件数量过多')
      if (file.name !== name) return false
      if (expectedSize !== undefined) throw new Error('文档包含重复正文')
      if (!Number.isSafeInteger(file.originalSize) || file.originalSize < 0 ||
        file.originalSize > MAX_DOCUMENT_XML_BYTES || file.size > MAX_TEXT_FILE_BYTES) {
        throw new Error('文档正文过大，请精简后重试')
      }
      expectedSize = file.originalSize
      return true
    }
  })
  const body = files[name]
  if (!body) throw new Error('文档缺少 ' + name)
  if (body.length !== expectedSize) throw new Error('文档正文长度不正确')
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(body)
  if (/<!DOCTYPE\b/i.test(xml)) throw new Error('不支持带自定义实体的文档')
  return xml
}

function extractOfficeText(bytes: Uint8Array, odt: boolean): string {
  const xml = readDocumentXml(bytes, odt ? 'content.xml' : 'word/document.xml')
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: !odt,
    removeNSPrefix: true,
    trimValues: false,
    parseTagValue: false
  })
  const nodes: unknown = parser.parse(xml)
  const output: string[] = []
  let length = 0
  let paragraphs = 0
  function append(text: string): void {
    length += text.length
    if (length > UI_TEXT_LIMIT) throw new DocumentTooLong(length)
    output.push(text)
  }

  // Ordered nodes keep mixed runs, hyperlinks, explicit whitespace and empty paragraphs intact.
  function visit(children: unknown, inParagraph = false, inText = false): void {
    if (!Array.isArray(children)) return
    for (const node of children as Record<string, unknown>[]) {
      for (const [tag, value] of Object.entries(node)) {
        if (tag === ':@' || tag === 'del' || tag === 'pPr' || tag === 'rPr') continue
        if (tag === 'p' || (odt && tag === 'h')) {
          if (paragraphs++) append('\n')
          visit(value, true)
        } else if (tag === '#text') {
          if (inParagraph && (odt || inText) && typeof value === 'string') append(value)
        } else if (inParagraph && tag === 'tab') {
          append('\t')
        } else if (inParagraph && (tag === 'br' || tag === 'cr' || tag === 'line-break')) {
          append('\n')
        } else if (inParagraph && odt && tag === 's') {
          const attributes = node[':@'] as Record<string, string> | undefined
          const count = Number(attributes?.['@_c'] ?? 1)
          if (!Number.isSafeInteger(count) || count < 1) {
            throw new Error('文档空格数量无效或超出上限')
          }
          if (count > UI_TEXT_LIMIT - length) throw new DocumentTooLong(length + count)
          append(' '.repeat(count))
        } else {
          visit(value, inParagraph, tag === 't')
        }
      }
    }
  }

  visit(nodes)
  return output.join('')
}

async function runPowerShell(command: string, filePath: string, timeout = 60_000): Promise<string> {
  const encoded = Buffer.from(command, 'utf16le').toString('base64')
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        env: { ...process.env, QRTOOL_DOC_PATH: filePath }
      }
    )
    const chunks: Buffer[] = []
    const errors: Buffer[] = []
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('读取 Word 文档超时'))
    }, timeout)
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new Error(Buffer.concat(errors).toString('utf8') || 'Word 调用失败'))
        return
      }
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

async function extractDoc(filePath: string): Promise<string> {
  const script = [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    '$word=New-Object -ComObject Word.Application',
    '$word.Visible=$false',
    'try {',
    '  $word.AutomationSecurity=3',
    '  $word.DisplayAlerts=0',
    '  $doc=$word.Documents.Open($env:QRTOOL_DOC_PATH,$false,$true)',
    '  $text=$doc.Content.Text',
    '  $doc.Close($false)',
    '  Write-Output $text',
    '} finally {',
    '  $word.Quit()',
    '}'
  ].join(';')
  return runPowerShell(script, filePath)
}

export async function extractText(filePath: string): Promise<TextExtractionResult> {
  const target = path.resolve(filePath)
  const name = path.basename(target)
  const suffix = path.extname(target).toLowerCase()
  if (!SUPPORTED_SUFFIXES.has(suffix)) {
    return {
      ok: false,
      text: '',
      message: `暂不支持 ${suffix || '该'} 格式，可选：txt / md / json / docx / odt 等`,
      name
    }
  }
  try {
    const info = await stat(target)
    if (!info.isFile()) {
      return { ok: false, text: '', message: `文件不存在：${target}`, name }
    }
    if (info.size > MAX_TEXT_FILE_BYTES) {
      return {
        ok: false,
        text: '',
        message: `文件过大（${(info.size / 1024 / 1024).toFixed(1)} MB），请精简到 5 MB 以内`,
        name
      }
    }
    let text: string
    if (suffix === '.doc') {
      text = await extractDoc(target)
    } else {
      const bytes = await readFile(target)
      if (bytes.byteLength > MAX_TEXT_FILE_BYTES) throw new Error('文件过大，请精简到 5 MB 以内')
      if (suffix === '.rtf') text = stripRtf(bytes)
      else if (OFFICE_SUFFIXES.has(suffix)) text = extractOfficeText(bytes, suffix === '.odt')
      else text = decodeText(bytes)
    }
    text = normalizeText(text)
    if (!text.trim()) {
      return { ok: false, text: '', message: '文件内容为空或无法提取文字', name }
    }
    return { ok: true, text, message: '', name }
  } catch (error) {
    if (error instanceof DocumentTooLong) {
      return { ok: false, text: '', message: error.message, name, excessLength: error.length }
    }
    const hint =
      suffix === '.doc'
        ? '未能读取 .doc（需要本机安装 Word），建议另存为 .docx 或 .txt 后重试'
        : `读取失败：${error instanceof Error ? error.message : String(error)}`
    return { ok: false, text: '', message: hint, name }
  }
}

export async function importTextFile(filePath: string): Promise<TextImportResult> {
  const extracted = await extractText(filePath)
  if (!extracted.ok) {
    return {
      ok: false,
      tooLong: extracted.excessLength !== undefined,
      chars: extracted.excessLength ?? 0,
      name: extracted.name,
      text: '',
      message: extracted.message
    }
  }
  const chars = extracted.text.length
  if (chars > UI_TEXT_LIMIT) {
    return {
      ok: false,
      tooLong: true,
      chars,
      name: extracted.name,
      text: '',
      message: `内容过长（${chars} 字符，超过界面 ${UI_TEXT_LIMIT} 字符上限），请精简后重试`
    }
  }
  return {
    ok: true,
    tooLong: false,
    chars,
    name: extracted.name,
    text: extracted.text,
    message: ''
  }
}
