import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as atomic from '../src/main/services/atomic-file'
import { MiniLinkStore, prepareSquare } from '../src/main/services/mini-links'

const payload = '  载荷\u0000A\r\n🙂  '
const content = 'https://example.test/入口/?x=%2B&d=2#ok'
const key = (text: string): string => createHash('sha256').update(text).digest('hex')
const preview = (text = payload, link = content, raw = false) => ({
  id: 'preview-id',
  square: prepareSquare({ squareLink: true, squareRaw: raw, content: link, miniPayload: text })!
})
const confirm = { action: 'confirm', payload, recordId: 'preview-id' } as const

describe('square generation', () => {
  it('keeps ordinary generation and unbound manual HTTP links available', () => {
    expect(prepareSquare({ content: 'ordinary' })).toBeNull()
    expect(prepareSquare({ squareLink: true, content: 'http://example.test/p?x=1' })).toEqual({
      target: 'http://example.test/p?x=1'
    })
    expect(preview().square).toEqual({ key: key(payload), target: content })
  })

  it('permits the exact raw text only in explicit square mode and keeps it out of the binding', () => {
    expect(preview(payload, payload, true).square).toEqual({ key: key(payload), target: null })
    expect(() => preview(payload, payload.trim(), true)).toThrow()
    expect(() => prepareSquare({ squareLink: true, squareRaw: true, content })).toThrow()
    expect(() => prepareSquare({ miniPayload: payload, content })).toThrow()
    expect(() => prepareSquare({ squareRaw: true, content })).toThrow()
    expect(() => prepareSquare({ squareLink: 0 as unknown as boolean, content })).toThrow()
    expect(() => prepareSquare({ squareLink: true, squareRaw: 'false' as unknown as boolean, content })).toThrow()
    expect(() => prepareSquare({ squareLink: false, squareRaw: true, miniPayload: payload, content: payload })).toThrow()
  })

  it.each(['', '  ', '\ud800', 'x'.repeat(50001)])('rejects invalid payloads', (text) => {
    expect(() => preview(text)).toThrow()
  })

  it.each(['#小程序://example', 'wxp://example', 'file:///example', 'https:///test', 'https://user:pass@host',
    'https://example.test/ x', 'https://example.test/\n', 'https://example.test/\0', 'https://example.test\\x',
    'https://example.test/\ud800', 'https://@example.test', 'https://example.test:99999'
  ])('rejects unsuitable manual links', (link) => {
    expect(() => prepareSquare({ content: link, squareLink: true })).toThrow()
  })
})

describe('MiniLinkStore', () => {
  let directory: string
  let file: string
  let store: MiniLinkStore
  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'qrtool-mini-links-'))
    file = path.join(directory, 'mini-links.json')
    store = new MiniLinkStore(directory)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    if (path.dirname(directory) !== path.resolve(os.tmpdir()) || !path.basename(directory).startsWith('qrtool-mini-links-')) {
      throw new Error('Unexpected test directory')
    }
    await rm(directory, { recursive: true, force: true })
  })

  it('never writes for a lookup or for invalid, stale, unbound or raw confirmations', async () => {
    await expect(store.run({ action: 'lookup', payload })).resolves.toBeNull()
    await expect(store.run({ action: 'forget', payload })).resolves.toBeNull()
    await expect(store.run(confirm)).rejects.toThrow()
    await expect(store.run({ ...confirm, recordId: 'stale' }, preview())).rejects.toThrow()
    await expect(store.run({ ...confirm, payload: payload.trim() }, preview())).rejects.toThrow()
    await expect(store.run(confirm, { id: 'preview-id', square: prepareSquare({ squareLink: true, content })! })).rejects.toThrow()
    await expect(store.run(confirm, preview(payload, payload, true))).rejects.toThrow()
    await expect(store.run({ ...confirm, action: 'unknown' as 'confirm' }, preview())).rejects.toThrow()
    expect(await readdir(directory)).toEqual([])
  })

  it('uses the exact displayed destination and a SHA256 of the full unmodified source', async () => {
    const attempt = { ...confirm, content: 'https://example.test/not-displayed' }
    const result = await store.run(attempt, preview())
    expect(result?.content).toBe(content)
    expect(new Date(result!.verifiedAt).toISOString()).toBe(result!.verifiedAt)
    const raw = await readFile(file, 'utf8')
    expect(raw).not.toContain('载荷')
    expect(Object.keys(JSON.parse(raw))).toEqual([key(payload)])
    const restored = new MiniLinkStore(directory)
    await expect(restored.run({ action: 'lookup', payload })).resolves.toEqual(result)
    await expect(restored.run({ action: 'lookup', payload: payload.trim() })).resolves.toBeNull()
    await expect(restored.run({ action: 'forget', payload })).resolves.toBeNull()
    await expect(new MiniLinkStore(directory).run({ action: 'lookup', payload })).resolves.toBeNull()
  })

  it('uses a self marker for a confirmed URL identical to the source', async () => {
    const result = await store.run({ ...confirm, payload: content }, preview(content))
    expect(result?.content).toBe(content)
    expect(await readFile(file, 'utf8')).not.toContain(content)
    await expect(new MiniLinkStore(directory).run({ action: 'lookup', payload: content })).resolves.toEqual(result)
  })

  it('leaves an existing association unchanged until the new preview is confirmed', async () => {
    const first = await store.run(confirm, preview())
    const next = { ...preview(payload, 'http://example.test/新入口?q=🌟'), id: 'new-preview' }
    await expect(store.run(confirm, next)).rejects.toMatchObject({ code: 'TARGET_CHANGED' })
    await expect(store.run({ action: 'lookup', payload })).resolves.toEqual(first)
    const confirmed = await store.run({ ...confirm, recordId: next.id }, next)
    expect(confirmed?.content).toBe(next.square.target)
    await expect(new MiniLinkStore(directory).run({ action: 'lookup', payload })).resolves.toEqual(confirmed)
  })

  it('serializes updates, forgets and reads, recovering cleanly after a failed write', async () => {
    await store.run(confirm, preview())
    vi.spyOn(atomic, 'writeTextAtomic').mockRejectedValueOnce(new Error('disk full'))
    await expect(store.run({ action: 'forget', payload })).rejects.toThrow()
    await expect(store.run({ action: 'lookup', payload })).resolves.toMatchObject({ content })
    const other = 'another payload'
    const [, , lookup] = await Promise.all([
      store.run({ ...confirm, payload: other }, preview(other)),
      store.run({ action: 'forget', payload }),
      store.run({ action: 'lookup', payload }),
      store.flush()
    ])
    expect(lookup).toBeNull()
    await expect(new MiniLinkStore(directory).run({ action: 'lookup', payload: other })).resolves.toMatchObject({ content })
  })

  it('keeps the most recent 256 confirmations, refreshing only when explicitly reconfirmed', async () => {
    const entry = { target: content, verifiedAt: new Date().toISOString() }
    await writeFile(file, JSON.stringify(Object.fromEntries(Array.from({ length: 256 }, (_, i) => [key(String(i)), entry]))))
    await store.run({ ...confirm, payload: '0' }, preview('0'))
    await store.run(confirm, preview())
    const entries = JSON.parse(await readFile(file, 'utf8'))
    expect(Object.keys(entries)).toHaveLength(256)
    expect(entries[key('0')]).toBeTruthy()
    expect(entries[key('1')]).toBeUndefined()
    expect(entries[key(payload)]).toBeTruthy()
  })

  it.each(['{broken', '[]', '{"__proto__":{}}',
    JSON.stringify({ [key(payload)]: { target: 'javascript:alert(1)', verifiedAt: new Date().toISOString() } }),
    JSON.stringify({ [key(payload)]: { target: content, verifiedAt: 'invalid' } }),
    JSON.stringify({ [key(payload)]: { target: content, verifiedAt: new Date().toISOString(), unexpected: 'secret' } }),
    JSON.stringify(Object.fromEntries(Array.from({ length: 257 }, (_, index) => [
      key(String(index)), { target: content, verifiedAt: new Date().toISOString() }
    ]))),
    JSON.stringify({ [key(payload)]: { target: 'self', verifiedAt: new Date().toISOString() } }),
    '{}'.padEnd(4 * 1024 * 1024)
  ])('never accepts or overwrites an invalid association file', async (raw) => {
    await writeFile(file, raw)
    await expect(store.run({ action: 'lookup', payload })).rejects.toThrow()
    await expect(store.run(confirm, preview())).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe(raw)
  })
})
