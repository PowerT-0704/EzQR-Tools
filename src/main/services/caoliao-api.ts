import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { MAX_QR_SOURCE_BYTES } from '../../shared/constants'
import type { ApiConfig, ApiStatus, QrOptions } from '../../shared/types'
import { AppError } from './errors'
import { decodePixels } from './pixel-png'

const MAX_DECODE_RESPONSE_BYTES = 4 * 1024 * 1024
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex')

interface DecodePayload {
  code?: number
  message?: string
  data?: {
    contents?: unknown[]
  }
}

async function readLimitedBody(response: Response, limit: number, signal: AbortSignal): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  const cancel = (): void => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    if (Number(response.headers.get('content-length')) > limit) {
      throw new AppError('API_RESPONSE_TOO_LARGE', '服务器返回的数据过大，已停止接收')
    }
    while (true) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) return Buffer.concat(chunks, total)
      total += value.byteLength
      if (total > limit) throw new AppError('API_RESPONSE_TOO_LARGE', '服务器返回的数据过大，已停止接收')
      chunks.push(value)
    }
  } catch (error) {
    cancel()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export type PngValidator = (bytes: Uint8Array) => Promise<void>

export class CaoliaoApi {
  constructor(private readonly config: ApiConfig, private readonly validatePng?: PngValidator) {}

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': 'EzQR-Tools/7.5.0'
    }
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`
    return headers
  }

  private checkStatus(response: Response): void {
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        'API_AUTH',
        `接口密钥无效或权限不足（HTTP ${response.status}）`
      )
    }
    if (response.status === 414) {
      throw new AppError('CONTENT_TOO_LONG', '内容过长，服务器拒绝处理，请缩短文本后重试')
    }
    if (!response.ok) {
      throw new AppError('API_HTTP', `服务器返回异常（HTTP ${response.status}）`)
    }
  }

  private async request(
    url: string,
    init: RequestInit,
    timeoutMilliseconds: number,
    limit: number
  ): Promise<Buffer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMilliseconds)
    try {
      const response = await fetch(url, { ...init, signal: controller.signal })
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined)
        this.checkStatus(response)
      }
      return await readLimitedBody(response, limit, controller.signal)
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new AppError('NETWORK_TIMEOUT', '请求超时，请检查网络后重试')
      }
      if (error instanceof AppError) throw error
      throw new AppError('NETWORK_ERROR', '无法连接服务器，请检查网络连接后重试')
    } finally {
      clearTimeout(timer)
    }
  }

  async decodeImage(filePath: string): Promise<string[]> {
    let bytes: Buffer
    try {
      bytes = await readFile(filePath)
    } catch (error) {
      throw new AppError(
        'IMAGE_READ',
        `无法读取图片文件：${error instanceof Error ? error.message : String(error)}`
      )
    }

    return this.decodeBytes(bytes, path.basename(filePath))
  }

  async decodeBytes(bytes: Uint8Array, name: string): Promise<string[]> {
    if (!bytes.byteLength) throw new AppError('IMAGE_READ', '图片文件为空，请选择其他图片')
    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
      path.basename(name) || 'QRCode.png'
    )

    const response = await this.request(
      `${this.config.baseUrl}/read-qr-code`,
      {
        method: 'POST',
        headers: this.headers(),
        body: form
      },
      90_000,
      MAX_DECODE_RESPONSE_BYTES
    )

    let payload: DecodePayload
    try {
      payload = JSON.parse(new TextDecoder().decode(response)) as DecodePayload
    } catch {
      throw new AppError('API_INVALID_RESPONSE', '服务器返回内容无法解析')
    }
    if (!payload || typeof payload.code !== 'number') {
      throw new AppError('API_INVALID_RESPONSE', '服务器返回的二维码内容格式无效')
    }
    if (payload.code !== 0) {
      throw new AppError(
        'DECODE_FAILED',
        `解码失败：${payload.message || '未知错误'}`
      )
    }
    const contents = payload.data?.contents ?? []
    if (!Array.isArray(contents) || contents.some((item) => typeof item !== 'string')) {
      throw new AppError('API_INVALID_RESPONSE', '服务器返回的二维码内容格式无效')
    }
    return contents as string[]
  }

  async generateQr(
    content: string,
    qr: QrOptions,
    timeoutMilliseconds = 30_000
  ): Promise<Buffer> {
    if (!content.trim()) throw new AppError('EMPTY_CONTENT', '二维码内容不能为空')

    const params = new URLSearchParams({
      data: content,
      format: 'png',
      error_correction: qr.errorCorrection,
      border: String(qr.border),
      size: `${qr.size}x${qr.size}`
    })
    const bytes = await this.request(
      `${this.config.baseUrl}/create-qr-code?${params.toString()}`,
      { method: 'GET', headers: this.headers() },
      timeoutMilliseconds,
      MAX_QR_SOURCE_BYTES
    )
    if (!bytes.byteLength) {
      throw new AppError('EMPTY_RESPONSE', '服务器返回了空数据，请稍后重试')
    }
    // A truncated stream may still decode if only the mandatory IEND chunk was lost.
    if (!bytes.subarray(-PNG_END.length).equals(PNG_END)) {
      throw new AppError('INVALID_IMAGE', '服务器返回的 PNG 文件不完整，请重试')
    }
    if (this.validatePng) await this.validatePng(bytes)
    else decodePixels(bytes)
    return bytes
  }

  async checkConnection(): Promise<ApiStatus> {
    try {
      await this.generateQr(
        'EzQR-Tools',
        { size: 64, errorCorrection: 'L', border: 1 },
        Math.max(10_000, this.config.timeoutSeconds * 1000)
      )
      return {
        ok: true,
        message: this.config.apiKey
          ? '已连接（密钥模式，接口正常）'
          : '已连接（免密钥模式）',
        checkedAt: new Date().toISOString()
      }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '接口检测失败',
        checkedAt: new Date().toISOString()
      }
    }
  }
}

