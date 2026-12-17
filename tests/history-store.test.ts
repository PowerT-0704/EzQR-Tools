import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { HistoryStore } from '../src/main/services/history-store'

const directories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'qrtool-history-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('HistoryStore', () => {
  it('keeps newest records first and enforces the limit', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 2)
    await store.load()
    await store.add('generate', 'first')
    await store.add('generate', 'second')
    await store.add('rebuild', 'third', 'C:\\out\\third.png')

    expect(store.get().map((record) => record.content)).toEqual(['third', 'second'])
    expect(store.get()[0]?.type).toBe('rebuild')
  })

  it('updates the saved path and persists records', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    await store.load()
    const record = await store.add('generate', 'hello')
    await store.updateSavedPath(record.id, 'C:\\out\\hello.png')
    await store.save()

    const reloaded = new HistoryStore(directory, 10)
    await reloaded.load()
    expect(reloaded.get()[0]?.savedPath).toBe('C:\\out\\hello.png')
  })

  it('clears all records', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    await store.load()
    await store.add('generate', 'hello')
    await store.clear()
    expect(store.get()).toEqual([])
  })

  it.each(['{broken', '{}', ''])('isolates malformed history before any new writes (%j)', async (raw) => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'history.json')
    await writeFile(file, raw)
    const store = new HistoryStore(directory, 10)
    await store.load()
    expect(store.get()).toEqual([])
    expect(store.warnings).toHaveLength(1)
    await store.add('generate', 'next')
    const backup = (await readdir(directory)).find((name) => name.startsWith('history.corrupt-'))
    expect(backup).toBeTruthy()
    expect(await readFile(path.join(directory, backup!), 'utf8')).toBe(raw)
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject([{ content: 'next' }])
  })

  it('serializes limit changes, additions and flush without rewriting unchanged history', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    await store.setLimit(10)
    expect(await readdir(directory)).toEqual([])
    await store.add('generate', 'first')
    await Promise.all([store.add('generate', 'second'), store.setLimit(1), store.add('generate', 'third'), store.flush()])
    const reloaded = new HistoryStore(directory, 10)
    await reloaded.load()
    expect(reloaded.get()).toEqual(store.get())
    expect(store.get().map((record) => record.content)).toEqual(['third'])
  })

  it('salvages valid entries from partially damaged history and preserves the complete original', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'history.json')
    const raw = JSON.stringify([null, { content: 'keep this', type: 'rebuild' }, { content: 42 }])
    await writeFile(file, raw)
    const store = new HistoryStore(directory, 10)
    await store.load()
    expect(store.get()).toMatchObject([{ content: 'keep this', type: 'rebuild' }])
    expect(store.warnings).toHaveLength(1)
    const backup = (await readdir(directory)).find((name) => name.startsWith('history.corrupt-'))
    expect(await readFile(path.join(directory, backup!), 'utf8')).toBe(raw)
    const reloaded = new HistoryStore(directory, 10)
    await reloaded.load()
    expect(reloaded.get()).toEqual(store.get())
  })

  it('preserves in-memory records and limit after a failed limit write', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    await store.add('generate', 'first')
    await store.add('generate', 'second')
    const file = path.join(directory, 'history.json')
    await rm(file)
    await mkdir(file)
    await expect(store.setLimit(1)).rejects.toThrow()
    expect(store.get()).toHaveLength(2)
    await rm(file, { recursive: true })
    await store.add('generate', 'third')
    expect(store.get()).toHaveLength(3)
  })

  it('keeps failed writes out of memory and permits subsequent concurrent additions', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    await store.add('generate', 'first')
    const historyPath = path.join(directory, 'history.json')
    await rm(historyPath)
    await mkdir(historyPath)
    await expect(store.add('rebuild', 'failed')).rejects.toThrow()
    expect(store.get().map((record) => record.content)).toEqual(['first'])
    await rm(historyPath, { recursive: true })
    await Promise.all([store.add('rebuild', 'second'), store.add('generate', 'third')])
    expect(store.get().map((record) => record.content)).toEqual(['third', 'second', 'first'])
    const reloaded = new HistoryStore(directory, 10)
    await reloaded.load()
    expect(reloaded.get()).toEqual(store.get())
  })

  it('serializes additions, saved-path updates and clearing without resurrecting old records', async () => {
    const directory = await temporaryDirectory()
    const store = new HistoryStore(directory, 10)
    const first = await store.add('generate', 'first')
    await Promise.all([store.add('rebuild', 'second'), store.updateSavedPath(first.id, 'saved.png')])
    expect(store.get().find((record) => record.id === first.id)?.savedPath).toBe('saved.png')
    await Promise.all([store.add('rebuild', 'third'), store.clear()])
    expect(store.get()).toEqual([])
    const reloaded = new HistoryStore(directory, 10)
    await reloaded.load()
    expect(reloaded.get()).toEqual([])
  })
})

