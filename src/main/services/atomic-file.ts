import { randomUUID } from 'node:crypto'
import { constants, copyFile, link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export async function ensureDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
}

export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function writeAtomic(filePath: string, data: string | Buffer, overwrite: boolean): Promise<void> {
  const directory = path.dirname(filePath)
  await ensureDirectory(directory)
  const temporary = path.join(directory, '.ezqr-' + randomUUID() + '.tmp')
  let published = false
  try {
    await writeFile(temporary, data, { flag: 'wx' })
    if (overwrite) {
      await rename(temporary, filePath)
      published = true
      return
    }
    // Publish the complete file without a check-then-rename race against another writer.
    try {
      await link(temporary, filePath)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS' && code !== 'EINVAL') throw error
      // FAT and some network shares do not support hard links.
      await copyFile(temporary, filePath, constants.COPYFILE_EXCL)
    }
  } finally {
    if (!published) await rm(temporary, { force: true }).catch(() => undefined)
  }
}

export function writeTextAtomic(filePath: string, content: string): Promise<void> {
  return writeAtomic(filePath, content, true)
}

export function writeBufferAtomic(filePath: string, content: Buffer, overwrite = true): Promise<void> {
  return writeAtomic(filePath, content, overwrite)
}

export async function pathIsWritable(directory: string): Promise<boolean> {
  try {
    await ensureDirectory(directory)
    const probe = path.join(directory, `.write-test-${randomUUID()}`)
    await writeFile(probe, '')
    await rm(probe, { force: true })
    return true
  } catch {
    return false
  }
}

