import { constants, copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  DEFAULT_BASE_URL,
  DEFAULT_ERROR_CORRECTION,
  DEFAULT_HISTORY_LIMIT,
  DEFAULT_QR_BORDER,
  DEFAULT_QR_ENGINE,
  DEFAULT_QR_SIZE,
  DEFAULT_TIMEOUT_SECONDS,
  MATERIAL_LIMITS
} from '../../shared/constants'
import type {
  AppConfig,
  AppSettingsView,
  MaterialSettings,
  PaletteName
} from '../../shared/types'
import {
  ensureDirectory,
  pathIsWritable,
  readTextIfExists,
  writeBufferAtomic,
  writeTextAtomic
} from './atomic-file'
import { MINI_LINK_FILE, parseMiniLinks, readMiniLinks } from './mini-links'

const DATA_DIR_POINTER = 'data_dir.txt'

async function snapshot(file: string): Promise<Buffer | null> {
  if (path.basename(file) === MINI_LINK_FILE) return readMiniLinks(file)
  try {
    return await readFile(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function parseConfig(raw: string): Record<string, unknown> {
  const value: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('配置文件格式无效')
  return value as Record<string, unknown>
}

const PALETTES: PaletteName[] = ['mistBlue', 'sakuraPink', 'mintGreen']
const CORRECTIONS = ['L', 'M', 'Q', 'H'] as const

const LEGACY_MOOD_TO_PALETTE: Record<string, PaletteName> = {
  tidal: 'mistBlue',
  aurora: 'mintGreen',
  ember: 'sakuraPink'
}

export interface ConfigStoreOptions {
  programDir: string
  userDataDir: string
  dataRootOverride?: string
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function defaultMaterial(): MaterialSettings {
  return {
    backgroundBlur: MATERIAL_LIMITS.backgroundBlur.default,
    refraction: MATERIAL_LIMITS.refraction.default,
    dispersion: MATERIAL_LIMITS.dispersion.default,
    highlight: MATERIAL_LIMITS.highlight.default,
    frost: MATERIAL_LIMITS.frost.default,
    elevation: MATERIAL_LIMITS.elevation.default,
    viscosity: MATERIAL_LIMITS.viscosity.default
  }
}

export function createDefaultConfig(): AppConfig {
  return {
    schemaVersion: 2,
    api: {
      baseUrl: DEFAULT_BASE_URL,
      apiKey: '',
      timeoutSeconds: DEFAULT_TIMEOUT_SECONDS
    },
    qr: {
      engine: DEFAULT_QR_ENGINE,
      size: DEFAULT_QR_SIZE,
      errorCorrection: DEFAULT_ERROR_CORRECTION,
      border: DEFAULT_QR_BORDER
    },
    historyLimit: DEFAULT_HISTORY_LIMIT,
    appearance: {
      style: 'liquid',
      tone: 'system',
      palette: 'mistBlue',
      backgroundImage: '',
      material: defaultMaterial()
    },
    output: {
      mode: 'source',
      directory: ''
    }
  }
}

function sanitizeMaterial(raw: unknown): MaterialSettings {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    backgroundBlur: clamp(
      value.backgroundBlur,
      MATERIAL_LIMITS.backgroundBlur.min,
      MATERIAL_LIMITS.backgroundBlur.max,
      MATERIAL_LIMITS.backgroundBlur.default
    ),
    refraction: clamp(
      value.refraction,
      MATERIAL_LIMITS.refraction.min,
      MATERIAL_LIMITS.refraction.max,
      MATERIAL_LIMITS.refraction.default
    ),
    dispersion: clamp(
      value.dispersion,
      MATERIAL_LIMITS.dispersion.min,
      MATERIAL_LIMITS.dispersion.max,
      MATERIAL_LIMITS.dispersion.default
    ),
    highlight: clamp(
      value.highlight,
      MATERIAL_LIMITS.highlight.min,
      MATERIAL_LIMITS.highlight.max,
      MATERIAL_LIMITS.highlight.default
    ),
    frost: clamp(
      value.frost,
      MATERIAL_LIMITS.frost.min,
      MATERIAL_LIMITS.frost.max,
      MATERIAL_LIMITS.frost.default
    ),
    elevation: clamp(
      value.elevation,
      MATERIAL_LIMITS.elevation.min,
      MATERIAL_LIMITS.elevation.max,
      MATERIAL_LIMITS.elevation.default
    ),
    viscosity: clamp(
      value.viscosity,
      MATERIAL_LIMITS.viscosity.min,
      MATERIAL_LIMITS.viscosity.max,
      MATERIAL_LIMITS.viscosity.default
    )
  }
}

export function sanitizeConfig(raw: unknown): AppConfig {
  const defaults = createDefaultConfig()
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const api = source.api && typeof source.api === 'object' ? (source.api as Record<string, unknown>) : {}
  const qr = source.qr && typeof source.qr === 'object' ? (source.qr as Record<string, unknown>) : {}
  const appearance =
    source.appearance && typeof source.appearance === 'object'
      ? (source.appearance as Record<string, unknown>)
      : {}
  const output =
    source.output && typeof source.output === 'object' ? (source.output as Record<string, unknown>) : {}

  const palette = PALETTES.includes(appearance.palette as PaletteName)
    ? (appearance.palette as PaletteName)
    : LEGACY_MOOD_TO_PALETTE[String(appearance.mood)] ?? defaults.appearance.palette
  const errorCorrection = CORRECTIONS.includes(qr.errorCorrection as (typeof CORRECTIONS)[number])
    ? (qr.errorCorrection as AppConfig['qr']['errorCorrection'])
    : defaults.qr.errorCorrection
  const outputMode = output.mode === 'custom' ? 'custom' : 'source'

  return {
    schemaVersion: 2,
    api: {
      baseUrl:
        typeof api.baseUrl === 'string' && api.baseUrl.trim()
          ? api.baseUrl.trim().replace(/\/+$/, '')
          : defaults.api.baseUrl,
      apiKey: typeof api.apiKey === 'string' ? api.apiKey.trim() : '',
      timeoutSeconds: clamp(api.timeoutSeconds, 5, 120, defaults.api.timeoutSeconds)
    },
    qr: {
      engine: qr.engine === 'caoliao' ? 'caoliao' : DEFAULT_QR_ENGINE,
      size: Math.round(clamp(qr.size, 128, 4096, defaults.qr.size)),
      errorCorrection,
      border: Math.round(clamp(qr.border, 0, 16, defaults.qr.border))
    },
    historyLimit: clamp(source.historyLimit, 1, 500, defaults.historyLimit),
    appearance: {
      style: appearance.style === 'glass' ? 'glass' : 'liquid',
      tone: appearance.tone === 'light' || appearance.tone === 'dark' ? appearance.tone : 'system',
      palette,
      backgroundImage:
        typeof appearance.backgroundImage === 'string' ? appearance.backgroundImage : '',
      material: sanitizeMaterial(appearance.material)
    },
    output: {
      mode: outputMode,
      directory: typeof output.directory === 'string' ? output.directory.trim() : ''
    }
  }
}

export class ConfigStore {
  readonly programDir: string
  readonly userDataDir: string
  readonly dataRootOverride?: string
  readonly warnings: string[] = []
  dataRoot = ''
  configDir = ''
  configPath = ''
  private config: AppConfig
  private pending: Promise<void> = Promise.resolve()

  private constructor(options: ConfigStoreOptions, dataRoot: string) {
    this.programDir = options.programDir
    this.userDataDir = options.userDataDir
    this.dataRootOverride = options.dataRootOverride
    this.dataRoot = dataRoot
    this.configDir = path.join(dataRoot, 'config')
    this.configPath = path.join(this.configDir, 'config.json')
    this.config = createDefaultConfig()
  }

  static async create(options: ConfigStoreOptions): Promise<ConfigStore> {
    const preferred = await ConfigStore.resolveDataRoot(options)
    let selected = preferred.root
    if (!(await pathIsWritable(path.join(selected, 'config')))) {
      selected = options.userDataDir
    }
    const store = new ConfigStore(options, selected)
    if (preferred.warning) store.warnings.push(preferred.warning)
    if (selected !== preferred.root) {
      store.warnings.push(
        `程序目录不可写，配置已回退到：${selected}。如需便携数据，请将程序移动到可写目录。`
      )
    }
    await store.load()
    return store
  }

  private static async resolveDataRoot(
    options: ConfigStoreOptions
  ): Promise<{ root: string; warning?: string }> {
    if (options.dataRootOverride?.trim()) {
      return { root: path.resolve(options.dataRootOverride.trim()) }
    }
    const pointerPath = path.join(options.programDir, DATA_DIR_POINTER)
    try {
      const pointed = (await readFile(pointerPath, 'utf8')).trim()
      if (pointed) {
        const resolved = path.resolve(pointed)
        const info = await stat(resolved).catch(() => null)
        if (info?.isDirectory()) return { root: resolved }
      }
    } catch {
      // 没有引导文件时使用程序目录。
    }
    return { root: options.programDir }
  }

  private async load(): Promise<void> {
    await ensureDirectory(this.configDir)
    const raw = await readTextIfExists(this.configPath)
    if (raw === null) {
      this.config = createDefaultConfig()
      await this.save()
      return
    }
    let parsed: Record<string, unknown>
    try {
      parsed = parseConfig(raw)
    } catch {
      const backup = await this.backupCorruptCopy()
      this.config = createDefaultConfig()
      await this.save()
      this.warnings.push(`配置文件损坏，已备份为 ${backup} 并恢复默认配置。`)
      return
    }
    this.config = sanitizeConfig(parsed)
    const legacyAppearance =
      parsed.appearance && typeof parsed.appearance === 'object'
        ? (parsed.appearance as Record<string, unknown>)
        : {}
    // A failed write during a schema upgrade must not mark a valid file as corrupt.
    if (parsed.schemaVersion !== 2 || 'theme' in legacyAppearance || 'mood' in legacyAppearance) {
      await this.save()
    }
  }

  get(): AppConfig {
    return structuredClone(this.config)
  }

  async save(): Promise<void> {
    await writeTextAtomic(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`)
  }

  async update(mutator: (config: AppConfig) => void): Promise<AppConfig> {
    const write = this.pending.then(async () => {
      const next = this.get()
      mutator(next)
      const clean = sanitizeConfig(next)
      await writeTextAtomic(this.configPath, `${JSON.stringify(clean, null, 2)}\n`)
      this.config = clean
      return this.get()
    })
    this.pending = write.then(() => undefined, () => undefined)
    return write
  }

  async setDataRoot(newRoot: string): Promise<string> {
    if (this.dataRootOverride) {
      throw new Error('当前通过测试环境变量指定了数据目录，无法在界面中修改。')
    }
    const target = path.resolve(newRoot)
    await ensureDirectory(target)
    if (!(await pathIsWritable(target))) throw new Error('目标目录不可写。')
    if (!path.relative(this.programDir, target)) return this.resetDataRoot()
    const backup = await this.migrateData(target, false)
    return `数据目录已设置为：\n${target}${backup}\n\n重启程序后生效。`
  }

  async resetDataRoot(): Promise<string> {
    if (this.dataRootOverride) {
      throw new Error('当前通过测试环境变量指定了数据目录，无法在界面中修改。')
    }
    const backup = await this.migrateData(this.programDir, true)
    return '已恢复为程序目录，配置、历史记录和小程序码关联已迁回，重启后生效。' + backup
  }

  private async migrateData(target: string, reset: boolean): Promise<string> {
    await this.pending
    const directory = path.join(target, 'config')
    await ensureDirectory(directory)
    const changes: { file: string; before: Buffer | null; after: Buffer }[] = []
    if (path.relative(this.configDir, directory)) {
      for (const name of ['config.json', 'history.json', MINI_LINK_FILE]) {
        const file = path.join(directory, name)
        const source = await snapshot(path.join(this.configDir, name))
        const before = await snapshot(file)
        if (!source && name === 'config.json') throw new Error('源配置文件不存在，已停止迁移。')
        if (!source && !before) continue
        // A new profile must not inherit the destination's history or verified links.
        const after = source ?? Buffer.from(name === MINI_LINK_FILE ? '{}\n' : '[]\n')
        try {
          if (name === 'config.json') parseConfig(after.toString('utf8'))
          else if (name === MINI_LINK_FILE) parseMiniLinks(after)
          else if (!Array.isArray(JSON.parse(after.toString('utf8').replace(/^\uFEFF/, '')))) {
            throw new Error('历史记录格式无效')
          }
        } catch {
          throw new Error(`源文件 ${name} 已损坏，已停止迁移。请先修复原文件。`)
        }
        if (!before?.equals(after)) changes.push({ file, before, after })
      }
    }

    let backup = ''
    const written: typeof changes = []
    try {
      // Finish every backup before changing any file. Keep the original bytes
      // even when a destination file is damaged or uses a different encoding.
      for (const { file, before } of changes) {
        if (!before) continue
        backup ||= await mkdtemp(path.join(directory, 'migration-backup-'))
        await writeBufferAtomic(path.join(backup, path.basename(file)), before, false)
      }
      for (const change of changes) {
        if (change.before && !(await snapshot(change.file))?.equals(change.before)) {
          throw new Error('目标文件已更改，请重新迁移。')
        }
        await writeBufferAtomic(change.file, change.after, change.before !== null)
        written.push(change)
      }
      const pointer = path.join(this.programDir, DATA_DIR_POINTER)
      if (reset) await rm(pointer, { force: true })
      else await writeTextAtomic(pointer, target)
    } catch (error) {
      const unrestored: string[] = []
      for (const { file, before, after } of written.reverse()) {
        try {
          if (!(await snapshot(file))?.equals(after)) throw new Error('目标文件已更改')
          if (before) await writeBufferAtomic(file, before)
          else await rm(file)
        } catch {
          unrestored.push(file)
        }
      }
      const detail = error instanceof Error ? error.message : String(error)
      const warning = unrestored.length ? '\n请检查未回滚的文件：' + unrestored.join('、') : ''
      throw new Error('迁移失败，原数据目录未切换。' + detail + warning + (backup ? '\n备份目录：' + backup : ''))
    }
    return backup ? '\n\n目标目录中的旧文件已备份至：\n' + backup : ''
  }

  settingsView(backgroundImageUrl: string): AppSettingsView {
    const config = this.get()
    return {
      api: {
        baseUrl: config.api.baseUrl,
        timeoutSeconds: config.api.timeoutSeconds,
        hasApiKey: Boolean(config.api.apiKey)
      },
      qr: { ...config.qr },
      historyLimit: config.historyLimit,
      appearance: structuredClone(config.appearance),
      output: { ...config.output },
      dataRoot: this.dataRoot,
      backgroundImageUrl,
      backgroundImageName: config.appearance.backgroundImage
        ? path.basename(config.appearance.backgroundImage)
        : ''
    }
  }

  async backupCorruptCopy(): Promise<string> {
    const backup = path.join(this.configDir, `config-backup-${randomUUID()}.json`)
    await copyFile(this.configPath, backup, constants.COPYFILE_EXCL)
    return backup
  }
}

