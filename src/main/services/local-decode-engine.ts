import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { prepareZXingModule, purgeZXingModule, readBarcodes, ZXING_WASM_SHA256 } from 'zxing-wasm/reader'
import { AppError } from './errors'
import { validateNormalizedPng } from './image-input'
import type { PixelImage } from './pixel-png'
import type { ImageBytes } from './qr-code-engine'

const decoderRequire = createRequire(import.meta.url)
let readerReady: Promise<void> | undefined

function loadReader(): Promise<void> {
  readerReady ??= (async () => {
    const wasmPath = decoderRequire.resolve('zxing-wasm/reader/zxing_reader.wasm')
    const bytes = await readFile(wasmPath)
    if (createHash('sha256').update(bytes).digest('hex') !== ZXING_WASM_SHA256) {
      throw new Error('WASM 文件校验失败')
    }
    await prepareZXingModule({
      overrides: {
        wasmBinary: Uint8Array.from(bytes).buffer,
        // Never allow the library's default CDN locator to become a fallback.
        locateFile: () => wasmPath
      },
      fireImmediately: true
    })
  })().catch(() => {
    purgeZXingModule()
    readerReady = undefined
    throw new AppError('LOCAL_DECODE_UNAVAILABLE', '本地解析组件加载失败，请重试；若持续失败，请重新安装应用。图片未上传。')
  })
  return readerReady
}

export class LocalDecodeEngine {
  async decode(image: ImageBytes): Promise<string[]> {
    return (await this.locate(image)).map((item) => item.text)
  }

  async locate(image: ImageBytes, pixels?: PixelImage): Promise<{ x: number; y: number; text: string }[]> {
    validateNormalizedPng(image.bytes)
    // The mini-code pass already decoded the normalized PNG. Reuse that exact
    // RGBA view in the worker, including any offset into a pooled Node buffer.
    if (pixels) {
      const header = new DataView(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength)
      if (pixels.width !== header.getUint32(16) || pixels.height !== header.getUint32(20) ||
          pixels.data.byteLength !== pixels.width * pixels.height * 4) {
        throw new AppError('INVALID_IMAGE', '图片尺寸和像素数据不一致，请重新选择')
      }
    }
    await loadReader()
    try {
      const input = pixels && pixels.data.buffer instanceof ArrayBuffer ? {
        width: pixels.width,
        height: pixels.height,
        colorSpace: 'srgb' as const,
        data: new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength)
      } : image.bytes
      const results = await readBarcodes(input, {
        formats: ['QRCode'],
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        textMode: 'Plain'
      })
      const top = (result: (typeof results)[number]): number =>
        Math.min(...Object.values(result.position).map((point) => point.y))
      const left = (result: (typeof results)[number]): number =>
        Math.min(...Object.values(result.position).map((point) => point.x))
      return results.filter((result) => result.isValid)
        .sort((a, b) => top(a) - top(b) || left(a) - left(b))
        .map((result) => ({ x: left(result), y: top(result), text: result.text }))
    } catch {
      throw new AppError('LOCAL_DECODE_FAILED', '本地解析失败：图片可能已损坏，请重新选择或转换图片后重试。图片未上传。')
    }
  }
}
