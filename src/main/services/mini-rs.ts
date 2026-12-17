// The same GF(256) and consecutive roots as a standard QR block.
const powers = new Uint8Array(510)
const logs = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  powers[i] = powers[i + 255] = x
  logs[x] = i
  x <<= 1
  if (x & 256) x ^= 0x11d
}

function product(a: number, b: number): number {
  return a && b ? powers[logs[a]! + logs[b]!]! : 0
}

function inverse(a: number): number {
  return powers[255 - logs[a]!]!
}

function syndromes(block: Uint8Array, count: number): number[] {
  return Array.from({ length: count }, (_, i) =>
    block.reduce((sum, value) => product(sum, powers[i]!) ^ value, 0))
}

// Berlekamp–Massey. Coefficients of the locator are stored in ascending order.
function locator(s: number[]): number[] | null {
  const current = [1]
  let previous = [1]
  let degree = 0
  let offset = 1
  let scale = 1
  for (let n = 0; n < s.length; n++) {
    let delta = s[n]!
    for (let i = 1; i <= degree; i++) delta ^= product(current[i] ?? 0, s[n - i]!)
    if (!delta) {
      offset++
      continue
    }
    const saved = current.slice()
    const factor = product(delta, inverse(scale))
    previous.forEach((value, i) => {
      current[offset + i] = (current[offset + i] ?? 0) ^ product(factor, value)
    })
    if (degree * 2 <= n) {
      degree = n + 1 - degree
      if (degree * 2 > s.length) return null
      previous = saved
      scale = delta
      offset = 1
    } else offset++
  }
  return current.slice(0, degree + 1)
}

// At most 12 errors per block. Solve S_i = sum(magnitude_j * location_j^i)
// directly, then check every parity symbol before accepting any correction.
export function correctBlock(block: Uint8Array, parity: number): number | null {
  const s = syndromes(block, parity)
  if (s.every((value) => value === 0)) return 0
  const polynomial = locator(s)
  if (!polynomial) return null
  const indices: number[] = []
  for (let p = 0; p < block.length; p++) {
    const x = powers[255 - (block.length - 1 - p)]!
    if (!polynomial.reduceRight((sum, value) => product(sum, x) ^ value, 0)) indices.push(p)
  }
  const count = indices.length
  if (!count || count !== polynomial.length - 1) return null
  const rows = Array.from({ length: count }, (_, i) => [
    ...indices.map((p) => powers[((block.length - 1 - p) * i) % 255]!), s[i]!
  ])
  for (let col = 0; col < count; col++) {
    const pivot = rows[col]!
    if (!pivot[col]) return null
    const scale = inverse(pivot[col]!)
    for (let j = col; j <= count; j++) pivot[j] = product(pivot[j]!, scale)
    for (const row of rows) {
      if (row === pivot) continue
      const factor = row[col]!
      for (let j = col; j <= count; j++) row[j] = row[j]! ^ product(factor, pivot[j]!)
    }
  }
  const fixed = Uint8Array.from(block)
  indices.forEach((p, i) => { fixed[p] = block[p]! ^ rows[i]![count]! })
  if (syndromes(fixed, parity).some(Boolean)) return null
  block.set(fixed)
  return count
}
