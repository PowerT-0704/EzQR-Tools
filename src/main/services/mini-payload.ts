import type { MiniPayload } from '../../shared/types'
import type { MiniCode } from './mini-code'
import { readFormat, readWords } from './mini-grid'
import { correctBlock } from './mini-rs'
import { isSquareLink } from './mini-url'

const ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
const RADIAL = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$&'()*+,/:;=?@-._~"
// Rows are 36/54/72 active spokes. Columns in format-bit order: M, L, H, Q.
const capacity = [[25, 28, 14, 20], [35, 38, 20, 26], [43, 46, 24, 34]]

// Streaming radix conversion. Each time the accumulator reaches the output
// radix, take its low digit immediately. Whole-integer base conversion differs.
function transcode(text: string, from: string, to: string): string {
  function convert(digits: number[], source: number, target: number): number[] {
    let carry = 0
    const out: number[] = []
    for (const digit of digits) {
      carry = carry * source + digit
      while (carry >= target) {
        out.push(carry % target)
        carry = Math.floor(carry / target)
      }
    }
    if (carry) out.push(carry)
    return out.reverse()
  }
  const body = text.replace(/^0+/, '')
  const bytes = convert([...body].map((ch) => from.indexOf(ch)), from.length, 256)
  const result = convert(bytes, 256, to.length)
  return '0'.repeat(text.length - body.length) + result.map((i) => to[i]).join('')
}

function unpack(bytes: Uint8Array): string | null {
  let at = 0
  const left = (): number => bytes.length * 8 - at
  const read = (count: number): number => {
    let n = 0
    for (let i = 0; i < count; i++, at++) n = n * 2 + ((bytes[at >> 3]! >> (7 - (at & 7))) & 1)
    return n
  }
  const mode = read(4)
  let text = ''
  if (mode === 1) {
    for (let length = read(10); length > 0; length -= 3) {
      const n = Math.min(3, length)
      if (left() < 3 * n + 1) return null
      const value = read(3 * n + 1)
      if (value >= 10 ** n) return null
      text += String(value).padStart(n, '0')
    }
  } else if (mode === 2) {
    let digits = ''
    for (let length = read(9); length > 0; length -= 2) {
      const bits = length === 1 ? 6 : 11
      if (left() < bits) return null
      const value = read(bits)
      if (value >= (length === 1 ? 45 : 2025)) return null
      if (length > 1) digits += ALPHA[Math.floor(value / 45)]
      digits += ALPHA[value % 45]
    }
    text = transcode(digits, ALPHA, RADIAL)
    if (transcode(text, RADIAL, ALPHA) !== digits) return null
  } else if (mode === 4) {
    const length = read(8)
    if (left() < length * 8) return null
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
        .decode(Uint8Array.from({ length }, () => read(8)))
    } catch {
      return null
    }
  } else return null

  if (!text.trim() || text.includes('\0')) return null
  if (read(Math.min(left(), 4)) || read((8 - (at % 8)) % 8)) return null
  for (let pad = 0; left(); pad++) if (read(8) !== (pad % 2 ? 0x11 : 0xec)) return null
  return text
}

export function decodeMiniGrid(grid: Uint16Array): MiniPayload {
  const unavailable = { status: 'unavailable' } as const
  const format = readFormat(grid)
  if (format === null) return unavailable
  const layout = format >> 7
  const level = (format >> 5) & 3
  const blocks = layout && level >= 2 ? 2 : 1
  const words = readWords(grid, format)
  const data = new Uint8Array(capacity[layout]![level]!)
  const parity = words.length - data.length
  let corrected = 0
  for (let i = 0; i < blocks; i++) {
    const block = Uint8Array.from({ length: words.length / blocks }, (_, j) => words[j * blocks + i]!)
    const count = correctBlock(block, parity / blocks)
    if (count === null) return unavailable
    corrected += count
    data.set(block.subarray(0, data.length / blocks), i * data.length / blocks)
  }
  const text = unpack(data)
  if (!text) return unavailable
  return {
    status: 'verified', text, type: isSquareLink(text) ? 'url' : 'opaque',
    total: words.length, parity, corrected, mask: format & 31
  }
}

export function decodeMiniPayload(code: MiniCode): MiniPayload {
  return code.grid ? decodeMiniGrid(code.grid) : { status: 'unavailable' }
}
