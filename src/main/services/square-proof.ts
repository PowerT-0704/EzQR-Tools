import type { QrExportFormat } from '../../shared/types'
import { AppError } from './errors'
import type { LocalDecodeEngine } from './local-decode-engine'
import { decodePixels, encodePixels } from './pixel-png'

function mismatch(): AppError {
  return new AppError('SQUARE_READBACK', '方形码回读校验未通过，请增加留白或增大输出尺寸。')
}

// Read the exact serialized rectangles produced by renderBlackSvg. Never load
// external resources or accept user SVG. Render at four pixels per module.
function rasterizeSquare(svg: Buffer): Buffer {
  const source = svg.toString('utf8')
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(source)
  const path = /<path fill="#000" d="([^"]+)"\/>/.exec(source)?.[1]
  const side = Number(view?.[1])
  if (!path || !view || view[1] !== view[2] || side < 21 || side > 209) throw mismatch()
  const size = side * 4
  const data = new Uint8Array(size * size * 4).fill(255)
  const rectangle = /M(\d+) (\d+)h(\d+)v(\d+)h-\3z/y
  while (rectangle.lastIndex < path.length) {
    const rect = rectangle.exec(path)
    if (!rect) throw mismatch()
    const x = Number(rect[1]) * 4
    const y = Number(rect[2]) * 4
    const right = x + Number(rect[3]) * 4
    const bottom = y + Number(rect[4]) * 4
    if (right > size || bottom > size) throw mismatch()
    for (let row = y; row < bottom; row++) {
      for (let col = x; col < right; col++) {
        const i = (row * size + col) * 4
        data[i] = data[i + 1] = data[i + 2] = 0
      }
    }
  }
  return encodePixels({ width: size, height: size, data })
}

export async function verifySquare(
  bytes: Buffer, format: QrExportFormat, expected: string, reader: LocalDecodeEngine
): Promise<void> {
  const png = format === 'svg' ? rasterizeSquare(bytes) : bytes
  const pixels = decodePixels(png)
  if (format === 'transparent-png') {
    const { data } = pixels
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 255
    }
  }
  const found = await reader.locate({ bytes: png, name: 'proof.png' }, pixels)
  if (found.length !== 1 || found[0]!.text !== expected) throw mismatch()
}
