import { describe, expect, it } from 'vitest'
import { processImage } from '../src/main/services/image-jobs'
import { LocalDecodeEngine } from '../src/main/services/local-decode-engine'
import { decodeMiniGrid } from '../src/main/services/mini-payload'
import { verifySquare } from '../src/main/services/square-proof'
import { url, web } from './fixtures/mini-link'

// Independently encoded test symbols, 72 spokes in hex, ring zero at the LSB.
// They contain synthetic text only. No user code is included in the fixtures.
const digits =
  '00003798000013f80000db200000e2a0000000800000f07800003878000012200000c0a00000c7d80000d3d800003460' +
  '0000f298000001800000ddf800000ab8000002380000c0c00000c7980000d3d800003420000000980000000000000078' +
  '0000f2f80000c3a0000001000000fd580000dbd80000226000000600000001000000207800001ca00000eb00000036e0'
const utf8 =
  '2cf81a6037f81d38ee00e078f000c7c000f801f800f8e400c800d0a0f3f8fa98260016a011001a380f001538f9f82260' +
  'e0f8eaf8000001f800f82278e1f82af8e0000638d9f806783c00ea600e0031981000da4000f800780000004000000080' +
  '01002420d8f8f8b83900f20001000518050020a0ed0029e032f8fde0010000f800f8ebf8ca00f5d83400d18007000360'
const invalidPadding =
  '000036f8f7f826b800003520fdf82d380000018001f8e778000026a0340029b80000ddd81cf8f740000002b826f8c080' +
  '0000c79801f800000000cb7802f8f2980000eb00c7f81af80000d9d8cb00f61800002a20010000a00000000000000078' +
  '0000e7980d002d380000336028f8394000000cb8cf0025180000e000010001000000db780a002898000005980100ca78'
const text =
  '000033b800003cf80000f17800003d58000001f8000035800000f4c000002300000028d800003dc00000f2a00000dc78' +
  '000008c0000000f8000035f80000f0a0000023400000289800002f180000cdf80000c578000000c00000004000000000' +
  '00003ed8000009200000cfd8000036c00000eeb80000cec00000f37800000178000035f800001480000016600000e1a0'
const nonWeb =
  '0000c578f8f8e9b80000e70005f8e320000000f801000d80000007b814f8cb9800002678380006580000e3002f00ca78' +
  '0000fc18000000800000c480c500cef80000dba02c0016800000c5603a00eea000002c18000000180000004000000000' +
  '0000d3a02400cf38000013f826f81ec00000159837f814780000c23801f8000000001000d900e6780000f7002100f400'
const grid = (hex: string): Uint16Array =>
  Uint16Array.from(hex.match(/.{4}/g)!, (value) => parseInt(value, 16))

describe('mini program payload', () => {
  it.each([
    [web, url, 'url', 52, 17, 19],
    [digits, '000012345678900', 'opaque', 38, 13, 9],
    [utf8, 'https://example.org/中文', 'url', 66, 32, 16],
    [text, 'k0abc', 'opaque', 38, 18, 26],
    [nonWeb, 'javascript:alert(1)', 'opaque', 52, 17, 17]
  ] as const)('reads the three layouts and distinguishes links from text (%#)', (input, value, type, total, parity, mask) => {
    expect(decodeMiniGrid(grid(input))).toEqual({ status: 'verified', type, text: value, total, parity, mask, corrected: 0 })
  })

  it('repairs five header bits and up to eight damaged symbols with 17 parity bytes', () => {
    const sample = grid(web)
    for (const i of [1, 5, 7, 37, 71]) sample[i] = sample[i]! ^ 64
    for (const i of [1, 3, 5, 7, 13, 15, 17, 19]) sample[i] = sample[i]! ^ 16
    expect(decodeMiniGrid(sample)).toMatchObject({ status: 'verified', corrected: 8, text: url })
    sample[21] = sample[21]! ^ 16
    expect(decodeMiniGrid(sample)).toEqual({ status: 'unavailable' })
  })

  it('corrects both interleaved blocks and rejects malformed padding or mismatched headers', () => {
    const sample = grid(utf8)
    sample[0] = sample[0]! ^ 128
    sample[1] = sample[1]! ^ 16
    expect(decodeMiniGrid(sample)).toMatchObject({ corrected: 2, text: 'https://example.org/中文' })
    expect(decodeMiniGrid(grid(invalidPadding)).status).toBe('unavailable')
    sample.set(grid(web).slice(36), 36)
    expect(decodeMiniGrid(sample).status).toBe('unavailable')
    expect(decodeMiniGrid(new Uint16Array(72)).status).toBe('unavailable')
  })

  it.each(['png', 'transparent-png', 'svg'] as const)('checks the exported %s against the exact input', async (format) => {
    const qr = { engine: 'local' as const, size: 512, errorCorrection: 'M' as const, border: 4 }
    const result = await processImage({
      kind: 'encode', input: { content: url, format, qr, verify: true }
    }, () => undefined)
    const bytes = result as Buffer
    await expect(verifySquare(bytes, format, url.toLowerCase(), new LocalDecodeEngine()))
      .rejects.toMatchObject({ code: 'SQUARE_READBACK' })
  })
})
