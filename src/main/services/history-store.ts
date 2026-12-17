import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { rename } from 'node:fs/promises'
import type { HistoryRecord } from '../../shared/types'
import { readTextIfExists, writeTextAtomic } from './atomic-file'

function formatLocalTime(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  ].join(' ')
}

export class HistoryStore {
  readonly warnings: string[] = []
  private readonly filePath: string
  private limit: number
  private records: HistoryRecord[] = []
  private pendingWrites: Promise<void> = Promise.resolve()
  private blocked = false

  constructor(configDir: string, limit: number) {
    this.filePath = path.join(configDir, 'history.json')
    this.limit = Math.max(1, Math.floor(limit))
  }

  async load(): Promise<void> {
    return this.queueWrite(() => this.loadRecords())
  }

  private async loadRecords(): Promise<void> {
    this.warnings.length = 0
    this.blocked = false
    const raw = await readTextIfExists(this.filePath)
    if (raw === null) {
      this.records = []
      return
    }
    let entries: unknown = null
    try {
      entries = JSON.parse(raw.replace(/^\uFEFF/, ''))
    } catch {
      // An unreadable file must be preserved before the first new history write.
      entries = null
    }
    const valid = Array.isArray(entries)
      ? entries.filter((item): item is Record<string, unknown> & { content: string } =>
        Boolean(item && typeof item === 'object' && typeof item.content === 'string'))
      : []
    this.records = valid.slice(0, this.limit).map((item) => ({
      id: typeof item.id === 'string' ? item.id : randomUUID(),
      time: typeof item.time === 'string' ? item.time : formatLocalTime(),
      type: item.type === 'rebuild' ? 'rebuild' : 'generate',
      content: item.content,
      savedPath: typeof item.savedPath === 'string' ? item.savedPath : ''
    }))
    if (Array.isArray(entries) && valid.length === entries.length) return

    const backup = path.join(path.dirname(this.filePath), 'history.corrupt-' + randomUUID() + '.json')
    try {
      await rename(this.filePath, backup)
    } catch {
      this.blocked = true
      this.warnings.push('无法备份损坏的历史记录，已暂停写入以保护原文件。请检查数据目录权限。')
      return
    }
    this.warnings.push('历史记录损坏，原文件已保留在 ' + backup)
    if (this.records.length) {
      try {
        await this.persist(this.records)
      } catch {
        this.warnings.push('已恢复可读取的记录，但未能保存。请检查数据目录权限。')
      }
    }
  }

  get(): HistoryRecord[] {
    return structuredClone(this.records)
  }

  async setLimit(limit: number): Promise<void> {
    const next = Math.max(1, Math.floor(limit))
    return this.queueWrite(async () => {
      if (this.limit === next) return
      if (this.records.length > next) await this.persist(this.records.slice(0, next))
      this.limit = next
    })
  }

  flush(): Promise<void> {
    return this.pendingWrites
  }

  private async persist(records: HistoryRecord[]): Promise<void> {
    if (this.blocked) throw new Error('历史记录损坏，无法安全保存。请先备份并修复历史文件。')
    await writeTextAtomic(this.filePath, JSON.stringify(records, null, 2) + '\n')
    this.records = records
  }

  private queueWrite<T>(write: () => Promise<T>): Promise<T> {
    const operation = this.pendingWrites.then(write)
    this.pendingWrites = operation.then(() => undefined, () => undefined)
    return operation
  }

  async add(
    type: HistoryRecord['type'],
    content: string,
    savedPath = ''
  ): Promise<HistoryRecord> {
    const record: HistoryRecord = {
      id: randomUUID(),
      time: formatLocalTime(),
      type,
      content,
      savedPath
    }
    return this.queueWrite(async () => {
      const records = [record, ...this.records].slice(0, this.limit)
      await this.persist(records)
      return structuredClone(record)
    })
  }

  async updateSavedPath(id: string, savedPath: string): Promise<void> {
    return this.queueWrite(async () => {
      if (!this.records.some((item) => item.id === id)) return
      const records = this.records.map((item) => item.id === id ? { ...item, savedPath } : item)
      await this.persist(records)
    })
  }

  async clear(): Promise<void> {
    return this.queueWrite(() => this.persist([]))
  }

  async save(): Promise<void> {
    return this.queueWrite(() => this.persist(this.records))
  }
}

