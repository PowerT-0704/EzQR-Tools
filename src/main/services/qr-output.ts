import path from 'node:path'
import { access, mkdir, readdir } from 'node:fs/promises'
import { QR_FORMATS } from '../../shared/qr-formats'
import type { AppConfig, QrExportFormat } from '../../shared/types'
import { writeBufferAtomic } from './atomic-file'
import { AppError } from './errors'

async function createDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
}

export function customOutputDirectory(config: AppConfig): string | null {
  if (config.output.mode !== 'custom' || !config.output.directory.trim()) return null
  return path.resolve(config.output.directory.trim())
}

async function rebuildDestination(
  sourcePath: string,
  config: AppConfig,
  format: QrExportFormat,
  overwrite: boolean,
  write?: (target: string) => Promise<string>
): Promise<string> {
  const source = path.resolve(sourcePath)
  const customDirectory = customOutputDirectory(config)
  const targetDirectory = customDirectory ?? path.dirname(source)
  await createDirectory(targetDirectory)
  const stem = path.parse(source).name
  const alreadyRebuilt = format === 'png' && stem.toLowerCase().endsWith('_rebuild')
  const name = alreadyRebuilt ? stem : stem + (format === 'transparent-png' ? '_rebuild_transparent' : '_rebuild')
  const extension = '.' + QR_FORMATS[format].extension
  for (let index = alreadyRebuilt ? 1 : 0; ; index += 1) {
    const target = path.join(targetDirectory, name + (index ? '_' + index : '') + extension)
    if (!overwrite) {
      try {
        await access(target)
        continue
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    if (!write) return target
    try {
      return await write(target)
    } catch (error) {
      if (overwrite || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

export function buildRebuildPath(
  sourcePath: string,
  config: AppConfig,
  format: QrExportFormat = 'png',
  overwrite = false
): Promise<string> {
  return rebuildDestination(sourcePath, config, format, overwrite)
}

export function saveRebuildFile(
  sourcePath: string,
  config: AppConfig,
  bytes: Buffer,
  format: QrExportFormat = 'png',
  overwrite = false
): Promise<string> {
  return rebuildDestination(sourcePath, config, format, overwrite,
    (target) => saveQrFile(target, bytes, format, sourcePath, overwrite))
}

export async function saveQrFile(
  target: string,
  bytes: Buffer,
  format: QrExportFormat,
  sourcePath?: string,
  overwrite = false
): Promise<string> {
  const expected = '.' + QR_FORMATS[format].extension
  const extension = path.extname(target)
  if (extension && extension.toLowerCase() !== expected) {
    throw new AppError('INVALID_FORMAT', '文件扩展名应为 ' + expected + '，请修改文件名后重试')
  }
  const normalized = extension ? target : target + expected
  if (sourcePath && path.resolve(normalized).toLowerCase() === path.resolve(sourcePath).toLowerCase()) {
    throw new AppError('SAVE_FAILED', '请选择不同的文件名，保留原始图片')
  }
  try {
    await writeBufferAtomic(normalized, bytes, overwrite)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new AppError('EEXIST', '文件已存在，请使用其他文件名，或指定完整文件名并确认替换')
    }
    throw error
  }
  return normalized
}

export async function defaultDownloadDirectory(
  config: AppConfig,
  lastSavedPath: string | null
): Promise<string> {
  const custom = customOutputDirectory(config)
  if (custom) {
    await createDirectory(custom)
    return custom
  }
  if (lastSavedPath) return path.dirname(lastSavedPath)
  return process.env.USERPROFILE || process.cwd()
}

export async function listPngFiles(directory: string): Promise<string[]> {
  try {
    return (await readdir(directory))
      .filter((name) => name.toLowerCase().endsWith('.png'))
      .map((name) => path.join(directory, name))
  } catch {
    return []
  }
}

