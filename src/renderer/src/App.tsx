import { useCallback, useEffect, useRef, useState } from 'react'
import { usePlasmaRuntime } from '@cruxgarden/plasma-ui'
import type {
  ApiStatus,
  AppSettingsView,
  BootstrapData,
  DecodeResult,
  GenerateResult,
  HistoryRecord,
  MediaSelection,
  OperationProgress,
  QrExportFormat,
  RebuildResult,
  RebuildTarget,
  SettingsPatch,
  UpdateInfo,
  WindowState,
  WorkspaceId
} from '../../shared/types'
import { Footer } from './components/Footer'
import { HistoryDialog } from './components/HistoryDialog'
import { PlasmaShell } from './components/PlasmaShell'
import { PreviewDock } from './components/PreviewDock'
import { TitleBar } from './components/TitleBar'
import { WorkspaceNav } from './components/WorkspaceNav'
import { useAppearanceTheme } from './lib/useAppearanceTheme'
import { createOperationId, errorMessage, normalizeQrImage } from './lib/image'
import { useImageConversion } from './lib/use-image-conversion'
import { SquareLinkDialog } from './overlays/SquareLinkDialog'
import { AnnouncementDialog } from './overlays/AnnouncementDialog'
import { AlertDialog, type AlertState } from './overlays/AlertDialog'
import { SettingsDialog } from './overlays/SettingsDialog'
import { GeneratePage } from './pages/GeneratePage'
import { RebuildPage } from './pages/RebuildPage'
import { DecodePage } from './pages/DecodePage'
import { ConversionPage, ConversionPreview } from './pages/ConversionPage'
import type { MiniTarget, UiStatus } from './types'

type DialogName = { square: MiniTarget } | 'settings' | 'announcement' | 'history' | null

function mergePatch(base: SettingsPatch, incoming: SettingsPatch): SettingsPatch {
  return {
    ...base,
    ...incoming,
    api: base.api || incoming.api ? { ...base.api, ...incoming.api } : undefined,
    qr: base.qr || incoming.qr ? { ...base.qr, ...incoming.qr } : undefined,
    appearance:
      base.appearance || incoming.appearance
        ? {
            ...base.appearance,
            ...incoming.appearance,
            material:
              base.appearance?.material || incoming.appearance?.material
                ? { ...base.appearance?.material, ...incoming.appearance?.material }
                : undefined
          }
        : undefined,
    output:
      base.output || incoming.output ? { ...base.output, ...incoming.output } : undefined
  }
}

function applyPatchLocally(current: AppSettingsView, patch: SettingsPatch): AppSettingsView {
  return {
    ...current,
    api: {
      ...current.api,
      ...(patch.api?.baseUrl !== undefined ? { baseUrl: patch.api.baseUrl } : {}),
      ...(patch.api?.timeoutSeconds !== undefined
        ? { timeoutSeconds: patch.api.timeoutSeconds }
        : {}),
      ...(patch.api?.apiKey !== undefined ? { hasApiKey: Boolean(patch.api.apiKey) } : {})
    },
    qr: { ...current.qr, ...patch.qr },
    historyLimit: patch.historyLimit ?? current.historyLimit,
    appearance: {
      ...current.appearance,
      style: patch.appearance?.style ?? current.appearance.style,
      tone: patch.appearance?.tone ?? current.appearance.tone,
      ...(patch.appearance?.palette !== undefined
        ? { palette: patch.appearance.palette }
        : {}),
      ...(patch.appearance?.backgroundImage !== undefined
        ? { backgroundImage: patch.appearance.backgroundImage }
        : {}),
      material: {
        ...current.appearance.material,
        ...patch.appearance?.material
      }
    },
    output: { ...current.output, ...patch.output }
  }
}

function RendererFallbackNotice(): React.JSX.Element | null {
  const { supported } = usePlasmaRuntime()
  if (supported) return null
  return (
    <div className="webgl-warning" role="status">
      当前显卡未启用 WebGL2，已切换到轻量磨砂模式，功能仍可正常使用。
    </div>
  )
}

function Workspace({ boot }: { boot: BootstrapData }): React.JSX.Element {
  const [workspace, setWorkspace] = useState<WorkspaceId>('rebuild')
  const [settings, setSettings] = useState(boot.settings)
  useAppearanceTheme(settings.appearance)
  const [history, setHistory] = useState(boot.history)
  const [apiStatus, setApiStatus] = useState<ApiStatus>({
    ok: null,
    message: '在线接口：未检测',
    checkedAt: null
  })
  const [apiBusy, setApiBusy] = useState(false)
  const [windowState, setWindowState] = useState<WindowState>({ maximized: false })
  const [dialog, setDialog] = useState<DialogName>(null)
  const [alert, setAlert] = useState<AlertState | null>(null)
  const [toast, setToast] = useState('')
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const toastTimer = useRef<number | null>(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)

  const [rebuildBusy, setRebuildBusy] = useState(false)
  const rebuildInFlight = useRef(false)
  const choosing = useRef(false)
  const [overwrite, setOverwrite] = useState(false)
  const [rebuildSelection, setRebuildSelection] = useState<MediaSelection | null>(null)
  const [rebuildStatus, setRebuildStatus] = useState<UiStatus>({
    kind: 'idle',
    message: '等待选择图片…'
  })
  const [rebuildResult, setRebuildResult] = useState<RebuildResult | null>(null)
  const [rebuildFormat, setRebuildFormat] = useState<QrExportFormat>('png')

  const [decodeBusy, setDecodeBusy] = useState(false)
  const decodeInFlight = useRef(false)
  const decodeOperation = useRef('')
  const [decodeSelection, setDecodeSelection] = useState<MediaSelection | null>(null)
  const [decodeResult, setDecodeResult] = useState<DecodeResult | null>(null)
  const [decodeStatus, setDecodeStatus] = useState<UiStatus>({ kind: 'idle', message: '等待选择图片…' })
  const conversion = useImageConversion()
  const selectConversionImage = conversion.select

  const [content, setContent] = useState('')
  const [generateBusy, setGenerateBusy] = useState(false)
  const [generateSaveBusy, setGenerateSaveBusy] = useState(false)
  const generateInFlight = useRef(false)
  const [generateFormat, setGenerateFormat] = useState<QrExportFormat>('png')
  const [generateStatus, setGenerateStatus] = useState<UiStatus>({
    kind: 'idle',
    message: '等待输入内容…'
  })
  const [generateResult, setGenerateResult] = useState<GenerateResult | null>(null)
  const [generatedInput, setGeneratedInput] = useState('')
  const [generationFailed, setGenerationFailed] = useState(false)
  const [fileMessage, setFileMessage] = useState('')
  const [fileWarning, setFileWarning] = useState(false)
  const [lastSavedPath, setLastSavedPath] = useState('')

  const retryTarget = useRef<RebuildTarget | undefined>(undefined)
  const rebuildOperation = useRef('')
  const generateOperation = useRef('')
  const pendingPatch = useRef<SettingsPatch>({})
  const queuedPatches = useRef<SettingsPatch[]>([])
  const settingsWriteQueue = useRef<Promise<void>>(Promise.resolve())
  const settingsTimer = useRef<number | null>(null)

  const receiveSettings = useCallback((next: AppSettingsView): void => {
    const queued = queuedPatches.current.reduce(mergePatch, {})
    setSettings(applyPatchLocally(next, mergePatch(queued, pendingPatch.current)))
  }, [])

  const showToast = useCallback((message: string): void => {
    setToast(message)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }, [])

  const openAlert = useCallback((next: AlertState): void => {
    setDialog(null)
    setAlert(next)
  }, [])

  const checkApi = useCallback(async (): Promise<void> => {
    setApiBusy(true)
    setApiStatus((current) => ({ ...current, ok: null, message: '在线接口：检测中…' }))
    try {
      setApiStatus(await window.qrTool.checkApi())
    } catch (error) {
      setApiStatus({
        ok: false,
        message: `接口状态：${errorMessage(error)}`,
        checkedAt: new Date().toISOString()
      })
    } finally {
      setApiBusy(false)
    }
  }, [])

  const checkUpdates = useCallback(async (): Promise<void> => {
    setUpdateBusy(true)
    try {
      setUpdateInfo(await window.qrTool.checkForUpdates())
    } catch (error) {
      setUpdateInfo({
        status: 'error',
        currentVersion: boot.appVersion,
        message: `检查更新失败：${errorMessage(error)}`,
        checkedAt: new Date().toISOString()
      })
    } finally {
      setUpdateBusy(false)
    }
  }, [boot.appVersion])

  useEffect(() => {
    const timer = window.setTimeout(() => void checkUpdates(), 900)
    return () => window.clearTimeout(timer)
  }, [checkUpdates])

  useEffect(() => {
    void window.qrTool.getWindowState().then(setWindowState)
    const unsubscribers = [
      window.qrTool.onHistoryChanged(setHistory),
      window.qrTool.onSettingsChanged(receiveSettings),
      window.qrTool.onWindowStateChanged(setWindowState),
      window.qrTool.onToast(showToast)
    ]
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }, [receiveSettings, showToast])

  useEffect(() => {
    if (boot.warnings[0]) showToast(boot.warnings[0])
  }, [boot.warnings, showToast])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (alert || (dialog && !(dialog === 'history' && event.key.toLowerCase() === 'h'))) return
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key === '1') {
        event.preventDefault()
        setWorkspace('rebuild')
      } else if (event.key === '2') {
        event.preventDefault()
        setWorkspace('generate')
      } else if (event.key === '3') {
        event.preventDefault()
        setWorkspace('decode')
      } else if (event.key === '4') {
        event.preventDefault()
        setWorkspace('convert')
      } else if (event.key.toLowerCase() === 'h') {
        if (!alert && (!dialog || dialog === 'history')) {
          event.preventDefault()
          setDialog(dialog === 'history' ? null : 'history')
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [alert, dialog])

  const flushSettings = useCallback((): Promise<void> => {
    if (settingsTimer.current !== null) {
      window.clearTimeout(settingsTimer.current)
      settingsTimer.current = null
    }
    // Serialize the entire drain. A close during a failed write must either
    // persist the restored patch or reject before acknowledging the close.
    const flush = settingsWriteQueue.current.then(async () => {
      while (Object.keys(pendingPatch.current).length) {
        const patch = pendingPatch.current
        pendingPatch.current = {}
        queuedPatches.current.push(patch)
        try {
          const next = await window.qrTool.updateSettings(patch)
          queuedPatches.current.shift()
          receiveSettings(next)
        } catch (error) {
          queuedPatches.current.shift()
          pendingPatch.current = mergePatch(patch, pendingPatch.current)
          throw error
        }
      }
    })
    settingsWriteQueue.current = flush.catch(() => undefined)
    return flush
  }, [receiveSettings])

  useEffect(() => window.qrTool.onPrepareClose(() => {
    if (rebuildInFlight.current || generateInFlight.current) {
      void window.qrTool.finishClose(false)
      showToast('正在处理文件，请完成后再关闭窗口')
      return
    }
    void flushSettings().then(() => window.qrTool.finishClose(true)).catch((error: unknown) => {
      void window.qrTool.finishClose(false)
      openAlert({
        title: '未能保存设置或迁移数据',
        message: errorMessage(error) + '。请检查目录权限后重试。'
      })
    })
  }), [flushSettings, openAlert, showToast])

  const scheduleSettingsPatch = useCallback(
    (patch: SettingsPatch): void => {
      setSettings((current) => applyPatchLocally(current, patch))
      pendingPatch.current = mergePatch(pendingPatch.current, patch)
      if (settingsTimer.current !== null) window.clearTimeout(settingsTimer.current)
      settingsTimer.current = window.setTimeout(() => {
        void flushSettings().catch((error: unknown) => {
          showToast(`保存设置失败：${errorMessage(error)}`)
        })
      }, 200)
    },
    [flushSettings, showToast]
  )

  const updateSettingsNow = useCallback(
    async (patch: SettingsPatch): Promise<void> => {
      setSettings((current) => applyPatchLocally(current, patch))
      pendingPatch.current = mergePatch(pendingPatch.current, patch)
      try {
        await flushSettings()
      } catch (error) {
        showToast(`保存设置失败：${errorMessage(error)}`)
        throw error
      }
    },
    [flushSettings, showToast]
  )

  const beginDecode = useCallback(async (selection: MediaSelection): Promise<void> => {
    if (decodeInFlight.current) return
    decodeInFlight.current = true
    const operationId = createOperationId('decode')
    decodeOperation.current = operationId
    setDecodeBusy(true)
    setDecodeSelection(selection)
    setDecodeResult(null)
    setDecodeStatus({ kind: 'busy', message: '正在读取并转换图片…' })
    try {
      // Refresh the media URL on retry, including when the same file was repaired.
      const source = await window.qrTool.prepareDroppedImage(selection.path)
      setDecodeSelection(source)
      const normalizedPng = await normalizeQrImage(source.previewUrl)
      const result = await window.qrTool.decode({ operationId, path: source.path, normalizedPng })
      setDecodeSelection({ ...source, previewUrl: result.sourcePreviewUrl })
      setDecodeResult(result)
      const mixed = result.targets.some((entry) => entry.kind === 'mini')
      setDecodeStatus({ kind: 'success', message: mixed
        ? '已识别微信小程序码 · 本地处理'
        : `解析完成，识别到 ${result.contents.length} 个二维码` })
    } catch (error) {
      setDecodeStatus({ kind: 'error', message: errorMessage(error) })
    } finally {
      decodeInFlight.current = false
      decodeOperation.current = ''
      setDecodeBusy(false)
    }
  }, [])

  const chooseDecodeImage = useCallback(async (): Promise<void> => {
    if (decodeInFlight.current || choosing.current) return
    choosing.current = true
    try {
      const selection = await window.qrTool.chooseImage()
      if (selection) await beginDecode(selection)
    } catch (error) {
      setDecodeResult(null)
      setDecodeSelection(null)
      setDecodeStatus({ kind: 'error', message: errorMessage(error) })
    } finally {
      choosing.current = false
    }
  }, [beginDecode])

  const beginRebuild = useCallback(
    async (selection: MediaSelection, target?: RebuildTarget): Promise<void> => {
      if (rebuildInFlight.current) return
      rebuildInFlight.current = true
      const qr = { ...settings.qr }
      retryTarget.current = target
      if (target?.localOnly) qr.engine = 'local'
      const format = qr.engine === 'local' ? rebuildFormat : 'png'
      setWorkspace('rebuild')
      setRebuildSelection(selection)
      const operationId = createOperationId('rebuild')
      rebuildOperation.current = operationId
      setRebuildBusy(true)
      setRebuildResult(null)
      setRebuildStatus({ kind: 'busy', message: '正在读取并转换图片…' })
      try {
        await flushSettings()
        const source = await window.qrTool.prepareDroppedImage(selection.path)
        setRebuildSelection(source)
        const normalizedPng = await normalizeQrImage(source.previewUrl)
        const result = await window.qrTool.rebuild({
          operationId,
          path: selection.path,
          qr,
          format,
          target, overwrite, normalizedPng
        })
        setRebuildResult(result)
        const mini = result.targets[result.targetIndex]?.kind === 'mini'
        const extra = result.targets.length > 1
          ? `（共检测到 ${result.targets.length} 个二维码，已取第 ${result.targetIndex + 1} 个）` : ''
        setRebuildStatus({ kind: 'success', message: mini ? '小程序码重构完成 · 本地' : '重构完成' + extra })
        showToast(result.warning ?? (mini ? '几何重构完成，请用微信核对扫码结果' : '二维码重构成功'))
      } catch (error) {
        setRebuildStatus({ kind: 'error', message: errorMessage(error) })
      } finally {
        setOverwrite(false)
        rebuildInFlight.current = false
        setRebuildBusy(false)
        rebuildOperation.current = ''
      }
    },
    [settings.qr, rebuildFormat, overwrite, flushSettings, showToast]
  )

  const chooseImage = useCallback(async (): Promise<void> => {
    if (rebuildInFlight.current || choosing.current) return
    choosing.current = true
    try {
      const selection = await window.qrTool.chooseImage()
      if (selection) await beginRebuild(selection)
    } catch (error) {
      setRebuildSelection(null)
      setRebuildResult(null)
      setRebuildStatus({ kind: 'error', message: errorMessage(error) })
    } finally {
      choosing.current = false
    }
  }, [beginRebuild])

  const beginGenerate = useCallback(async (): Promise<void> => {
    if (generateInFlight.current) return
    if (!content.trim()) {
      setGenerateStatus({ kind: 'error', message: '请先输入要生成二维码的内容' })
      return
    }
    const operationId = createOperationId('generate')
    generateInFlight.current = true
    generateOperation.current = operationId
    setGenerateBusy(true)
    setGenerateStatus({ kind: 'busy', message: '正在生成二维码…' })
    try {
      await flushSettings()
      const result = await window.qrTool.generate({
        operationId,
        content,
        format: settings.qr.engine === 'local' ? generateFormat : 'png',
        qr: { ...settings.qr }
      })
      setGenerateResult(result)
      setGeneratedInput(content)
      setGenerationFailed(false)
      setLastSavedPath('')
      setGenerateStatus({ kind: 'success', message: result.warning ?? '生成成功，可下载保存' })
    } catch (error) {
      setGenerationFailed(true)
      setGenerateStatus({ kind: 'error', message: errorMessage(error) })
    } finally {
      setGenerateBusy(false)
      generateInFlight.current = false
      generateOperation.current = ''
    }
  }, [content, generateFormat, settings.qr, flushSettings])

  const saveGenerated = useCallback(async (): Promise<void> => {
    if (!generateResult || generateInFlight.current) return
    generateInFlight.current = true
    setGenerateSaveBusy(true)
    try {
      await flushSettings()
      const result = await window.qrTool.saveQr({
        operationId: createOperationId('save'),
        kind: 'generated',
        resultId: generateResult.recordId
      })
      if (!result) return
      setLastSavedPath(result.savedPath)
      setGenerateStatus({ kind: 'success', message: `已保存：${result.savedPath}` })
      showToast(result.warning ?? '二维码已保存')
    } catch (error) {
      setGenerateStatus({ kind: 'error', message: errorMessage(error) })
    } finally {
      generateInFlight.current = false
      setGenerateSaveBusy(false)
    }
  }, [generateResult, showToast, flushSettings])

  const importText = useCallback(async (): Promise<void> => {
    try {
      const result = await window.qrTool.chooseTextFile()
      if (!result) return
      if (result.ok) {
        setContent(result.text)
        setFileMessage(result.message || `已读取 ${result.name}（${result.chars} 字符）`)
        setFileWarning(Boolean(result.message))
        return
      }
      setFileMessage(result.message)
      setFileWarning(true)
      if (result.tooLong) {
        openAlert({ title: '内容过长', message: result.message })
      }
    } catch (error) {
      const message = errorMessage(error)
      setFileMessage(message)
      setFileWarning(true)
    }
  }, [openAlert])

  const handleProgress = useCallback((event: OperationProgress): void => {
    if (event.kind === 'decode') {
      if (decodeOperation.current && event.operationId === decodeOperation.current) {
        setDecodeStatus({ kind: 'busy', message: event.message })
      }
      return
    }
    if (event.kind === 'rebuild' && event.operationId === rebuildOperation.current) {
      setRebuildStatus({ kind: 'busy', message: event.message })
    } else if (event.kind === 'generate' && event.operationId === generateOperation.current) {
      setGenerateStatus({ kind: 'busy', message: event.message })
    }
  }, [])

  useEffect(() => window.qrTool.onProgress(handleProgress), [handleProgress])

  const copyText = useCallback(
    async (text: string): Promise<void> => {
      try {
        await window.qrTool.copyText(text)
        showToast(text.length > 40 ? '内容已复制' : `已复制：${text}`)
      } catch (reason) {
        showToast('复制失败，' + errorMessage(reason))
      }
    },
    [showToast]
  )

  const onDrop = useCallback(
    async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      if (dialog || alert || choosing.current) return
      const file = event.dataTransfer.files[0]
      if (!file) return
      if (workspace === 'convert') {
        await selectConversionImage(window.qrTool.pathForFile(file))
        return
      }
      const decodeOnly = workspace === 'decode'
      if (decodeOnly ? decodeInFlight.current : rebuildInFlight.current) return
      choosing.current = true
      try {
        const filePath = window.qrTool.pathForFile(file)
        if (!filePath) throw new Error('无法获取拖入文件的本地路径')
        const selection = await window.qrTool.prepareDroppedImage(filePath)
        if (decodeOnly) await beginDecode(selection)
        else await beginRebuild(selection)
      } catch (error) {
        if (decodeOnly) {
          setDecodeResult(null)
          setDecodeSelection(null)
          setDecodeStatus({ kind: 'error', message: errorMessage(error) })
        } else {
          setWorkspace('rebuild')
          setRebuildResult(null)
          setRebuildSelection(null)
          setRebuildStatus({ kind: 'error', message: errorMessage(error) })
        }
      } finally {
        choosing.current = false
      }
    },
    [beginRebuild, beginDecode, selectConversionImage, workspace, alert, dialog]
  )

  const reuseHistory = useCallback(
    (record: HistoryRecord): void => {
      setContent(record.content)
      setFileMessage('')
      setWorkspace('generate')
      setDialog(null)
      showToast('历史内容已回填')
    },
    [showToast]
  )

  const requestClearHistory = useCallback((): void => {
    openAlert({
      title: '清空历史记录',
      message: '将删除全部生成与重构记录，此操作无法撤销。',
      confirmLabel: '清空',
      onConfirm: async () => {
        setHistory(await window.qrTool.clearHistory())
        showToast('历史记录已清空')
      }
    })
  }, [openAlert, showToast])

  const chooseDataDirectory = useCallback(async (): Promise<void> => {
    try {
      await flushSettings()
      const result = await window.qrTool.chooseDataDirectory()
      if (!result) return
      openAlert({
        title: '切换数据目录',
        message: result.message,
        confirmLabel: '迁移并重启',
        onConfirm: () => window.qrTool.restart()
      })
    } catch (error) {
      showToast(errorMessage(error))
    }
  }, [openAlert, showToast, flushSettings])

  const resetDataDirectory = useCallback((): void => {
    openAlert({
      title: '恢复默认数据目录',
      message: '配置与历史记录将迁回程序目录。已有的不同文件会先备份。确定迁移并重启吗？',
      confirmLabel: '恢复并重启',
      onConfirm: async () => {
        try {
          await flushSettings()
          await window.qrTool.resetDataDirectory()
          await window.qrTool.restart()
        } catch (error) {
          showToast(errorMessage(error))
        }
      }
    })
  }, [openAlert, showToast, flushSettings])

  const activeEngine = workspace === 'rebuild' && rebuildResult?.targets.some((item) => item.kind === 'mini')
    ? 'local' : settings.qr.engine

  return (
    <PlasmaShell
      appearance={settings.appearance}
      backgroundImageUrl={settings.backgroundImageUrl}
    >
      <div
        className="app-shell"
        onDragEnter={(event) => {
          event.preventDefault()
          if (dialog || alert) return
          dragDepth.current += 1
          setDragging(true)
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) setDragging(false)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          event.dataTransfer.dropEffect = dialog || alert ? 'none' : 'copy'
        }}
        onDrop={(event) => void onDrop(event)}
      >
        <TitleBar
          localTask={workspace === 'decode' || workspace === 'convert' ? workspace : null}
          maximized={windowState.maximized}
          apiOk={apiStatus.ok}
          apiBusy={apiBusy}
          qrEngine={activeEngine}
          historyOpen={dialog === 'history'}
          historyCount={history.length}
          updateAvailable={updateInfo?.status === 'available'}
          onHistory={() =>
            setDialog((current) => (current === 'history' ? null : 'history'))
          }
          onAnnouncement={() => {
            setDialog('announcement')
          }}
          onSettings={() => {
            setDialog('settings')
          }}
          onWindowState={setWindowState}
        />

        <main className="workspace-layout">
          <WorkspaceNav
            value={workspace}
            onChange={(value) => {
              setWorkspace(value)
            }}
          />

          <section className="task-area" aria-live="polite" id="workspace-panel"
            role="tabpanel" aria-labelledby={`workspace-tab-${workspace}`}>
            {workspace === 'rebuild' ? (
              <RebuildPage
                qrEngine={settings.qr.engine}
                onSquare={(square) => setDialog({ square })}
                overwrite={overwrite}
                onOverwrite={setOverwrite}
                onRebuild={(index) => {
                  const expected = rebuildResult?.targets[index]
                  if (rebuildSelection && rebuildResult && expected) void beginRebuild(rebuildSelection, {
                    index, expected, fingerprint: rebuildResult.fingerprint, localOnly: rebuildResult.engine === 'local'
                  })
                }}
                format={rebuildFormat}
                onFormatChange={setRebuildFormat}
                busy={rebuildBusy}
                status={rebuildStatus}
                result={rebuildResult}
                onRetry={rebuildSelection && rebuildStatus.kind === 'error'
                  ? () => void beginRebuild(rebuildSelection, retryTarget.current) : undefined}
                onChoose={() => void chooseImage()}
                onOpenImage={(path) => void window.qrTool.openPath(path)}
                onCopy={(text) => void copyText(text)}
              />
            ) : workspace === 'decode' ? (
              <DecodePage
                onSquare={(square) => setDialog({ square })}
                onRound={(index) => {
                  const expected = decodeResult?.targets[index]
                  if (decodeSelection && decodeResult && expected) void beginRebuild(decodeSelection, {
                    index, expected, fingerprint: decodeResult.fingerprint, localOnly: true
                  })
                }}
                busy={decodeBusy}
                status={decodeStatus}
                result={decodeResult}
                onChoose={() => void chooseDecodeImage()}
                onRetry={decodeSelection && decodeStatus.kind === 'error'
                  ? () => void beginDecode(decodeSelection) : undefined}
                onCopy={(text) => void copyText(text)}
              />
            ) : workspace === 'convert' ? (
              <ConversionPage {...conversion} />
            ) : (
              <GeneratePage
                qrEngine={settings.qr.engine}
                format={generateFormat}
                onFormatChange={setGenerateFormat}
                content={content}
                busy={generateBusy || generateSaveBusy}
                status={generateResult && generatedInput !== content && !generateBusy && generateStatus.kind === 'success'
                  ? { kind: 'idle', message: '输入已变更，请重新生成' } : generateStatus}
                fileMessage={fileMessage}
                fileWarning={fileWarning}
                onContentChange={(next) => {
                  setContent(next)
                  setFileMessage('')
                }}
                onGenerate={() => void beginGenerate()}
                onImportText={() => void importText()}
                onCopy={(text) => void copyText(text)}
              />
            )}
          </section>

          <div className="preview-area">
            {workspace === 'convert' ? <ConversionPreview {...conversion} /> : <PreviewDock
              decodeSelection={decodeSelection}
              workspace={workspace}
              rebuildResult={rebuildResult}
              generateResult={generateResult}
              stale={generationFailed || generatedInput !== content}
              lastSavedPath={lastSavedPath}
              saveDisabled={generateBusy || generateSaveBusy}
              onOpenImage={(path) => void window.qrTool.openPath(path)}
              onOpenFolder={(kind) => void window.qrTool.openOutputDirectory(kind)}
              onSave={() => {
                if (generationFailed || generatedInput !== content) {
                  openAlert({
                    title: '保存上次生成的二维码？',
                    message: '当前预览对应上次成功生成的内容。要保存当前输入，请先取消并重新生成。',
                    confirmLabel: '保存上次结果',
                    onConfirm: saveGenerated
                  })
                } else void saveGenerated()
              }}
            />}
          </div>
        </main>

        <Footer
          localTask={workspace === 'decode' || workspace === 'convert' ? workspace : null}
          appVersion={boot.appVersion}
          authorEmail={boot.authorEmail}
          apiStatus={apiStatus}
          apiBusy={apiBusy}
          qrEngine={activeEngine}
          onRecheck={() => void checkApi()}
          onCopyEmail={() => void copyText(boot.authorEmail)}
        />

        {dragging && !dialog && !alert && (
          <div className="drop-overlay" aria-hidden="true">
            <div>
              <strong>{workspace === 'convert' ? '释放以导入 PNG' : '释放以解析二维码'}</strong>
              <span>{workspace === 'convert' ? '导入后选择转换方式' : workspace === 'decode' ? '仅在本机解析，不生成新图片' : settings.qr.engine === 'caoliao' ? '普通码将上传草料并自动保存，小程序码在本机处理' : '在本机重构并自动保存'}</span>
            </div>
          </div>
        )}
        {settings.appearance.style !== 'glass' && <RendererFallbackNotice />}
        {toast && (
          <div className="toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}

        {dialog && typeof dialog === 'object' && (
          <SquareLinkDialog target={dialog.square} settings={settings} flushSettings={flushSettings} onClose={() => setDialog(null)} />
        )}
        {dialog === 'settings' && (
          <SettingsDialog
            appVersion={boot.appVersion}
            settings={settings}
            updateInfo={updateInfo}
            updateBusy={updateBusy}
            onClose={() => {
              setDialog(null)
              void flushSettings().catch((error: unknown) => showToast(errorMessage(error)))
            }}
            onPatch={scheduleSettingsPatch}
            onChooseBackground={async () => {
              try {
                const next = await window.qrTool.chooseBackgroundImage()
                if (next) receiveSettings(next)
              } catch (error) {
                showToast(errorMessage(error))
              }
            }}
            onClearBackground={async () => {
              try {
                receiveSettings(await window.qrTool.clearBackgroundImage())
              } catch (error) {
                showToast(errorMessage(error))
              }
            }}
            onChooseOutput={async () => {
              try {
                const directory = await window.qrTool.chooseOutputDirectory()
                if (directory) {
                  await updateSettingsNow({ output: { mode: 'custom', directory } })
                }
              } catch {
                // 错误已经由 updateSettingsNow 提示。
              }
            }}
            onChooseDataDirectory={() => void chooseDataDirectory()}
            onResetDataDirectory={resetDataDirectory}
            onSetApiKey={(apiKey) => updateSettingsNow({ api: { apiKey } })}
            onCheckForUpdates={() => void checkUpdates()}
            onToast={showToast}
          />
        )}
        {dialog === 'announcement' && (
          <AnnouncementDialog
            appVersion={boot.appVersion}
            appearance={settings.appearance}
            content={boot.announcementMarkdown}
            editable={boot.announcementEditable}
            onClose={() => setDialog(null)}
            onOpenFile={() => void window.qrTool.openAnnouncementFile()}
          />
        )}
        {dialog === 'history' && (
          <HistoryDialog
            appearance={settings.appearance}
            records={history}
            onClose={() => setDialog(null)}
            onReuse={reuseHistory}
            onOpenPath={(path) => window.qrTool.openPath(path)}
            onClear={requestClearHistory}
          />
        )}
        {alert && (
          <AlertDialog
            appearance={settings.appearance}
            state={alert}
            onClose={() => setAlert(null)}
          />
        )}
      </div>
    </PlasmaShell>
  )
}

function LoadingScreen({ message }: { message: string }): React.JSX.Element {
  return (
    <div className="loading-screen">
      <div className="loading-orb">
        <img src="./logo.png" alt="" />
      </div>
      <strong>易码 EzQR-Tools</strong>
      <span>{message}</span>
    </div>
  )
}

export default function App(): React.JSX.Element {
  const [boot, setBoot] = useState<BootstrapData | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    window.qrTool
      .bootstrap()
      .then((data) => {
        if (active) setBoot(data)
      })
      .catch((reason: unknown) => {
        if (active) setError(errorMessage(reason))
      })
    return () => {
      active = false
    }
  }, [])

  if (error) {
    return (
      <div className="fatal-screen">
        <strong>程序启动失败</strong>
        <p>{error}</p>
      </div>
    )
  }
  if (!boot) return <LoadingScreen message="正在准备工作台…" />

  return <Workspace boot={boot} />
}

