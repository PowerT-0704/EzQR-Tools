// One bit per radial pitch (least significant = innermost), 5° per slot.
// The 36/54/72 layouts share the same polar grid, omitting different slots.
// See docs/releases/mini-payload.md for the compatibility measurements.
const basis = [0x3f, 0x1c7, 0x64b, 0xa95, 0x304d, 0x5096, 0x9257, 0x1129b, 0x212ce]
const formatWords = [0]
for (const row of basis) formatWords.push(...formatWords.map((word) => word ^ row))
formatWords.sort((a, b) => a - b)

function formatWord(index: number): number {
  // Three reserved ranks split the ordered 18-bit code into four ranges.
  const rank = index < 192 ? index + 129 : index < 256 ? index - 192 : index < 320 ? index - 191 : index + 1
  return formatWords[rank]!
}

function weight(word: number): number {
  let count = 0
  while (word) {
    count++
    word &= word - 1
  }
  return count
}

export function readFormat(grid: Uint16Array): number | null {
  // Minimum distance 6, repeated on opposite semicircles. Accept only a
  // unique closest header within five bit errors across both copies.
  let a = 0
  let b = 0
  for (let i = 1; i < 36; i += 2) {
    a = a * 2 + ((grid[i]! >> 6) & 1)
    b = b * 2 + ((grid[i + 36]! >> 6) & 1)
  }
  for (let index = 0; index < 384; index++) {
    const word = formatWord(index)
    if (weight(a ^ word) + weight(b ^ word) <= 5) return index
  }
  return null
}

function dataRings(slot: number, layout: number): number {
  if ((layout === 0 && slot % 2 === 0) || (layout === 1 && slot % 4 === 0)) return 0
  // The badge occupies a wider sector than the three circular finders.
  if (slot >= 42 && slot <= 48) {
    if (slot === 42 || slot === 48) return 0x180
    if (slot === 43) return 0xb0
    return slot === 47 ? 0x80 : 0
  }
  const offset = slot % 18
  if (offset >= 8 && offset <= 10) return 0x180
  return slot % 2 && offset !== 11 ? 0x7fb0 : 0x7f80
}

// Bit patterns repeat around the symbol. Several change phase at the
// finder/badge boundaries. Express the periods directly, without a bitmap.
function maskRings(mask: number, s: number): number {
  const middle = s >= 10 && s < 51
  const bands = (inverted: boolean): number => inverted ? 0xaaaa : 0x5555
  const pairs = (inverted: boolean): number => inverted ? 0xcccc : 0x3333
  const thirds = [0x6db6, 0xb6db, 0xdb6d][s % 3]!
  const polar = [0xffff, 0x71c7, 0xb6db, 0x5555, 0xdb6d, 0x1c71][s % 6]!
  switch (mask) {
    case 0: return bands(Boolean(s % 2) !== middle)
    case 1: return s < 51 ? thirds : 0xffff ^ thirds
    case 2: return bands(s % 4 === 2)
    case 3: return bands((s + 1) % 6 >= 3)
    case 4: return s % 2 ? 0xffff ^ thirds : thirds
    case 5: return s % 2 ? 0x554a : 0xaab5
    case 6: return [0xffff, 0xefbe, 0x6db6, 0x5555, 0x6db6, 0xefbe][s % 6]!
    case 7: return bands(s >= 56 || s % 16 >= 8 || s % 4 >= 2)
    case 8: return s % 3 ? polar ^ 0xffff : polar
    case 9: return s % 3 ? thirds : 0xffff ^ thirds
    case 10: return bands(s >= 51)
    case 11: return s >= 51 ? 0 : 0xffff
    case 12: return s % 4 ? thirds : 0xffff ^ thirds
    case 13: return bands(Boolean(s % 2))
    case 14: return [0x5555, 0xbaeb, 0x38e3, 0xffff, 0x38e3, 0xbaeb][s % 6]!
    case 15: return pairs(s % 6 >= 3)
    case 16: return s % 6 < 3 ? thirds : 0xffff ^ thirds
    case 17: return bands(s % 6 >= 3)
    case 18: return s % 3 === 1 ? 0x9999 : 0x6666
    case 19: return [0xffe0, 0x71d8, 0xb6c4, 0x554a, 0xdb72, 0x1c6e][s % 6]!
    case 20: return pairs((s + 3) % 18 < 9)
    case 21: return s % 2 ? 0xaaaa : s < 10 ? 0x5555 : 0xaab5
    case 22: return s % 9 < 3 ? thirds : 0xffff ^ thirds
    case 23: return pairs((s + 2) % 6 < 3)
    case 24: return bands(Boolean(s % 2) !== (s >= 10))
    case 25: return [0x71c7, 0xc71c, 0xe38e, 0x8e38, 0x38e3, 0x1c71][s % 6]!
    case 26: return pairs((s % 6 >= 3) !== middle)
    case 27: return [0x6db6, 0x5965, 0xb6db, 0xc71c, 0xdb6d, 0x34d3][s % 6]!
    case 28: return [0x5555, 0x71c7, 0xe38e, 0x5555, 0x71c7, 0x1c71,
      0xaaaa, 0x71c7, 0x1c71, 0x5555, 0x8e38, 0x1c71][s % 12]!
    case 29: return polar
    case 30: return pairs(Boolean(0xd6 & (1 << (s % 12))))
    default: return [0x6666, 0xbd0b, 0x2f42][s % 3]!
  }
}

export function readWords(grid: Uint16Array, format: number): Uint8Array {
  const layout = format >> 7
  const bytes = new Uint8Array(38 + 14 * layout)
  let bit = 0
  for (let s = 0; s < 72; s++) {
    const rings = dataRings(s, layout)
    const bits = grid[s]! ^ maskRings(format & 31, s)
    for (let r = 4; r < 15; r++) {
      if (!((rings >> r) & 1)) continue
      const index = bit >> 3
      bytes[index] = bytes[index]! * 2 + ((bits >> r) & 1)
      bit++
    }
  }
  return bytes
}
