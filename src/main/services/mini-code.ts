import type { QrExportFormat } from '../../shared/types'
import { AppError } from './errors'
import { encodePixels, type PixelImage } from './pixel-png'

interface Point { x: number; y: number }
interface Finder extends Point { radius: number }
interface Frame { center: Point; right: Point; down: Point }
interface Mark extends Point { end: Point; radius: number; hole?: number }

export interface MiniCode extends Point {
  verified: boolean
  frame: Frame
  rays: number
  grid?: Uint16Array
  marks: Mark[]
}

// These are optical dimensions in dot pitches, not a decoder for WeChat payloads.
// A finder diagonal spans 45 pitches. Its two axes give an affine sampling frame.
const SIDE = 54
const HALF = SIDE / 2
const CORNER = 22.5 / Math.SQRT2
const BADGE = 23 / Math.SQRT2
const ART = [{ x: 0, y: 0, radius: 12 }, { x: BADGE, y: BADGE, radius: 5 }]
const FINDERS = [{ x: -CORNER, y: -CORNER }, { x: CORNER, y: -CORNER }, { x: -CORNER, y: CORNER }]
const TAU = 2 * Math.PI

function pixel(image: PixelImage, frame: Frame, x: number, y: number): number {
  const col = Math.floor(frame.center.x + x * frame.right.x + y * frame.down.x)
  const row = Math.floor(frame.center.y + x * frame.right.y + y * frame.down.y)
  return col < 0 || col >= image.width || row < 0 || row >= image.height ? -1 : row * image.width + col
}

function dark(data: Uint8Array, index: number): boolean {
  const i = index * 4
  return index >= 0 && data[i + 3]! > 127 && data[i]! + data[i + 1]! * 2 + data[i + 2]! < 580
}

function hasBullseye(image: PixelImage, x: number, y: number, radius: number): boolean {
  const ink = (u: number, v: number): boolean =>
    dark(image.data, Math.floor(y + radius * v) * image.width + Math.floor(x + radius * u))
  let ring = 0
  let gap = 0
  for (let i = 0; i < 24; i++) {
    const u = Math.cos(i * TAU / 24)
    const v = Math.sin(i * TAU / 24)
    if (ink(0.85 * u, 0.85 * v)) ring++
    if (!ink(0.47 * u, 0.47 * v)) gap++
  }
  return ring >= 18 && gap >= 21 && ink(0, 0)
}

// Flood horizontal spans so even a large solid image needs no queue of all its pixels.
function findRings(image: PixelImage): Finder[] {
  const { width, height, data } = image
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) if (dark(data, i)) mask[i] = 1
  const rings: Finder[] = []
  const stack: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue
    let left = width
    let right = 0
    const top = Math.floor(start / width)
    let bottom = top
    let area = 0
    let sumX = 0
    let sumY = 0
    stack.push(start)
    while (stack.length) {
      const seed = stack.pop()!
      if (!mask[seed]) continue
      const y = Math.floor(seed / width)
      const row = y * width
      let from = seed
      while (from > row && mask[from - 1]) from--
      let to = seed + 1
      while (to < row + width && mask[to]) to++
      mask.fill(0, from, to)
      for (let i = from; i < to; i++) {
        if (mask[i - width] && (i === from || !mask[i - width - 1])) stack.push(i - width)
        if (mask[i + width] && (i === from || !mask[i + width - 1])) stack.push(i + width)
      }
      left = Math.min(left, from - row)
      right = Math.max(right, to - row)
      bottom = Math.max(bottom, y + 1)
      area += to - from
      sumX += (from - row + to - row) * (to - from) / 2
      sumY += (y + 0.5) * (to - from)
    }
    const w = right - left
    const h = bottom - top
    if (w < 8 || w > Math.min(width, height) / 6 || Math.abs(w - h) > 0.16 * w ||
        area < 0.24 * w * h || area > 0.59 * w * h) continue
    const x = sumX / area
    const y = sumY / area
    const radius = (w + h) / 4
    if (hasBullseye(image, x, y, radius)) rings.push({ x, y, radius })
    if (rings.length >= 96) break
  }
  return rings
}

function length(p: Point): number {
  return Math.hypot(p.x, p.y)
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function artEvidence(image: PixelImage, frame: Frame): { badge: boolean; center: boolean } {
  const { data } = image
  const isGreen = (i: number): boolean => data[i + 1]! - data[i]! > 40 && data[i + 1]! - data[i + 2]! > 20
  let green = 0
  let white = 0
  let rim = 0
  let center = 0
  for (let i = 0; i < 32; i++) {
    const angle = i * TAU / 32
    if (isGreen(pixel(image, frame, BADGE + 4.4 * Math.cos(angle), BADGE + 4.4 * Math.sin(angle)) * 4)) rim++
  }
  for (let y = -10; y <= 10; y++) {
    for (let x = -10; x <= 10; x++) {
      if (x * x + y * y > 100) continue
      const i = pixel(image, frame, BADGE + x * 0.46, BADGE + y * 0.46) * 4
      if (isGreen(i)) green++
      if (data[i]! > 175 && data[i + 1]! > 210 && data[i + 2]! > 175) white++
      const j = pixel(image, frame, x * 1.1, y * 1.1) * 4
      if (data[j]! + data[j + 1]! + data[j + 2]! < 690) center++
    }
  }
  return { badge: green > 140 && white >= 10 && rim >= 30, center: center >= 10 }
}

function dataArea(x: number, y: number): boolean {
  const dx = Math.abs(x) - CORNER
  const dy = Math.abs(y) - CORNER
  return x > 0 && y > 0
    ? (x - BADGE) ** 2 + (y - BADGE) ** 2 > 5.4 ** 2
    : dx * dx + dy * dy > 2.85 ** 2
}

type Sample = (x: number, y: number) => boolean

// Compare ink along candidate spokes with their two flanks. Counting only the
// strongest bars would miss short isolated dots and confuse harmonic grids.
function fitRays(ink: Sample): number {
  let rays = 0
  let best = 0
  for (let count = 40; count <= 104; count += 4) {
    let score = 0
    for (let i = 0; i < count; i++) {
      const u = Math.cos(TAU * i / count)
      const v = Math.sin(TAU * i / count)
      for (let r = 13.5; r < 26; r++) {
        const x = u * r
        const y = v * r
        if (!dataArea(x, y)) continue
        if (ink(x, y)) score += 2
        if (ink(x + v * 0.75, y - u * 0.75)) score--
        if (ink(x - v * 0.75, y + u * 0.75)) score--
      }
    }
    const weight = score / Math.sqrt(count)
    if (weight > best) {
      best = weight
      rays = count
    }
  }
  return best > 9 ? rays : 0
}

function readMarks(ink: Sample, rays: number): { marks: Mark[]; complete: boolean; grid?: Uint16Array } {
  // Index zero of the payload grid points left. Capture the actual sampled
  // bits before merging adjacent ink into a line or adding finder artwork.
  const grid = rays === 72 ? new Uint16Array(72) : undefined
  const marks: Mark[] = []
  const dots: number[] = []
  const lines: number[] = []
  const used: boolean[] = []
  for (let i = 0; i < rays; i++) {
    const u = Math.cos(TAU * i / rays)
    const v = Math.sin(TAU * i / rays)
    const before = marks.length
    const slot = (i + 36) % 72
    let start = 0
    for (let r = 13.5; r < 27; r++) {
      const x = r * u
      const y = r * v
      if (r < 26 && dataArea(x, y) && ink(x, y)) {
        if (grid) grid[slot] = grid[slot]! | (1 << (r - 10.5))
        if (!start) start = r
      } else if (start) {
        const end = r - 1
        const mid = (start + end) / 2
        let width = 0
        for (let k = -14; k <= 14; k++) {
          if (ink(mid * u + v * k / 20, mid * v - u * k / 20)) width++
        }
        if (end === start) dots.push(width)
        else lines.push(width)
        marks.push({ x: start * u, y: start * v, end: { x: end * u, y: end * v }, radius: 0 })
        start = 0
      }
    }
    used.push(marks.length !== before)
  }
  const medianRadius = (values: number[]): number =>
    Math.max(0.42, Math.min(0.57, (values.sort((a, b) => a - b)[values.length >> 1] ?? 20) / 40))
  const dot = medianRadius(dots)
  const line = medianRadius(lines)
  for (const mark of marks) {
    mark.radius = mark.x === mark.end.x && mark.y === mark.end.y ? dot : line
  }
  let gap = 0
  let complete = true
  for (let i = 0; i < used.length + 4; i++) {
    gap = used[i % used.length] ? 0 : gap + 1
    if (gap >= 5) complete = false
  }
  return { marks, complete, grid }
}

function addFinders(marks: Mark[]): void {
  for (const center of FINDERS) {
    marks.push({ ...center, end: center, radius: 2.45, hole: 1.73 })
    marks.push({ ...center, end: center, radius: 0.415 })
  }
}

// Analytic coverage at the pixel centre keeps rounded ends smooth at export sizes.
function raster(marks: Mark[], size: number): Uint8Array {
  const scale = size / SIDE
  const mask = new Uint8Array(size * size)
  for (const mark of marks) {
    const x = (mark.x + HALF) * scale
    const y = (mark.y + HALF) * scale
    const dx = (mark.end.x - mark.x) * scale
    const dy = (mark.end.y - mark.y) * scale
    const d2 = dx * dx + dy * dy
    const radius = mark.radius * scale
    const left = Math.max(0, Math.floor(Math.min(x, x + dx) - radius))
    const top = Math.max(0, Math.floor(Math.min(y, y + dy) - radius))
    const right = Math.min(size, Math.ceil(Math.max(x, x + dx) + radius))
    const bottom = Math.min(size, Math.ceil(Math.max(y, y + dy) + radius))
    for (let row = top; row < bottom; row++) {
      for (let col = left; col < right; col++) {
        const px = col + 0.5 - x
        const py = row + 0.5 - y
        const t = d2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / d2)) : 0
        const d = Math.sqrt((px - dx * t) ** 2 + (py - dy * t) ** 2)
        const margin = mark.hole ? Math.min(radius - d, d - mark.hole * scale) : radius - d
        const coverage = Math.round(255 * Math.min(1, margin + 0.5))
        const index = row * size + col
        if (coverage > mask[index]!) mask[index] = coverage
      }
    }
  }
  return mask
}

// Inspect both empty and occupied cells plus the whole intervening annulus.
// This stops a clipped, merged or obscured pattern from becoming a plausible export.
function agrees(ink: Sample, mask: Uint8Array, rays: number, size: number, pitch: number): boolean {
  const scale = size / SIDE
  for (let i = 0; i < rays; i++) {
    const u = Math.cos(TAU * i / rays)
    const v = Math.sin(TAU * i / rays)
    for (let r = 13.5; r < 26; r++) {
      const x = u * r
      const y = v * r
      if (!dataArea(x, y)) continue
      const index = Math.floor((y + HALF) * scale) * size + Math.floor((x + HALF) * scale)
      const expected = mask[index]! >= 128
      if (ink(x, y) !== expected) return false
      if (pitch >= 5) {
        let uncertain = 0
        for (let k = 0; k < 8; k++) {
          if (ink(x + 0.2 * Math.cos(TAU * k / 8), y + 0.2 * Math.sin(TAU * k / 8)) !== expected) uncertain++
        }
        if (uncertain > 1) return false
      }
    }
  }
  let mismatch = 0
  let union = 0
  // A small obstruction can change just one spoke without moving the global score.
  // Check every two-pitch tile on the fixed-resolution verification mask too.
  const tiles = new Uint16Array(HALF * HALF)
  const localLimit = 21 + 170 / pitch
  const step = Math.max(1, Math.floor(size / 432))
  for (let row = 0; row < size; row += step) {
    const y = (row + 0.5) / scale - HALF
    for (let col = 0; col < size; col += step) {
      const x = (col + 0.5) / scale - HALF
      const r2 = x * x + y * y
      if (r2 < 12.5 ** 2 || r2 > 26.5 ** 2 || (x - BADGE) ** 2 + (y - BADGE) ** 2 < 5.1 ** 2) continue
      const original = ink(x, y)
      const drawn = mask[row * size + col]! >= 128
      if (original || drawn) union++
      if (original !== drawn) {
        mismatch++
        if (size === 432) {
          const tile = (row >> 4) * HALF + (col >> 4)
          tiles[tile] = tiles[tile]! + 1
          if (tiles[tile]! > localLimit) return false
        }
      }
    }
  }
  return mismatch < union * Math.min(0.41, 0.12 + 0.8 / pitch)
}

function inspect(image: PixelImage, a: Point, b: Point, c: Point, allFound: boolean): MiniCode | null {
  const center = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
  const axis = (p: Point): Point => ({ x: (p.x - a.x) / (2 * CORNER), y: (p.y - a.y) / (2 * CORNER) })
  const frame = { center, right: axis(b), down: axis(c) }
  const pitch = Math.min(length(frame.right), length(frame.down))
  const art = artEvidence(image, frame)
  if (!allFound && !art.badge) return null
  const ink: Sample = (x, y) => dark(image.data, pixel(image, frame, x, y))
  const rays = fitRays(ink)
  if (!rays) return null
  const { marks, complete, grid } = readMarks(ink, rays)
  if (marks.length < (art.badge ? 18 : 55)) return null
  addFinders(marks)
  const inFrame = (x: number, y: number): boolean => pixel(image, frame, x, y) >= 0
  const uncropped = Array.from({ length: 72 }, (_, i) => i * TAU / 72)
    .every((angle) => inFrame(26 * Math.cos(angle), 26 * Math.sin(angle)) &&
      inFrame(BADGE + 5 * Math.cos(angle), BADGE + 5 * Math.sin(angle)))
  const verified = allFound && complete && uncropped && art.badge && art.center && pitch >= 2.2 &&
    agrees(ink, raster(marks, 432), rays, 432, pitch)
  const x = Math.max(0, center.x - HALF * pitch)
  const y = Math.max(0, center.y - HALF * pitch)
  return { x, y, frame, marks, rays, verified, grid }
}

export function detectMiniCodes(image: PixelImage): MiniCode[] {
  const rings = findRings(image)
  const codes: MiniCode[] = []
  const add = (a: Point, b: Point, c: Point, full: boolean): void => {
    const middle = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
    const previous = codes.findIndex((code) => distance(code.frame.center, middle) < distance(b, c) * 0.15)
    if (previous >= 0 && (!full || codes[previous]!.verified)) return
    const code = inspect(image, a, b, c, full)
    if (!code) return
    if (previous < 0) codes.push(code)
    else codes[previous] = code
  }
  for (const b of rings) {
    for (const c of rings) {
      if (b === c || Math.abs(b.radius - c.radius) > b.radius * 0.2) continue
      const diagonal = distance(b, c)
      const ratio = diagonal / ((b.radius + c.radius) / 2)
      if (ratio < 16 || ratio > 21) continue
      const corner = { x: (b.x + c.x + b.y - c.y) / 2, y: (b.y + c.y + c.x - b.x) / 2 }
      const a = rings.find((r) => distance(r, corner) < diagonal * 0.055 && Math.abs(r.radius - b.radius) < b.radius * 0.2)
      add(a ?? corner, b, c, Boolean(a))
    }
  }
  // Two adjacent surviving finders plus a badge can still identify a damaged code.
  for (const a of rings) {
    for (const b of rings) {
      if (a === b || Math.abs(a.radius - b.radius) > a.radius * 0.2) continue
      const ratio = distance(a, b) / ((a.radius + b.radius) / 2)
      if (ratio < 11.5 || ratio > 14.5) continue
      add(a, b, { x: a.x + a.y - b.y, y: a.y + b.x - a.x }, false)
      add(a, { x: a.x + b.y - a.y, y: a.y + a.x - b.x }, b, false)
    }
  }
  return codes.sort((a, b) => a.y - b.y || a.x - b.x)
}

// Sample only the two circular illustrations. Their white highlights belong to the
// artwork even on transparent exports, so alpha comes from the disc boundary.
function illustration(image: PixelImage, frame: Frame, disc: Finder, size: number): PixelImage {
  const data = new Uint8Array(size * size * 4)
  const step = disc.radius * 2 / size
  for (let row = 0; row < size; row++) {
    const v = row + 0.5 - size / 2
    for (let col = 0; col < size; col++) {
      const u = col + 0.5 - size / 2
      const alpha = Math.min(1, (size + 1) / 2 - Math.sqrt(u * u + v * v))
      if (alpha <= 0) continue
      const x = disc.x + step * u
      const y = disc.y + step * v
      const sx = frame.center.x + x * frame.right.x + y * frame.down.x - 0.5
      const sy = frame.center.y + x * frame.right.y + y * frame.down.y - 0.5
      const x0 = Math.max(0, Math.min(image.width - 2, Math.floor(sx)))
      const y0 = Math.max(0, Math.min(image.height - 2, Math.floor(sy)))
      const dx = Math.min(1, Math.max(0, sx - x0))
      const dy = Math.min(1, Math.max(0, sy - y0))
      const i = (row * size + col) * 4
      const j = (y0 * image.width + x0) * 4
      for (let c = 0; c < 3; c++) {
        const a = j + c
        const b = a + image.width * 4
        const first = image.data[a]! * (1 - dx) + image.data[a + 4]! * dx
        const second = image.data[b]! * (1 - dx) + image.data[b + 4]! * dx
        data[i + c] = Math.round(first * (1 - dy) + second * dy)
      }
      data[i + 3] = Math.round(alpha * 255)
    }
  }
  return { data, width: size, height: size }
}

function renderSvg(image: PixelImage, code: MiniCode, size: number): Buffer {
  const coordinate = (value: number): string => (value + HALF).toFixed(5)
  const geometry = code.marks.map((mark) => {
    const x = coordinate(mark.x)
    const y = coordinate(mark.y)
    if (mark.hole) {
      const radius = (mark.radius + mark.hole) / 2
      return `<circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke="#000" stroke-width="${mark.radius - mark.hole}"/>`
    }
    if (mark.x === mark.end.x && mark.y === mark.end.y) {
      return `<circle cx="${x}" cy="${y}" r="${mark.radius}"/>`
    }
    return `<line x1="${x}" y1="${y}" x2="${coordinate(mark.end.x)}" y2="${coordinate(mark.end.y)}" stroke="#000" stroke-width="${2 * mark.radius}"/>`
  }).join('')
  const pitch = Math.max(length(code.frame.right), length(code.frame.down))
  const art = ART.map((disc) => {
    const diameter = 2 * disc.radius
    const bitmap = illustration(image, code.frame, disc, Math.ceil(diameter * pitch))
    const url = 'data:image/png;base64,' + encodePixels(bitmap).toString('base64')
    return `<image x="${coordinate(disc.x - disc.radius)}" y="${coordinate(disc.y - disc.radius)}" width="${diameter}" height="${diameter}" href="${url}"/>`
  }).join('')
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${SIDE} ${SIDE}" stroke-linecap="round">` +
      geometry + art + '</svg>\n'
  )
}

export function renderMiniCode(image: PixelImage, code: MiniCode, size: number, format: QrExportFormat): Buffer {
  const { frame, marks, rays } = code
  const ink: Sample = (x, y) => dark(image.data, pixel(image, frame, x, y))
  const mask = code.verified && Number.isInteger(size) && size >= 128 && size <= 4096 ? raster(marks, size) : null
  if (!mask || !agrees(ink, mask, rays, size, Math.min(length(frame.right), length(frame.down)))) {
    throw new AppError('MINI_UNCERTAIN', '小程序码图案校验未通过，请换用清晰完整的原图或增大输出尺寸')
  }
  if (format === 'svg') return renderSvg(image, code, size)
  const white = format === 'png'
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < mask.length; i++) {
    if (white) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 255 - mask[i]!
    data[i * 4 + 3] = white ? 255 : mask[i]!
  }
  for (const disc of ART) {
    const diameter = Math.round(2 * disc.radius * size / SIDE)
    const art = illustration(image, frame, disc, diameter)
    const left = Math.round((HALF + disc.x) * size / SIDE - diameter / 2)
    const top = Math.round((HALF + disc.y) * size / SIDE - diameter / 2)
    for (let row = 0; row < diameter; row++) {
      for (let col = 0; col < diameter; col++) {
        const from = (row * diameter + col) * 4
        const to = ((top + row) * size + left + col) * 4
        const alpha = art.data[from + 3]!
        if (!alpha) continue
        for (let channel = 0; channel < 3; channel++) {
          const color = art.data[from + channel]!
          data[to + channel] = white ? 255 - Math.round((255 - color) * alpha / 255) : color
        }
        data[to + 3] = white ? 255 : alpha
      }
    }
  }
  return encodePixels({ width: size, height: size, data })
}
