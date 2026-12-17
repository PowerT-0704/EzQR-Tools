import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createDefaultConfig } from '../src/main/services/config-store'
import { buildRebuildPath, saveQrFile, saveRebuildFile } from '../src/main/services/qr-output'

const directories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'qrtool-output-'))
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

describe('QR output paths', () => {
  it('follows the source directory by default', async () => {
    const directory = await temporaryDirectory()
    const source = path.join(directory, 'sample.png')
    const target = await buildRebuildPath(source, createDefaultConfig())
    expect(target).toBe(path.join(directory, 'sample_rebuild.png'))
  })

  it('uses the custom output directory', async () => {
    const sourceDirectory = await temporaryDirectory()
    const outputDirectory = await temporaryDirectory()
    const config = createDefaultConfig()
    config.output = { mode: 'custom', directory: outputDirectory }
    const target = await buildRebuildPath(path.join(sourceDirectory, 'sample.png'), config)
    expect(target).toBe(path.join(outputDirectory, 'sample_rebuild.png'))
  })

  it('numbers rebuilds of existing rebuild files without overwriting', async () => {
    const directory = await temporaryDirectory()
    const config = createDefaultConfig()
    await writeFile(path.join(directory, 'sample_rebuild_1.png'), 'existing')
    const target = await buildRebuildPath(path.join(directory, 'sample_rebuild.png'), config)
    expect(target).toBe(path.join(directory, 'sample_rebuild_2.png'))
  })

  it('adds a PNG suffix and writes binary data', async () => {
    const directory = await temporaryDirectory()
    const target = await saveQrFile(path.join(directory, 'QRCode'), Buffer.from([1, 2, 3]), 'png')
    expect(target.endsWith('.png')).toBe(true)
  })

  it('numbers white PNGs by default and only replaces an explicitly selected result', async () => {
    const directory = await temporaryDirectory()
    const config = createDefaultConfig()
    const source = path.join(directory, 'sample.png')
    const target = path.join(directory, 'sample_rebuild.png')
    await writeFile(source, 'source')
    await writeFile(target, 'existing')
    expect(await buildRebuildPath(source, config)).toBe(path.join(directory, 'sample_rebuild_1.png'))
    const numbered = await saveRebuildFile(source, config, Buffer.from('copy'), 'png')
    expect(numbered).toBe(path.join(directory, 'sample_rebuild_1.png'))
    expect(await readFile(target, 'utf8')).toBe('existing')
    expect(await saveRebuildFile(source, config, Buffer.from('new'), 'png', true)).toBe(target)
    expect(await readFile(target, 'utf8')).toBe('new')
    expect(await readFile(source, 'utf8')).toBe('source')
    await expect(saveQrFile(source, Buffer.from('new'), 'png', source, true))
      .rejects.toMatchObject({ code: 'SAVE_FAILED' })
  })

  it.each(['png', 'transparent-png', 'svg'] as const)('reserves concurrent %s results without clobbering', async (format) => {
    const directory = await temporaryDirectory()
    const source = path.join(directory, 'sample.png')
    const config = createDefaultConfig()
    const contents = ['one', 'two', 'three', 'four']
    const saved = await Promise.all(contents.map((value) =>
      saveRebuildFile(source, config, Buffer.from(value), format)))
    expect(new Set(saved).size).toBe(contents.length)
    expect(await Promise.all(saved.map((file) => readFile(file, 'utf8')))).toEqual(contents)
    expect(await readdir(directory)).toHaveLength(contents.length)
  })

  it('rejects unconfirmed overwrites after normalizing an omitted extension', async () => {
    const directory = await temporaryDirectory()
    const name = path.join(directory, 'result')
    await writeFile(name + '.png', 'old')
    await expect(saveQrFile(name, Buffer.from('copy'), 'png')).rejects.toThrow('文件已存在')
    expect(await readFile(name + '.png', 'utf8')).toBe('old')
    await saveQrFile(name, Buffer.from('copy'), 'png', undefined, true)
    expect(await readFile(name + '.png', 'utf8')).toBe('copy')
  })

  it('numbers new format rebuilds and rejects mismatched extensions', async () => {
    const directory = await temporaryDirectory()
    const source = path.join(directory, 'sample.png')
    const config = createDefaultConfig()
    const svg = await buildRebuildPath(source, config, 'svg')
    expect(svg).toBe(path.join(directory, 'sample_rebuild.svg'))
    await saveQrFile(svg, Buffer.from('<svg/>'), 'svg')
    expect(await buildRebuildPath(source, config, 'svg')).toBe(path.join(directory, 'sample_rebuild_1.svg'))
    expect(await buildRebuildPath(source, config, 'transparent-png')).toBe(path.join(directory, 'sample_rebuild_transparent.png'))
    await expect(saveQrFile(path.join(directory, 'QRCode.png'), Buffer.from('<svg/>'), 'svg'))
      .rejects.toMatchObject({ code: 'INVALID_FORMAT' })
    await expect(saveQrFile(path.join(directory, 'sample'), Buffer.alloc(1), 'transparent-png', source))
      .rejects.toMatchObject({ code: 'SAVE_FAILED' })
  })
})

