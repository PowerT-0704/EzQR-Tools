import { readFile } from 'node:fs/promises'

const FALLBACK_ANNOUNCEMENT = `# 开发公告

**当前版本：v7.5.0**

易码 EzQR-Tools 是来自 CDUT 的二维码解析与生成工具。本版支持微信小程序码本地解码、圆形重构、方码生成和实扫后记住同页链接。仅文本方码用于保存原文。
`

export class AnnouncementStore {
  constructor(private readonly filePath: string) {}

  async read(): Promise<string> {
    try {
      const content = await readFile(this.filePath, 'utf8')
      return content.trim() ? content : FALLBACK_ANNOUNCEMENT
    } catch {
      return FALLBACK_ANNOUNCEMENT
    }
  }
}

