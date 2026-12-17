import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as atomic from '../src/main/services/atomic-file'
import { ConfigStore, sanitizeConfig } from '../src/main/services/config-store'
import { MiniLinkStore, prepareSquare } from '../src/main/services/mini-links'

const temporaryDirectories: string[] = []

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('ConfigStore', () => {
  it('creates a valid default config', async () => {
    const programDir = await temporaryDirectory('qrtool-config-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    const store = await ConfigStore.create({ programDir, userDataDir })

    expect(store.get().schemaVersion).toBe(2)
    expect(store.get().appearance.palette).toBe('mistBlue')
    expect(store.get().qr.engine).toBe('local')
    expect(store.dataRoot).toBe(programDir)
    const saved = JSON.parse(
      await readFile(path.join(programDir, 'config', 'config.json'), 'utf8')
    ) as Record<string, unknown>
    expect(saved.schemaVersion).toBe(2)
  })

  it('sanitizes out-of-range and unknown settings', () => {
    const config = sanitizeConfig({
      api: { baseUrl: ' https://example.test/v1/ ', apiKey: ' secret ', timeoutSeconds: 999 },
      qr: { size: 99999, errorCorrection: 'Z', border: -2 },
      historyLimit: 0,
      appearance: {
        theme: 'dark',
        mood: 'ember',
        material: { backgroundBlur: 99, refraction: -4, highlight: 1.5 }
      },
      output: { mode: 'custom', directory: ' D:\\output ' }
    })

    expect(config.api.baseUrl).toBe('https://example.test/v1')
    expect(config.api.timeoutSeconds).toBe(120)
    expect(config.qr.size).toBe(4096)
    expect(config.qr.errorCorrection).toBe('M')
    expect(config.qr.border).toBe(0)
    expect(config.qr.engine).toBe('local')
    expect(config.historyLimit).toBe(1)
    expect(config.appearance.palette).toBe('sakuraPink')
    expect(config.appearance.material.backgroundBlur).toBe(30)
    expect(config.appearance.material.refraction).toBe(0)
    expect(config.appearance.material.highlight).toBe(1.5)
    expect(config.output.directory).toBe('D:\\output')
  })

  it('backs up a corrupt config and restores defaults', async () => {
    const programDir = await temporaryDirectory('qrtool-corrupt-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    await mkdir(path.join(programDir, 'config'), { recursive: true })
    await writeFile(path.join(programDir, 'config', 'config.json'), '{broken', 'utf8')

    const store = await ConfigStore.create({ programDir, userDataDir })
    expect(store.get().schemaVersion).toBe(2)
    expect(store.warnings.some((warning) => warning.includes('配置文件损坏'))).toBe(true)
    const backup = (await readdir(store.configDir)).find((name) => name.startsWith('config-backup-'))!
    expect(await readFile(path.join(store.configDir, backup), 'utf8')).toBe('{broken')
    expect(store.warnings[0]).toContain(backup)
  })

  it('does not classify a failed schema upgrade write as corrupt or retry it with defaults', async () => {
    const programDir = await temporaryDirectory('qrtool-upgrade-')
    const directory = path.join(programDir, 'config')
    await mkdir(directory)
    const source = '\uFEFF' + JSON.stringify({ schemaVersion: 1, historyLimit: 35 })
    await writeFile(path.join(directory, 'config.json'), source)
    const save = vi.spyOn(ConfigStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'))
    await expect(ConfigStore.create({ programDir, userDataDir: programDir })).rejects.toThrow('disk full')
    expect(save).toHaveBeenCalledOnce()
    expect(await readdir(directory)).toEqual(['config.json'])
    expect(await readFile(path.join(directory, 'config.json'), 'utf8')).toBe(source)
  })

  it('never overwrites a damaged file if the backup fails', async () => {
    const programDir = await temporaryDirectory('qrtool-bad-backup-')
    const directory = path.join(programDir, 'config')
    await mkdir(directory)
    await writeFile(path.join(directory, 'config.json'), 'null')
    vi.spyOn(ConfigStore.prototype, 'backupCorruptCopy').mockRejectedValueOnce(new Error('backup failed'))
    await expect(ConfigStore.create({ programDir, userDataDir: programDir })).rejects.toThrow('backup failed')
    expect(await readFile(path.join(directory, 'config.json'), 'utf8')).toBe('null')
  })

  it('migrates v1 dark appearance to a light palette without losing data', async () => {
    const programDir = await temporaryDirectory('qrtool-migrate-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    await mkdir(path.join(programDir, 'config'), { recursive: true })
    await writeFile(
      path.join(programDir, 'config', 'config.json'),
      JSON.stringify({
        schemaVersion: 1,
        api: {
          baseUrl: 'https://example.test/v1',
          apiKey: 'secret-key',
          timeoutSeconds: 30
        },
        qr: { size: 1024, errorCorrection: 'H', border: 4 },
        historyLimit: 80,
        appearance: {
          theme: 'dark',
          mood: 'aurora',
          backgroundImage: 'D:\\背景.png',
          material: {
            backgroundBlur: 17,
            refraction: 1.4,
            dispersion: 0.9,
            highlight: 1.1,
            frost: 0.5,
            elevation: 0.3,
            viscosity: 0.7
          }
        },
        output: { mode: 'custom', directory: 'D:\\输出' }
      }),
      'utf8'
    )

    const store = await ConfigStore.create({ programDir, userDataDir })
    expect(store.get().schemaVersion).toBe(2)
    expect(store.get().appearance.palette).toBe('mintGreen')
    expect(store.get().appearance.backgroundImage).toBe('D:\\背景.png')
    expect(store.get().appearance.material.backgroundBlur).toBe(17)
    expect(store.get().output).toEqual({ mode: 'custom', directory: 'D:\\输出' })
    expect(store.get().qr.engine).toBe('local')

    const saved = JSON.parse(
      await readFile(path.join(programDir, 'config', 'config.json'), 'utf8')
    ) as { schemaVersion: number; appearance: Record<string, unknown> }
    expect(saved.schemaVersion).toBe(2)
    expect(saved.appearance.palette).toBe('mintGreen')
    expect(saved.appearance).not.toHaveProperty('theme')
    expect(saved.appearance).not.toHaveProperty('mood')
  })

  it('defaults old v2 settings to local without rewriting their file', async () => {
    const programDir = await temporaryDirectory('qrtool-v2-local-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    await mkdir(path.join(programDir, 'config'), { recursive: true })
    const configPath = path.join(programDir, 'config', 'config.json')
    const original = JSON.stringify({
      schemaVersion: 2,
      qr: { size: 768, errorCorrection: 'Q', border: 8 },
      output: { mode: 'custom', directory: 'D:\\输出' }
    })
    await writeFile(configPath, original)
    const store = await ConfigStore.create({ programDir, userDataDir })
    expect(store.get().qr).toEqual({ engine: 'local', size: 768, errorCorrection: 'Q', border: 8 })
    expect(await readFile(configPath, 'utf8')).toBe(original)
  })

  it('persists engine choice and normalizes fractional QR settings', async () => {
    const programDir = await temporaryDirectory('qrtool-engine-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    const store = await ConfigStore.create({ programDir, userDataDir })
    await store.update((config) => {
      config.qr = { engine: 'caoliao', size: 512.8, errorCorrection: 'H', border: 3.2 }
    })
    const reloaded = await ConfigStore.create({ programDir, userDataDir })
    expect(reloaded.get().qr).toEqual({ engine: 'caoliao', size: 513, errorCorrection: 'H', border: 3 })
    expect(sanitizeConfig({ qr: { engine: 'unknown' } }).qr.engine).toBe('local')
  })

  it('writes and restores a data directory pointer', async () => {
    const programDir = await temporaryDirectory('qrtool-pointer-')
    const userDataDir = await temporaryDirectory('qrtool-user-')
    const dataDir = await temporaryDirectory('qrtool-data-')
    const store = await ConfigStore.create({ programDir, userDataDir })

    const message = await store.setDataRoot(dataDir)
    expect(message).toContain(dataDir)
    expect((await readFile(path.join(programDir, 'data_dir.txt'), 'utf8')).trim()).toBe(dataDir)

    const restored = await store.resetDataRoot()
    expect(restored).toContain('恢复为程序目录')
    await expect(readFile(path.join(programDir, 'data_dir.txt'), 'utf8')).rejects.toThrow()
  })
})

describe('data directory migration', () => {
  async function setup() {
    const programDir = await temporaryDirectory('qrtool-origin-')
    const destination = await temporaryDirectory('qrtool-destination-')
    const options = { programDir, userDataDir: programDir }
    const store = await ConfigStore.create(options)
    const directory = path.join(destination, 'config')
    await mkdir(directory)
    return {
      store, options, destination, directory,
      pointer: path.join(programDir, 'data_dir.txt'),
      config: path.join(directory, 'config.json'),
      history: path.join(directory, 'history.json'),
      sourceHistory: path.join(store.configDir, 'history.json')
    }
  }

  it('backs up different destination files byte for byte and prevents inherited history', async () => {
    const { store, options, destination, directory, config, history } = await setup()
    const previous = Buffer.from([0xff, 0x80, 0x41])
    const oldHistory = '[{"content":"previous user"}]'
    await writeFile(config, previous)
    await writeFile(history, oldHistory)
    await writeFile(path.join(directory, 'other.txt'), 'unrelated')
    const message = await store.setDataRoot(destination)
    const backups = (await readdir(directory)).filter((name) => name.startsWith('migration-backup-'))
    expect(backups).toHaveLength(1)
    const backup = path.join(directory, backups[0]!)
    expect(message).toContain(backup)
    expect(await readFile(path.join(backup, 'config.json'))).toEqual(previous)
    expect(await readFile(path.join(backup, 'history.json'), 'utf8')).toBe(oldHistory)
    expect(await readFile(config)).toEqual(await readFile(store.configPath))
    expect(JSON.parse(await readFile(history, 'utf8'))).toEqual([])
    expect(await readFile(path.join(directory, 'other.txt'), 'utf8')).toBe('unrelated')
    expect((await ConfigStore.create(options)).dataRoot).toBe(destination)
    expect(await store.setDataRoot(destination)).not.toContain('备份')
  })

  it('backs up only changed files on reset and retains the old custom data', async () => {
    const { store, options, destination, pointer, sourceHistory, history } = await setup()
    await writeFile(sourceHistory, '[{"content":"first"}]')
    await store.setDataRoot(destination)
    const custom = await ConfigStore.create(options)
    await writeFile(history, '[{"content":"new"}]')
    const message = await custom.resetDataRoot()
    const backup = (await readdir(store.configDir)).find((name) => name.startsWith('migration-backup-'))!
    const backupPath = path.join(store.configDir, backup)
    expect(message).toContain(backupPath)
    expect(await readdir(backupPath)).toEqual(['history.json'])
    expect(await readFile(path.join(backupPath, 'history.json'), 'utf8')).toContain('first')
    expect(await readFile(sourceHistory, 'utf8')).toContain('new')
    expect(await readFile(history)).toEqual(await readFile(sourceHistory))
    await expect(readFile(pointer)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('moves verified links on restart, backs up old links and migrates removals on reset', async () => {
    const { store, options, destination, directory } = await setup()
    const payload = 'unique-mini-code'
    const content = 'https://example.test/confirmed'
    const square = prepareSquare({ content, squareLink: true, miniPayload: payload })!
    const links = new MiniLinkStore(store.configDir)
    await links.run({ action: 'confirm', payload, recordId: 'id' }, { id: 'id', square })
    const file = path.join(directory, 'mini-links.json')
    await writeFile(file, 'old destination')
    await store.setDataRoot(destination)
    const backup = (await readdir(directory)).find((name) => name.startsWith('migration-backup-'))!
    expect(await readFile(path.join(directory, backup, 'mini-links.json'), 'utf8')).toBe('old destination')
    const custom = await ConfigStore.create(options)
    const migrated = new MiniLinkStore(custom.configDir)
    await expect(migrated.run({ action: 'lookup', payload })).resolves.toMatchObject({ content })
    await migrated.run({ action: 'forget', payload })
    await custom.resetDataRoot()
    const restored = await ConfigStore.create(options)
    await expect(new MiniLinkStore(restored.configDir).run({ action: 'lookup', payload })).resolves.toBeNull()
  })

  it('does not inherit a previous profile’s links from the migration destination', async () => {
    const { store, destination, directory } = await setup()
    const file = path.join(directory, 'mini-links.json')
    await writeFile(file, 'previous profile')
    await store.setDataRoot(destination)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({})
  })

  it.each(['config', 'history', 'mini-links'])('stops before touching any destination file for damaged source %s', async (kind) => {
    const { store, destination, config, history, pointer, sourceHistory } = await setup()
    await writeFile(config, 'keep config')
    await writeFile(history, 'keep history')
    const source = kind === 'mini-links' ? path.join(store.configDir, 'mini-links.json') :
      kind === 'config' ? store.configPath : sourceHistory
    await writeFile(source, kind === 'mini-links' ? '{"bad-id":{}}' : '{broken')
    await expect(store.setDataRoot(destination)).rejects.toThrow(/已损坏/)
    expect(await readFile(config, 'utf8')).toBe('keep config')
    expect(await readFile(history, 'utf8')).toBe('keep history')
    await expect(readFile(pointer)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('finishes all backups before replacing either destination file', async () => {
    const { store, destination, config, history, pointer } = await setup()
    await writeFile(config, 'keep config')
    await writeFile(history, 'keep history')
    const write = atomic.writeBufferAtomic
    vi.spyOn(atomic, 'writeBufferAtomic').mockImplementation(async (file, data, overwrite) => {
      if (file.includes('migration-backup-') && file.endsWith('history.json')) throw new Error('backup full')
      return write(file, data, overwrite)
    })
    await expect(store.setDataRoot(destination)).rejects.toThrow(/backup full/)
    expect(await readFile(config, 'utf8')).toBe('keep config')
    expect(await readFile(history, 'utf8')).toBe('keep history')
    await expect(readFile(pointer)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rolls back replacement and creation together when the directory pointer cannot be saved', async () => {
    const { store, destination, directory, config, history, pointer, sourceHistory } = await setup()
    const original = await readFile(store.configPath)
    await writeFile(config, 'keep config')
    const links = path.join(directory, 'mini-links.json')
    await writeFile(links, 'keep links')
    await writeFile(sourceHistory, '[{"content":"new history"}]')
    await writeFile(pointer, store.dataRoot)
    vi.spyOn(atomic, 'writeTextAtomic').mockRejectedValueOnce(new Error('pointer read only'))
    await expect(store.setDataRoot(destination)).rejects.toThrow(/pointer read only/)
    expect(await readFile(config, 'utf8')).toBe('keep config')
    expect(await readFile(links, 'utf8')).toBe('keep links')
    await expect(readFile(history)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(store.configPath)).toEqual(original)
    expect(await readFile(pointer, 'utf8')).toBe(store.dataRoot)
  })
})

