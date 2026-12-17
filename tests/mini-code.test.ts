import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { scanImage } from '../src/main/services/image-jobs'
import { detectMiniCodes, renderMiniCode, type MiniCode } from '../src/main/services/mini-code'
import { decodeMiniPayload } from '../src/main/services/mini-payload'
import type { PixelImage } from '../src/main/services/pixel-png'

const qr = { engine: 'caoliao' as const, size: 512, border: 2, errorCorrection: 'M' as const }
const fixture = path.join(import.meta.dirname, 'fixtures', 'decode', 'base.png')
const realSample = process.env.QRTOOL_MINI_CODE_PNG
const black = [0, 0, 0, 255]
const white = [255, 255, 255, 255]

function canvas(width: number, height = width): PNG {
  const image = new PNG({ width, height })
  image.data.fill(255)
  return image
}

function circle(image: PNG, x: number, y: number, radius: number, color: number[]): void {
  for (let row = Math.floor(y - radius); row < y + radius; row++) {
    for (let col = Math.floor(x - radius); col < x + radius; col++) {
      if ((col + 0.5 - x) ** 2 + (row + 0.5 - y) ** 2 <= radius * radius) {
        image.data.set(color, (row * image.width + col) * 4)
      }
    }
  }
}

// Synthetic radial artwork, deliberately unrelated to any real page or account.
// Paint it independently of the production geometry and rasterizer.
function drawing(rays = 72): PNG {
  const image = canvas(540)
  circle(image, 270, 270, 120, [40, 95, 180, 255])
  circle(image, 270, 270, 30, white)
  circle(image, 433, 433, 50, [0, 190, 99, 255])
  circle(image, 433, 433, 18, white)
  for (const [x, y] of [[111, 111], [429, 111], [111, 429]] as const) {
    circle(image, x, y, 24.5, black)
    circle(image, x, y, 17.3, white)
    circle(image, x, y, 4.2, black)
  }
  for (let i = 0; i < rays; i++) {
    const angle = i * 2 * Math.PI / rays
    const u = Math.cos(angle)
    const v = Math.sin(angle)
    const start = i % 2 === 1 ? 135 : 175
    const clear = (r: number): boolean => Math.hypot(r * u - 163, r * v - 163) > 61 &&
      Math.hypot(Math.abs(r * u) - 159, Math.abs(r * v) - 159) > 36
    const end = i % 3 === 0 || !clear(start + 20) ? start : start + 20
    if (clear(start)) {
      for (let r = start; r <= end; r++) circle(image, 270 + r * u, 270 + r * v, 5, black)
    }
    if (i % 4 === 1 && clear(245)) circle(image, 270 + 245 * u, 270 + 245 * v, 5, black)
  }
  return image
}

function transform(source: PixelImage, side: number, degrees: number, skew = 0): PNG {
  const image = canvas(side + 100)
  const c = Math.cos(degrees * Math.PI / 180)
  const s = Math.sin(degrees * Math.PI / 180)
  for (let row = 0; row < image.height; row++) {
    for (let col = 0; col < image.width; col++) {
      const y = row + 0.5 - image.height / 2
      const x = col + 0.5 - image.width / 2 - skew * y
      const u = Math.floor(source.width * ((c * x + s * y) / side + 0.5))
      const v = Math.floor(source.height * ((c * y - s * x) / side + 0.5))
      if (u < 0 || v < 0 || u >= source.width || v >= source.height) continue
      const sourceIndex = (v * source.width + u) * 4
      const targetIndex = (row * image.width + col) * 4
      for (let channel = 0; channel < 4; channel++) image.data[targetIndex + channel] = source.data[sourceIndex + channel]!
    }
  }
  return image
}

function pattern(code: MiniCode): number[][] {
  return code.marks.map(({ x, y, end }) => [x, y, end.x, end.y])
}

function verified(image: PixelImage): MiniCode {
  const codes = detectMiniCodes(image)
  expect(codes).toHaveLength(1)
  expect(codes[0]!.verified).toBe(true)
  return codes[0]!
}

describe('local mini program code geometry', () => {
  it.each([64, 72])('fits %i spokes on rotated, padded and skewed images', (rays) => {
    const source = drawing(rays)
    const original = verified(source)
    expect(original.rays).toBe(rays)
    for (const [size, angle, skew] of [[270, 90, 0], [350, 17, 0.025], [470, 223, 0]] as const) {
      const code = verified(transform(source, size, angle, skew))
      expect(pattern(code)).toEqual(pattern(original))
    }
  })

  it('keeps artwork whites opaque and converts only the geometry to clean SVG shapes', () => {
    const source = drawing()
    const original = verified(source)
    for (const format of ['png', 'transparent-png'] as const) {
      const image = PNG.sync.read(renderMiniCode(source, original, 540, format))
      const pixel = (x: number, y: number): number[] => Array.from(image.data.subarray(
        (y * 540 + x) * 4, (y * 540 + x + 1) * 4
      ))
      expect(pixel(0, 0)[3]).toBe(format === 'png' ? 255 : 0)
      expect(pixel(270, 270)).toEqual(white)
      expect(pixel(433, 433)).toEqual(white)
      expect(pixel(320, 270)).toEqual([40, 95, 180, 255])
      expect(pixel(463, 433)).toEqual([0, 190, 99, 255])
      expect(pattern(verified(image))).toEqual(pattern(original))
    }
    const svg = renderMiniCode(source, original, 1024, 'svg').toString()
    expect(svg.match(/<image /g)).toHaveLength(2)
    expect(svg.match(/data:image\/png;base64,/g)).toHaveLength(2)
    expect(svg.match(/fill="none"/g)).toHaveLength(3)
    expect(svg).toContain('<line ')
    expect(svg).toContain('stroke-linecap="round"')
    expect(svg).not.toContain('<rect')
  })

  it('blocks a missing finder, a covered spoke, a missing badge and a clipped edge', async () => {
    const damaged = [drawing(), drawing(), drawing(), canvas(480, 540)]
    circle(damaged[0]!, 111, 111, 29, white)
    circle(damaged[1]!, 462, 270, 25, black)
    circle(damaged[2]!, 433, 433, 51, white)
    PNG.bitblt(drawing(), damaged[3]!, 60, 0, 480, 540, 0, 0)
    for (const image of damaged) {
      const [code] = detectMiniCodes(image)
      expect(code?.verified).toBe(false)
      expect(() => renderMiniCode(image, code!, 512, 'png')).toThrow(/校验/)
      await expect(scanImage({ bytes: PNG.sync.write(image), rebuild: { qr, format: 'png' } }, () => undefined))
        .rejects.toMatchObject({ code: 'MINI_UNCERTAIN' })
    }
  })

  it('rejects a changed pattern between inspection and output', () => {
    const image = drawing()
    const code = verified(image)
    circle(image, 445, 270, 6, white)
    expect(() => renderMiniCode(image, code, 512, 'png')).toThrow(/校验/)
  })

  it('leaves ordinary QR codes and isolated circles out of mini program results', async () => {
    const circles = drawing(0)
    expect(detectMiniCodes(circles)).toEqual([])
    const bytes = await readFile(fixture)
    expect(detectMiniCodes(PNG.sync.read(bytes))).toEqual([])
    const result = await scanImage({ bytes, rebuild: { qr, format: 'png' } }, () => undefined)
    expect(result.online).toBe(true)
  })

  it('keeps a mixed image local in online mode and rebuilds the selected target only', async () => {
    const regular = PNG.sync.read(await readFile(fixture))
    const mixed = canvas(570 + regular.width, Math.max(540, regular.height + 20))
    PNG.bitblt(drawing(), mixed, 0, 0, 540, 540, 0, 0)
    PNG.bitblt(regular, mixed, 0, 0, regular.width, regular.height, 570, 20)
    const bytes = PNG.sync.write(mixed)
    const scan = await scanImage({ bytes }, () => undefined)
    expect(scan.targets.map((target) => target.kind)).toEqual(['mini', 'qr'])
    for (const targetIndex of [0, 1]) {
      const result = await scanImage({ bytes, rebuild: { qr, targetIndex, format: 'png' } }, () => undefined)
      expect(result.online).toBeFalsy()
      expect(result.index).toBe(targetIndex)
      const output = PNG.sync.read(Buffer.from(result.bytes!))
      expect(detectMiniCodes(output)).toHaveLength(targetIndex === 0 ? 1 : 0)
    }
  })

  it.runIf(realSample)('preserves the local reference pattern across size, rotation, and export', async () => {
    const source = PNG.sync.read(await readFile(realSample!))
    const original = verified(source)
    expect(original.rays).toBe(72)
    const payload = decodeMiniPayload(original)
    expect(payload).toMatchObject({ status: 'verified', type: 'opaque', mask: 19, total: 52, parity: 17, corrected: 0 })
    if (payload.status !== 'verified') throw new Error('Missing CDUT payload')
    expect(payload.text).toHaveLength(33)
    const check = (image: PixelImage): void => {
      const result = verified(image)
      expect(pattern(result)).toEqual(pattern(original))
      const read = decodeMiniPayload(result)
      expect(read.status === 'verified' && read.text === payload.text).toBe(true)
    }
    expect(original.marks).toHaveLength(154)
    for (const [size, angle] of [[256, 19], [320, 45], [480, 108], [720, 270]] as const) {
      check(transform(source, size, angle))
    }
    for (const size of [128, 333, 1024, 2048]) {
      check(PNG.sync.read(renderMiniCode(source, original, size, 'png')))
      check(PNG.sync.read(renderMiniCode(source, original, size, 'transparent-png')))
    }
  }, 15000)
})
