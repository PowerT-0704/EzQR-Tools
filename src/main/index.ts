import { basename, dirname, extname, join, parse, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { access, readFile } from 'node:fs/promises'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  protocol,
  shell
} from 'electron'
import {
  APP_AUTHOR_EMAIL,
  APP_NAME,
  APP_USER_MODEL_ID,
  IMAGE_EXTENSIONS,
  MAX_QR_SOURCE_BYTES,
  MEDIA_SCHEME,
  UI_TEXT_LIMIT
} from '../shared/constants'
import { IPC } from '../shared/channels'
import { QR_FORMATS } from '../shared/qr-formats'
import type {
  ApiStatus,
  AppSettingsView,
  BootstrapData,
  ConversionRequest,
  ConversionResult,
  ConversionSource,
  DecodeRequest,
  DecodeResult,
  DataRootChange,
  GenerateRequest,
  GenerateResult,
  HistoryRecord,
  MediaSelection,
  MiniLinkRequest,
  OperationProgress,
  QrExportFormat,
  RebuildRequest,
  RebuildResult,
  SaveQrRequest,
  SaveQrResult,
  ScanTarget,
  SettingsPatch,
  TextImportResult,
  UpdateInfo,
  WindowState
} from '../shared/types'
import { AnnouncementStore } from './services/announcement-store'
import { CaoliaoQrEngine } from './services/caoliao-qr-engine'
import { ConfigStore } from './services/config-store'
import { AppError, messageFromError } from './services/errors'
import { validateExternalUrl } from './services/external-links'
import { HistoryStore } from './services/history-store'
import { MediaStore, type PreviewSlot } from './services/media-store'
import { MiniLinkStore, prepareSquare, type SquareIntent } from './services/mini-links'
import { runImageJob, stopImageWorker } from './services/image-queue'
import { validateNormalizedPng, validateQrSource } from './services/image-input'
import { validateExportFormat, validateQrSettings } from './services/qr-code-engine'
import {
  buildRebuildPath,
  saveRebuildFile,
  customOutputDirectory,
  defaultDownloadDirectory,
  saveQrFile
} from './services/qr-output'
import { importTextFile } from './services/text-import'
import { checkForLatestRelease } from './services/update-service'

const moduleDirectory = dirname(fileURLToPath(import.meta.url))
const developmentUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL

if (process.env.QRTOOL_USER_DATA_DIR) {
  app.setPath('userData', resolve(process.env.QRTOOL_USER_DATA_DIR))
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let configStore: ConfigStore
let historyStore: HistoryStore
let miniLinkStore: MiniLinkStore
let announcementStore: AnnouncementStore
const mediaStore = new MediaStore()
let busyRebuild = false
let busyDecode = false
let busyGenerate = false
let busyConvert = false
let busySave = false
let busyApiCheck = false
interface ExportArtifact {
  id: string
  bytes: Buffer
  format: QrExportFormat
}
let lastSquare: (ExportArtifact & { square: SquareIntent }) | null = null
let lastGenerated: ExportArtifact | null = null
let conversionSource: ConversionSource | null = null
let lastConverted: (ExportArtifact & { sourcePath: string }) | null = null
let lastGeneratedSavedPath: string | null = null
let lastRebuiltPath: string | null = null
let apiStatus: ApiStatus = { ok: null, message: '草料解析：未检测', checkedAt: null }

function validateOnlinePng(bytes: Uint8Array): Promise<void> {
  return runImageJob('validatePng', { bytes })
}

function resourcesDirectory(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'resources')
    : join(app.getAppPath(), 'resources')
}

async function exists(filePath: string): Promise<boolean> {
  return access(filePath)
    .then(() => true)
    .catch(() => false)
}

function rendererWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error('主窗口尚未就绪')
  }
  return mainWindow
}

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function sendProgress(operationId: string, kind: OperationProgress['kind'], message: string): void {
  const event: OperationProgress = { operationId, kind, message }
  send(IPC.progress, event)
}

function notifyHistory(): void {
  send(IPC.historyChanged, historyStore.get())
}

let background: { path: string; url: string } | undefined

function settingsView(): AppSettingsView {
  const path = configStore.get().appearance.backgroundImage
  if (!background || background.path !== path) {
    background = { path, url: path ? mediaStore.addFile(path, 'background') : '' }
  }
  return configStore.settingsView(background.url)
}

function windowState(): WindowState {
  return { maximized: Boolean(mainWindow?.isMaximized()) }
}

async function prepareImage(filePath: string, qrSource = true, preview?: PreviewSlot): Promise<MediaSelection> {
  const resolved = resolve(filePath)
  if (!IMAGE_EXTENSIONS.includes(extname(resolved).toLowerCase() as (typeof IMAGE_EXTENSIONS)[number])) {
    throw new AppError('IMAGE_TYPE', '不支持的图片格式，请选择 PNG / JPG / BMP / GIF / WebP')
  }
  if (!(await exists(resolved))) {
    throw new AppError('IMAGE_MISSING', '文件不存在或已被移动')
  }
  if (qrSource) await validateQrSource(resolved)
  return {
    path: resolved,
    previewUrl: mediaStore.addFile(resolved, preview),
    name: basename(resolved)
  }
}

async function prepareConversionImage(filePath: unknown): Promise<ConversionSource> {
  if (busyConvert || busySave) throw new AppError('BUSY', '请等待当前转换或保存完成')
  if (typeof filePath !== 'string' || extname(filePath).toLowerCase() !== '.png') {
    throw new AppError('IMAGE_TYPE', '请选择 PNG 图片')
  }
  const selection = await prepareImage(filePath, true, 'convert-source')
  conversionSource = { ...selection, sourceId: randomUUID() }
  lastConverted = null
  return conversionSource
}

async function convertImage(request: ConversionRequest): Promise<ConversionResult> {
  if (busyConvert || busySave) throw new AppError('BUSY', '请等待当前转换或保存完成')
  if (!request || typeof request.operationId !== 'string' || !request.operationId.trim() ||
      typeof request.sourceId !== 'string' ||
      (request.mode !== 'remove-white' && request.mode !== 'trace-transparent' && request.mode !== 'white-to-svg')) {
    throw new AppError('INVALID_REQUEST', '转换请求无效')
  }
  const source = conversionSource
  const previous = lastConverted
  const reuseTransparent = request.mode === 'trace-transparent' && previous?.format === 'transparent-png' &&
    request.sourceId === previous.id
  if (!source || !reuseTransparent && source.sourceId !== request.sourceId) {
    throw new AppError('IMAGE_MISSING', '请重新选择要转换的 PNG 图片')
  }
  busyConvert = true
  try {
    sendProgress(request.operationId, 'convert', '正在本地转换 PNG…')
    let bytes: Buffer
    if (reuseTransparent) {
      bytes = previous.bytes
    } else {
      await validateQrSource(source.path)
      bytes = await readFile(source.path)
      if (bytes.byteLength > MAX_QR_SOURCE_BYTES) {
        throw new AppError('IMAGE_TOO_LARGE', '二维码源图片最多 32 MiB，请裁剪或缩小后重试')
      }
    }
    const converted = await runImageJob('convert', { bytes, mode: request.mode })
    const result = { ...converted, bytes: Buffer.from(converted.bytes) }
    const resultId = randomUUID()
    lastConverted = { ...result, id: resultId, sourcePath: source.path }
    return {
      resultId,
      format: result.format,
      previewUrl: mediaStore.addBuffer(result.bytes, QR_FORMATS[result.format].mime, 'convert-result')
    }
  } finally {
    busyConvert = false
  }
}

async function decode(request: DecodeRequest): Promise<DecodeResult> {
  if (busyDecode) throw new AppError('BUSY', '已有二维码解析任务正在进行')
  if (!request || typeof request.operationId !== 'string' || !request.operationId.trim() ||
      typeof request.path !== 'string' || !request.path.trim()) {
    throw new AppError('INVALID_REQUEST', '请求参数不完整')
  }
  busyDecode = true
  try {
    // A temporary import inside the square dialog must not evict the decode page's source.
    const source = await prepareImage(request.path, true, request.forSquare === true ? undefined : 'decode-source')
    sendProgress(request.operationId, 'decode', '正在本地解析二维码…')
    // This path deliberately has no engine settings, encoder, output or history calls.
    validateNormalizedPng(request.normalizedPng)
    const { width, height, targets, fingerprint } = await runImageJob('scan', { bytes: request.normalizedPng },
      (message) => sendProgress(request.operationId, 'decode', message))
    const contents = targets.flatMap((entry) => entry.kind === 'qr' ? [entry.text] : [])
    return { contents, width, height, targets, fingerprint, sourcePath: source.path, sourcePreviewUrl: source.previewUrl }
  } finally {
    busyDecode = false
  }
}

async function rebuild(request: RebuildRequest): Promise<RebuildResult> {
  if (busyRebuild) throw new AppError('BUSY', '已有二维码重构任务正在进行')
  if (
    !request ||
    typeof request.operationId !== 'string' ||
    !request.operationId.trim() ||
    typeof request.path !== 'string' ||
    !request.path
  ) {
    throw new AppError('INVALID_REQUEST', '请求参数不完整')
  }
  busyRebuild = true
  try {
    sendProgress(request.operationId, 'rebuild', '准备解析图片…')
    const config = configStore.get()
    const qr = validateQrSettings(request.qr === undefined ? config.qr : request.qr)
    const format = validateExportFormat(request.format, 'local')
    const source = await prepareImage(request.path, true, 'rebuild-source')
    const selection = request.target
    if (selection?.localOnly || selection?.expected?.kind === 'mini') qr.engine = 'local'
    if (selection && (!Number.isSafeInteger(selection.index) || selection.index < 0 || !selection.fingerprint)) {
      throw new AppError('INVALID_REQUEST', '请选择有效的重构目标')
    }
    validateNormalizedPng(request.normalizedPng)
    const progress = (message: string): void => sendProgress(request.operationId, 'rebuild', message)
    progress('正在本地识别码型…')
    const scan = await runImageJob('scan', {
      bytes: request.normalizedPng,
      rebuild: { qr, format, targetIndex: selection?.index, fingerprint: selection?.fingerprint }
    }, progress)
    const checkTarget = (entry: ScanTarget | undefined): void => {
      if (!selection) return
      const expected = selection.expected
      if (!entry || !expected || entry.kind !== expected.kind ||
          (entry.kind === 'qr' && expected.kind === 'qr' && entry.text !== expected.text) ||
          (entry.kind === 'mini' && expected.kind === 'mini' && expected.payload?.status === 'verified' &&
            (entry.payload?.status !== 'verified' || entry.payload.text !== expected.payload.text))) {
        throw new AppError('TARGET_CHANGED', '识别结果已变化，请重新选择重构目标')
      }
    }
    let targets: ScanTarget[] = scan.targets
    let bytes: Buffer
    if (scan.online) {
      validateExportFormat(format, qr.engine)
      if (request.normalizedPng.length > MAX_QR_SOURCE_BYTES) {
        throw new AppError('IMAGE_TOO_LARGE', '在线处理图片最多 32 MiB，请改用本地处理')
      }
      if (scan.unrecognized) {
        const choice = await dialog.showMessageBox(rendererWindow(), {
          type: 'question', title: '未识别到标准二维码', buttons: ['取消', '仍上传草料'],
          defaultId: 0, cancelId: 0, message: '图片无法在本地确认码型，是否将整张图片上传草料？',
          detail: '若图片中包含微信小程序码或敏感内容，请取消并换用清晰原图。'
        })
        if (choice.response !== 1) throw new AppError('QR_NOT_FOUND', '未识别到二维码，已取消上传')
      }
      progress('正在通过草料解析二维码…')
      const engine = new CaoliaoQrEngine(config.api, validateOnlinePng)
      const texts = await engine.decode({ bytes: request.normalizedPng, name: 'snapshot.png' })
      if (!texts.length) throw new AppError('QR_NOT_FOUND', '未识别到二维码，请确认图片中包含完整清晰的二维码')
      targets = texts.map((text) => ({ kind: 'qr', text }))
      checkTarget(targets[scan.index])
      const text = texts[scan.index]
      if (text === undefined) throw new AppError('TARGET_CHANGED', '请选择有效的重构目标')
      if (text.length > UI_TEXT_LIMIT) throw new AppError('CONTENT_TOO_LONG', '解析内容超过界面字符上限')
      progress('解析成功，正在通过草料生成高清二维码…')
      bytes = await engine.encode(text, qr, format)
    } else {
      checkTarget(targets[scan.index])
      if (!scan.bytes) throw new AppError('LOCAL_ENCODE_FAILED', '无法重构当前图片，请重试')
      bytes = Buffer.from(scan.bytes)
    }
    const selected = targets[scan.index]!
    const content = selected.kind === 'qr' ? selected.text : ''
    const contents = targets.flatMap((item) => item.kind === 'qr' ? [item.text] : [])
    let target: string
    try {
      let overwrite = false
      if (request.overwrite === true) {
        const destination = await buildRebuildPath(source.path, config, format, true)
        if (await exists(destination)) {
          const choice = await dialog.showMessageBox(rendererWindow(), {
            type: 'warning', buttons: ['另存并编号', '替换'], defaultId: 0, cancelId: 0,
            message: '同名重构文件已存在，是否替换？', detail: destination
          })
          overwrite = choice.response === 1
        }
      }
      target = await saveRebuildFile(source.path, config, bytes, format, overwrite)
    } catch (error) {
      throw new AppError('SAVE_FAILED', `二维码已解析，但保存失败，请检查保存位置后重试：${messageFromError(error)}`)
    }
    lastRebuiltPath = target
    let warning: string | undefined
    try {
      await historyStore.add('rebuild', selected.kind === 'mini' ? '微信小程序码 · 几何重构' : content, target)
      notifyHistory()
    } catch {
      warning = '文件已保存，历史记录写入失败，请检查数据目录权限'
    }
    return {
      fingerprint: scan.fingerprint, width: scan.width, height: scan.height, targets, targetIndex: scan.index,
      engine: scan.online ? 'caoliao' : 'local', warning, format, contents, content,
      sourcePath: source.path,
      savedPath: target,
      sourcePreviewUrl: source.previewUrl,
      rebuiltPreviewUrl: mediaStore.addBuffer(bytes, QR_FORMATS[format].mime, 'rebuilt')
    }
  } finally {
    busyRebuild = false
  }
}

async function generate(request: GenerateRequest): Promise<GenerateResult> {
  if (busyGenerate) throw new AppError('BUSY', '已有二维码生成任务正在进行')
  if (
    !request ||
    typeof request.operationId !== 'string' ||
    !request.operationId.trim() ||
    typeof request.content !== 'string'
  ) {
    throw new AppError('INVALID_REQUEST', '请求参数不完整')
  }
  const content = request.content
  if (!content.trim()) throw new AppError('EMPTY_CONTENT', '请先输入要生成二维码的内容')
  if (content.length > UI_TEXT_LIMIT) {
    throw new AppError('CONTENT_TOO_LONG', `内容超过 ${UI_TEXT_LIMIT} 字符上限，请缩短后重试`)
  }
  busyGenerate = true
  try {
    const config = configStore.get()
    const qr = validateQrSettings(request.qr === undefined ? config.qr : request.qr)
    const square = prepareSquare(request)
    if (square) qr.engine = 'local'
    const format = validateExportFormat(request.format, qr.engine)
    sendProgress(
      request.operationId,
      'generate',
      qr.engine === 'local' ? '正在本地生成二维码…' : '正在通过草料生成二维码…'
    )
    const bytes = qr.engine === 'local'
      ? Buffer.from(await runImageJob('encode', { content, qr, format, verify: Boolean(square) }))
      : await new CaoliaoQrEngine(config.api, validateOnlinePng).encode(content, qr, format)
    let recordId: string
    let warning: string | undefined
    try {
      const historyContent = square && (square.target === null || square.target === 'self')
        ? '微信小程序码 · 本地方形码' : content
      recordId = (await historyStore.add('generate', historyContent)).id
      notifyHistory()
    } catch {
      recordId = randomUUID()
      warning = '已生成，可下载。历史记录写入失败，请检查数据目录权限'
    }
    if (square) lastSquare = { id: recordId, bytes, format, square }
    else {
      lastGenerated = { id: recordId, bytes, format }
      lastGeneratedSavedPath = null
    }
    sendProgress(request.operationId, 'generate', '生成完成')
    return {
      format,
      info: `${qr.engine === 'local' ? '本地生成' : '草料在线生成'} · 内容长度 ${content.length} 字符 · 图片大小 ${(bytes.byteLength / 1024).toFixed(1)} KB`,
      previewUrl: mediaStore.addBuffer(bytes, QR_FORMATS[format].mime, square ? 'square' : 'generated'),
      recordId, warning
    }
  } finally {
    busyGenerate = false
  }
}

async function saveQr(request: SaveQrRequest): Promise<SaveQrResult | null> {
  if (!request || typeof request.operationId !== 'string' || !request.operationId.trim() ||
      typeof request.resultId !== 'string' || (request.kind !== 'generated' && request.kind !== 'converted' && request.kind !== 'square')) {
    throw new AppError('INVALID_REQUEST', '保存请求无效')
  }
  if (busySave) throw new AppError('BUSY', '已有保存任务正在进行')
  const converted = request.kind === 'converted' ? lastConverted : null
  const artifact = request.kind === 'generated' ? lastGenerated : request.kind === 'square' ? lastSquare : converted
  if (!artifact || artifact.id !== request.resultId) {
    throw new AppError('NO_QR', '当前结果已失效，请重新处理后保存')
  }
  busySave = true
  try {
    const config = configStore.get()
    const format = QR_FORMATS[artifact.format]
    const defaultDirectory = await defaultDownloadDirectory(config, converted?.sourcePath ?? lastGeneratedSavedPath)
    const suffix = artifact.format === 'transparent-png' ? '_transparent' : '_vector'
    const name = converted ? parse(converted.sourcePath).name + suffix : request.kind === 'square' ? 'MiniProgram-Link' : 'QRCode'
    const result = await dialog.showSaveDialog(rendererWindow(), {
      title: converted ? '保存转换结果' : '保存二维码',
      defaultPath: join(defaultDirectory, name + '.' + format.extension),
      filters: [{ name: format.label, extensions: [format.extension] }]
    })
    if (result.canceled || !result.filePath) return null
    sendProgress(request.operationId, 'save', '正在保存二维码…')
    const savedPath = await saveQrFile(result.filePath, artifact.bytes, artifact.format, converted?.sourcePath, Boolean(extname(result.filePath)))
    if (request.kind !== 'converted') {
      if (lastGenerated?.id === artifact.id) lastGeneratedSavedPath = savedPath
      try {
        await historyStore.updateSavedPath(artifact.id, savedPath)
        notifyHistory()
      } catch {
        return { savedPath, warning: '文件已保存，历史路径更新失败' }
      }
    }
    return { savedPath }
  } finally {
    busySave = false
  }
}

async function importTextWithLimits(): Promise<TextImportResult | null> {
  const result = await dialog.showOpenDialog(rendererWindow(), {
    title: '选择文本文件',
    properties: ['openFile'],
    filters: [
      {
        name: '文本文件',
        extensions: [
          'txt',
          'md',
          'markdown',
          'log',
          'csv',
          'tsv',
          'json',
          'xml',
          'html',
          'htm',
          'ini',
          'yml',
          'yaml',
          'docx',
          'docm',
          'doc',
          'odt',
          'rtf'
        ]
      },
      { name: '所有文件', extensions: ['*'] }
    ]
  })
  if (result.canceled || !result.filePaths[0]) return null
  return importTextFile(result.filePaths[0])
}

async function updateSettings(patch: SettingsPatch): Promise<AppSettingsView> {
  if (!patch || typeof patch !== 'object') throw new AppError('INVALID_SETTINGS', '设置内容无效')
  await configStore.update((config) => {
    if (patch.api) {
      if (typeof patch.api.apiKey === 'string') config.api.apiKey = patch.api.apiKey.trim()
      if (typeof patch.api.baseUrl === 'string' && patch.api.baseUrl.trim()) {
        config.api.baseUrl = patch.api.baseUrl.trim()
      }
      if (patch.api.timeoutSeconds !== undefined) {
        config.api.timeoutSeconds = Number(patch.api.timeoutSeconds)
      }
    }
    if (patch.qr) {
      if (patch.qr.engine !== undefined) config.qr.engine = patch.qr.engine
      if (patch.qr.size !== undefined) config.qr.size = Number(patch.qr.size)
      if (patch.qr.errorCorrection !== undefined) {
        config.qr.errorCorrection = patch.qr.errorCorrection
      }
      if (patch.qr.border !== undefined) config.qr.border = Number(patch.qr.border)
    }
    if (patch.historyLimit !== undefined) {
      config.historyLimit = Number(patch.historyLimit)
    }
    if (patch.appearance) {
      if (patch.appearance.style !== undefined) config.appearance.style = patch.appearance.style
      if (patch.appearance.tone !== undefined) config.appearance.tone = patch.appearance.tone
      if (patch.appearance.backgroundImage !== undefined) background = undefined
      if (patch.appearance.palette !== undefined) {
        config.appearance.palette = patch.appearance.palette
      }
      if (patch.appearance.backgroundImage !== undefined) {
        config.appearance.backgroundImage = patch.appearance.backgroundImage
      }
      if (patch.appearance.material) {
        Object.assign(config.appearance.material, patch.appearance.material)
      }
    }
    if (patch.output) {
      if (patch.output.mode !== undefined) config.output.mode = patch.output.mode
      if (patch.output.directory !== undefined) config.output.directory = patch.output.directory
    }
  })
  const updated = configStore.get()
  if (patch.historyLimit !== undefined) {
    await historyStore.setLimit(updated.historyLimit)
    notifyHistory()
  }
  const view = settingsView()
  send(IPC.settingsChanged, view)
  return view
}

// Electron strips custom fields when crossing invoke's rejection boundary.
async function operation<T>(promise: Promise<T>) {
  try {
    return await promise
  } catch (error) {
    return { operationError: error instanceof AppError
      ? error.toPayload()
      : { code: 'OPERATION_FAILED', message: messageFromError(error) } }
  }
}

let closeRequested = false
let allowClose = false
let restartRequested = false
let pendingMigration: (() => Promise<string>) | undefined
let closeTimer: NodeJS.Timeout | undefined

function registerIpc(): void {
  ipcMain.handle(IPC.bootstrap, async (): Promise<BootstrapData> => ({
    appVersion: app.getVersion(),
    authorEmail: APP_AUTHOR_EMAIL,
    announcementEditable: !app.isPackaged,
    settings: settingsView(),
    history: historyStore.get(),
    announcementMarkdown: await announcementStore.read(),
    warnings: [...configStore.warnings, ...historyStore.warnings]
  }))

  ipcMain.handle(IPC.chooseImage, async (): Promise<MediaSelection | null> => {
    const result = await dialog.showOpenDialog(rendererWindow(), {
      title: '选择二维码图片',
      properties: ['openFile'],
      filters: [
        { name: '图片文件', extensions: IMAGE_EXTENSIONS.map((item) => item.slice(1)) },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return prepareImage(result.filePaths[0])
  })

  ipcMain.handle(IPC.prepareDroppedImage, (_event, filePath: unknown) =>
    prepareImage(String(filePath ?? ''))
  )
  ipcMain.handle(IPC.rebuild, (_event, request: RebuildRequest) => operation(rebuild(request)))
  ipcMain.handle(IPC.decode, (_event, request: DecodeRequest) => operation(decode(request)))
  ipcMain.handle(IPC.generate, (_event, request: GenerateRequest) => operation(generate(request)))
  ipcMain.handle(IPC.miniLink, (_event, request: MiniLinkRequest) => {
    if (closeRequested) throw new AppError('BUSY', '窗口正在关闭，请稍后重试')
    return operation(miniLinkStore.run(request, lastSquare))
  })
  ipcMain.handle(IPC.chooseConversionImage, async (): Promise<ConversionSource | null> => {
    const result = await dialog.showOpenDialog(rendererWindow(), {
      title: '选择要转换的 PNG',
      properties: ['openFile'],
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    return result.canceled || !result.filePaths[0] ? null : prepareConversionImage(result.filePaths[0])
  })
  ipcMain.handle(IPC.prepareConversionImage, (_event, path: unknown) => prepareConversionImage(path))
  ipcMain.handle(IPC.convertImage, (_event, request: ConversionRequest) => operation(convertImage(request)))
  ipcMain.handle(IPC.saveQr, (_event, request: SaveQrRequest) => operation(saveQr(request)))
  ipcMain.handle(IPC.chooseTextFile, () => importTextWithLimits())
  ipcMain.handle(IPC.getHistory, () => historyStore.get())
  ipcMain.handle(IPC.clearHistory, async (): Promise<HistoryRecord[]> => {
    await historyStore.clear()
    const records = historyStore.get()
    notifyHistory()
    return records
  })

  ipcMain.handle(IPC.checkApi, async (): Promise<ApiStatus> => {
    if (busyApiCheck) return apiStatus
    busyApiCheck = true
    try {
      const engine = new CaoliaoQrEngine(configStore.get().api, validateOnlinePng)
      apiStatus = await engine.health()
      return apiStatus
    } finally {
      busyApiCheck = false
    }
  })

  ipcMain.handle(IPC.checkForUpdates, (): Promise<UpdateInfo> => {
    const testApiUrl =
      !app.isPackaged && process.env.QRTOOL_UPDATE_API_URL
        ? process.env.QRTOOL_UPDATE_API_URL.trim()
        : ''
    return checkForLatestRelease({
      currentVersion: app.getVersion(),
      apiUrl: testApiUrl || undefined
    })
  })

  ipcMain.handle(IPC.updateSettings, (_event, patch: SettingsPatch) => updateSettings(patch))

  ipcMain.handle(IPC.chooseBackgroundImage, async (): Promise<AppSettingsView | null> => {
    const result = await dialog.showOpenDialog(rendererWindow(), {
      title: '选择背景图片',
      properties: ['openFile'],
      filters: [
        { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths[0]) return null
    const selected = await prepareImage(result.filePaths[0], false)
    return updateSettings({ appearance: { backgroundImage: selected.path } })
  })

  ipcMain.handle(IPC.clearBackgroundImage, () =>
    updateSettings({ appearance: { backgroundImage: '' } })
  )

  ipcMain.handle(IPC.chooseOutputDirectory, async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog(rendererWindow(), {
      title: '选择二维码导出目录',
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IPC.chooseDataDirectory, async (): Promise<DataRootChange | null> => {
    const result = await dialog.showOpenDialog(rendererWindow(), {
      title: '选择数据文件目录',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const directory = result.filePaths[0]
    pendingMigration = () => configStore.setDataRoot(directory)
    return { changed: false, message: '将配置、历史和小程序码关联迁至 ' + directory + '。目标中已有的不同文件会先备份。确定迁移并重启吗？' }
  })

  ipcMain.handle(IPC.resetDataDirectory, async (): Promise<DataRootChange> => {
    pendingMigration = () => configStore.resetDataRoot()
    return { changed: false, message: '确认重启后迁回程序目录' }
  })

  ipcMain.handle(IPC.openOutputDirectory, async (_event, kind: unknown) => {
    if (kind === 'rebuilt' && lastRebuiltPath) {
      shell.showItemInFolder(lastRebuiltPath)
      return
    }
    if (kind === 'generated' && lastGeneratedSavedPath) {
      shell.showItemInFolder(lastGeneratedSavedPath)
      return
    }
    const custom = customOutputDirectory(configStore.get())
    if (custom) await shell.openPath(custom)
  })

  ipcMain.handle(IPC.openDataDirectory, () => shell.openPath(configStore.dataRoot))
  ipcMain.handle(IPC.openAnnouncementFile, () =>
    shell.openPath(join(resourcesDirectory(), '开发公告.md'))
  )
  ipcMain.handle(IPC.openExternal, (_event, url: unknown) =>
    shell.openExternal(validateExternalUrl(url))
  )
  ipcMain.handle(IPC.openPath, async (_event, target: unknown) => {
    const opened = typeof target === 'string' && Boolean(target) && await exists(target) &&
      await shell.openPath(target).then((error) => !error, () => false)
    if (!opened) send(IPC.toast, '无法打开，请检查文件是否已移动或是否有访问权限')
    return opened
  })
  ipcMain.handle(IPC.showInFolder, (_event, target: unknown) => {
    shell.showItemInFolder(String(target ?? ''))
  })
  ipcMain.handle(IPC.copyText, (_event, text: unknown) => {
    clipboard.writeText(String(text ?? ''))
  })
  ipcMain.handle(IPC.restart, () => {
    restartRequested = true
    rendererWindow().close()
  })
  ipcMain.handle(IPC.finishClose, async (_event, ready: boolean) => {
    if (!closeRequested) return
    clearTimeout(closeTimer)
    if (!ready || busySave || busyGenerate || busyRebuild) {
      closeRequested = restartRequested = false
      if (ready) send(IPC.toast, '正在处理文件，请完成后再关闭窗口')
      return
    }
    await Promise.all([historyStore.flush(), miniLinkStore.flush()])
    if (restartRequested && pendingMigration) {
      // Commit the switch only after confirmation, with all local writes drained.
      const migrate = pendingMigration
      pendingMigration = undefined
      const window = rendererWindow()
      window.setEnabled(false)
      let message: string
      try {
        message = await migrate()
      } finally {
        window.setEnabled(true)
      }
      dialog.showMessageBoxSync(window, { type: 'info', title: '数据迁移完成', message, buttons: ['立即重启'] })
    }
    allowClose = true
    if (restartRequested) app.relaunch()
    mainWindow?.close()
  })
  ipcMain.handle(IPC.minimizeWindow, () => rendererWindow().minimize())
  ipcMain.handle(IPC.toggleMaximizeWindow, (): WindowState => {
    const window = rendererWindow()
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return windowState()
  })
  ipcMain.handle(IPC.closeWindow, () => rendererWindow().close())
  ipcMain.handle(IPC.getWindowState, windowState)
}

function createWindow(): void {
  const iconPath = join(resourcesDirectory(), 'EzQR-Tools.ico')
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: 1120,
    height: 780,
    minWidth: 980,
    minHeight: 700,
    show: false,
    frame: false,
    resizable: true,
    maximizable: true,
    backgroundColor: '#050b12',
    icon: iconPath,
    webPreferences: {
      preload: join(moduleDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: Boolean(developmentUrl)
    }
  })

  mainWindow.setMenuBarVisibility(false)
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })
  mainWindow.on('maximize', () => send(IPC.windowStateChanged, windowState()))
  mainWindow.on('unmaximize', () => send(IPC.windowStateChanged, windowState()))
  mainWindow.on('enter-full-screen', () => send(IPC.windowStateChanged, windowState()))
  mainWindow.on('leave-full-screen', () => send(IPC.windowStateChanged, windowState()))
  mainWindow.on('close', (event) => {
    if (allowClose || !mainWindow || mainWindow.webContents.isCrashed() || mainWindow.webContents.isLoadingMainFrame()) return
    event.preventDefault()
    if (closeRequested) return
    closeRequested = true
    send(IPC.prepareClose, null)
    // A crashed startup or a renderer without an active workspace cannot acknowledge.
    closeTimer = setTimeout(() => {
      if (closeRequested && !allowClose && mainWindow) {
        closeRequested = restartRequested = false
        void dialog.showMessageBox(mainWindow, {
          type: 'warning', message: '窗口未响应，尚未确认设置已保存。', buttons: ['继续等待', '强制关闭'], cancelId: 0
        }).then(({ response }) => {
          if (response === 1) mainWindow?.destroy()
        })
      }
    }, 10000)
    closeTimer.unref()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())

  if (developmentUrl) {
    void mainWindow.loadURL(developmentUrl)
  } else {
    void mainWindow.loadFile(join(moduleDirectory, '../renderer/index.html'))
  }
}

async function initialize(): Promise<void> {
  const programDir = app.isPackaged ? dirname(process.execPath) : app.getAppPath()
  configStore = await ConfigStore.create({
    programDir,
    userDataDir: app.getPath('userData'),
    dataRootOverride: process.env.QRTOOL_DATA_ROOT
  })
  historyStore = new HistoryStore(configStore.configDir, configStore.get().historyLimit)
  miniLinkStore = new MiniLinkStore(configStore.configDir)
  await historyStore.load()
  announcementStore = new AnnouncementStore(join(resourcesDirectory(), '开发公告.md'))

  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url)
    const token = url.pathname.replace(/^\/+/, '')
    return (await mediaStore.resolve(token)) ?? new Response('Not found', { status: 404 })
  })

  registerIpc()
  createWindow()
}

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  app.whenReady().then(async () => {
    app.setAppUserModelId(APP_USER_MODEL_ID)
    try {
      await initialize()
    } catch (error) {
      dialog.showErrorBox('EzQR-Tools 启动失败', messageFromError(error))
      app.quit()
    }
  })
  app.on('will-quit', stopImageWorker)
  app.on('window-all-closed', () => app.quit())
}

