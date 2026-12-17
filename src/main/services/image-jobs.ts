import { createHash } from 'node:crypto'
import type { ConversionMode, QrExportFormat, QrSettings, ScanInfo, ScanTarget } from '../../shared/types'
import { AppError } from './errors'
import { convertPng } from './image-conversion'
import { LocalDecodeEngine } from './local-decode-engine'
import { LocalQrEngine } from './local-qr-engine'
import { detectMiniCodes, renderMiniCode } from './mini-code'
import { decodeMiniPayload } from './mini-payload'
import { verifySquare } from './square-proof'
import { decodePixels } from './pixel-png'

export interface ImageJobs {
  validatePng: { input: { bytes: Uint8Array }; output: void }
  encode: { input: { content: string; qr: QrSettings; format: QrExportFormat; verify?: boolean }; output: Uint8Array }
  convert: { input: { bytes: Uint8Array; mode: ConversionMode }; output: ReturnType<typeof convertPng> }
  scan: {
    input: {
      bytes: Uint8Array
      rebuild?: { qr: QrSettings; format: QrExportFormat; targetIndex?: number; fingerprint?: string }
    }
    output: ScanInfo & { index: number; bytes?: Uint8Array; online?: boolean; unrecognized?: boolean }
  }
}

const engine = new LocalQrEngine()
const reader = new LocalDecodeEngine()

export async function scanImage(
  { bytes, rebuild }: ImageJobs['scan']['input'],
  progress: (text: string) => void
): Promise<ImageJobs['scan']['output']> {
  const fingerprint = createHash('sha256').update(bytes).digest('hex')
  if (rebuild?.fingerprint !== undefined && fingerprint !== rebuild.fingerprint) {
    throw new AppError('TARGET_CHANGED', '图片已发生变化，请重新选择原图。未上传或保存。')
  }
  const image = decodePixels(bytes)
  const { width, height } = image
  const mini = detectMiniCodes(image)
  const standard = await reader.locate({ bytes, name: 'snapshot.png' }, image)
  // The only image ever eligible for upload is the exact snapshot screened here.
  if (rebuild?.qr.engine === 'caoliao' && !mini.length) {
    return { fingerprint, width, height, targets: [], index: rebuild.targetIndex ?? 0, online: true, unrecognized: !standard.length }
  }
  const positions: { x: number; y: number; target: ScanTarget; miniIndex?: number }[] =
    standard.map(({ x, y, text }) => ({ x, y, target: { kind: 'qr', text } }))
  if (mini.length) progress('正在本地解析小程序码并校验原始数据…')
  mini.forEach((code, miniIndex) => {
    const { x, y, verified } = code
    positions.push({ x, y, miniIndex, target: { kind: 'mini', verified, payload: decodeMiniPayload(code) } })
  })
  positions.sort((a, b) => a.y - b.y || a.x - b.x)
  if (!positions.length) throw new AppError('QR_NOT_FOUND', '未识别到二维码，请保留完整码图和四周留白后重试')
  const targets = positions.map(({ target }) => target)
  const first = targets.findIndex((item) => item.kind === 'qr' || item.verified)
  const index = rebuild?.targetIndex ?? Math.max(0, first)
  const summary = { fingerprint, width, height, targets, index }
  if (!rebuild) return summary
  const entry = positions[index]
  if (!entry) throw new AppError('TARGET_CHANGED', '图片中的码已变化，请重新选择图片')
  if (entry.target.kind === 'mini') {
    const code = mini[entry.miniIndex!]
    if (!code?.verified) throw new AppError('MINI_UNCERTAIN', '检测到疑似小程序码，但码点不完整。请使用清晰原图，图片未上传。')
    progress('正在本地重绘并校验小程序码…')
    return { ...summary, bytes: renderMiniCode(image, code, rebuild.qr.size, rebuild.format) }
  }
  progress('解析成功，正在本地生成高清二维码…')
  return { ...summary, bytes: await engine.encode(entry.target.text, rebuild.qr, rebuild.format) }
}

export type JobRequest = { [K in keyof ImageJobs]: { kind: K; input: ImageJobs[K]['input'] } }[keyof ImageJobs]

export async function processImage(job: JobRequest, progress: (text: string) => void) {
  switch (job.kind) {
    case 'validatePng':
      decodePixels(job.input.bytes)
      return
    case 'scan': return scanImage(job.input, progress)
    case 'encode': {
      const { content, qr, format, verify } = job.input
      const bytes = await engine.encode(content, qr, format)
      if (verify) {
        progress('正在本地回读方形码…')
        await verifySquare(bytes, format, content, reader)
      }
      return bytes
    }
    case 'convert': return convertPng(Buffer.from(job.input.bytes), job.input.mode)
  }
}
