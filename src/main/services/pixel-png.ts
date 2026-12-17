import { createRequire } from 'node:module'
import { AppError } from './errors'
import { validateNormalizedPng } from './image-input'

export interface PixelImage {
  width: number
  height: number
  data: Uint8Array
}

// Resolve the codec shipped by qrcode itself, independent of the dev-only test codec.
const runtimeRequire = createRequire(import.meta.url)
const { PNG } = createRequire(runtimeRequire.resolve('qrcode'))('pngjs') as typeof import('pngjs')

export function decodePixels(bytes: Uint8Array): PixelImage {
  validateNormalizedPng(bytes)
  const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!png.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) {
    throw new AppError('INVALID_IMAGE', 'PNG 文件不完整或已损坏，请重新选择')
  }
  try {
    const { width, height, data } = PNG.sync.read(png)
    if (width === png.readUInt32BE(16) && height === png.readUInt32BE(20) && data.length === width * height * 4) {
      return { width, height, data }
    }
  } catch {
    throw new AppError('INVALID_IMAGE', 'PNG 无法读取，文件可能已损坏，请重新选择')
  }
  throw new AppError('INVALID_IMAGE', 'PNG 像素尺寸与文件头不符')
}

export function encodePixels({ width, height, data }: PixelImage): Buffer {
  if (data.length !== width * height * 4) throw new AppError('INVALID_IMAGE', 'RGBA 像素数据不完整')
  return PNG.sync.write({ width, height, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) } as import('pngjs').PNG, {
    colorType: 6, filterType: 0, deflateLevel: 6
  })
}
