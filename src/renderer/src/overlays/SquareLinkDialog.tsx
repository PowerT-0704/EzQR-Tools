import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppSettingsView, GenerateResult, MiniLinkResult, QrExportFormat } from '../../../shared/types'
import { ModalShell } from '../components/ModalShell'
import { QrFormatSelect } from '../components/QrFormatSelect'
import { createOperationId, errorMessage, normalizeQrImage } from '../lib/image'
import type { MiniTarget } from '../types'

interface SquareContent {
  source: 'original' | 'confirmed' | 'import' | 'manual'
  text: string
}

export function SquareLinkDialog({ target, settings, flushSettings, onClose }: {
  target: MiniTarget
  settings: AppSettingsView
  flushSettings: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const payload = target.payload?.status === 'verified' ? target.payload : null
  const [qr] = useState(settings.qr)
  const [draft, setDraft] = useState<SquareContent>({ source: 'manual', text: '' })
  const [format, setFormat] = useState<QrExportFormat>('png')
  const [preview, setPreview] = useState<GenerateResult | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [mapping, setMapping] = useState<MiniLinkResult | null>(null)
  const [attested, setAttested] = useState(false)
  const [busy, setBusy] = useState(Boolean(payload))
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const task = useRef<AbortController | null>(null)
  const textOnly = payload?.type === 'opaque' && draft.source === 'original'
  const confirmed = mapping && !textOnly && mapping.content === draft.text ? mapping : null
  const hasLink = !textOnly && Boolean(confirmed || preview || (draft.source === 'original' && payload?.type === 'url'))
  const source = textOnly ? '仅文本 · 未取得跳转链接' : confirmed ? '已确认链接'
    : !draft.text.trim() ? '等待同页链接' : draft.source === 'import' ? '导入链接 · 待实扫'
      : draft.source === 'original' ? '原始链接 · 待实扫' : '手动链接 · 待实扫'

  function resetPreview(): void {
    setPreview(null)
    setLoaded(false)
    setAttested(false)
    setMessage('')
    setError(false)
  }

  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setMessage('')
    setError(false)
    try {
      await action(controller.signal)
    } catch (reason) {
      if (controller.signal.aborted) return
      setError(true)
      setMessage(errorMessage(reason))
    } finally {
      if (task.current === controller) {
        task.current = null
        setBusy(false)
      }
    }
  }, [])

  const generate = useCallback(async (signal: AbortSignal, next: SquareContent, output: QrExportFormat) => {
    resetPreview()
    if (next.source !== 'import') setDraft(next)
    await flushSettings()
    if (signal.aborted) return
    const result = await window.qrTool.generate({
      operationId: createOperationId('link'), squareLink: true, content: next.text,
      miniPayload: payload?.text, squareRaw: payload?.type === 'opaque' && next.source === 'original',
      format: output, qr: { ...qr, engine: 'local' }
    })
    if (signal.aborted) return
    setDraft(next)
    setPreview(result)
    setMessage(result.warning ?? '')
  }, [flushSettings, payload, qr])

  useEffect(() => {
    // Delay IPC until the mounted dialog survives StrictMode's effect cleanup.
    const start = window.setTimeout(() => {
      if (!payload) return
      void run(async (signal) => {
        let saved: MiniLinkResult | null = null
        let lookupError = ''
        try {
          saved = await window.qrTool.miniLink({ action: 'lookup', payload: payload.text })
        } catch (reason) {
          lookupError = errorMessage(reason)
        }
        if (signal.aborted) return
        setMapping(saved)
        await generate(signal, saved ? { source: 'confirmed', text: saved.content }
          : { source: 'original', text: payload.text }, 'png')
        if (lookupError && !signal.aborted) {
          setError(true)
          setMessage('未能读取关联，已改用原文。' + lookupError)
        }
      })
    }, 0)
    return () => {
      window.clearTimeout(start)
      task.current?.abort()
      task.current = null
    }
  }, [generate, payload, run])

  async function importLink(signal: AbortSignal): Promise<void> {
    const file = await window.qrTool.chooseImage()
    if (!file || signal.aborted) return
    resetPreview()
    const normalizedPng = await normalizeQrImage(file.previewUrl)
    if (signal.aborted) return
    const scan = await window.qrTool.decode({ operationId: createOperationId('decode'), path: file.path, normalizedPng, forSquare: true })
    if (signal.aborted) return
    const codes = scan.targets.filter((entry) => entry.kind === 'qr')
    if (codes.length > 1) throw new Error('图片中有多个方码，请裁剪到只保留同页方码后再导入。')
    const content = codes[0]?.text
    if (!content) throw new Error('未读取到标准方码，请选择含有效 HTTP(S) 链接的方码。')
    // Only adopt the exact decoded URL after the main process validates it and checks the generated QR.
    await generate(signal, { source: 'import', text: content }, format)
  }

  async function remember(signal: AbortSignal): Promise<void> {
    if (!payload || textOnly || !attested || !preview || !loaded || confirmed) return
    const saved = await window.qrTool.miniLink({ action: 'confirm', payload: payload.text, recordId: preview.recordId })
    if (signal.aborted) return
    if (!saved || saved.content !== draft.text) throw new Error('未确认当前链接，请重新生成并实扫核对。')
    setMapping(saved)
    setAttested(false)
    setMessage('已在本机记住此链接。下次读取相同原文时将优先使用。')
  }

  async function forget(signal: AbortSignal): Promise<void> {
    if (!payload || !mapping) return
    await window.qrTool.miniLink({ action: 'forget', payload: payload.text })
    if (signal.aborted) return
    setMapping(null)
    setAttested(false)
    if (confirmed && confirmed.content !== payload.text) {
      await generate(signal, { source: 'original', text: payload.text }, format)
    } else if (confirmed) {
      setDraft({ source: 'original', text: payload.text })
    }
    if (!signal.aborted) setMessage('已忘记此关联。已导出的文件和历史记录仍保留。')
  }

  async function submit(signal: AbortSignal): Promise<void> {
    if (!preview) {
      const text = draft.source === 'manual' ? draft.text.trim() : draft.text
      await generate(signal, { ...draft, text }, format)
      return
    }
    await flushSettings()
    if (signal.aborted) return
    const saved = await window.qrTool.saveQr({
      operationId: createOperationId('save-link'), kind: 'square', resultId: preview.recordId
    })
    if (saved && !signal.aborted) setMessage([saved.warning, '已保存到 ' + saved.savedPath].filter(Boolean).join(' · '))
  }

  return (
    <ModalShell wide appearance={settings.appearance} title="生成方形码" eyebrow="微信小程序 · 本地生成" onClose={onClose}>
      <div className="modal-scroll square-link" aria-busy={busy}>
        <div className="square-form">
          <div className="square-original">
            <div className="square-row">
              <strong>{payload ? '原始数据已解码' : '原始数据未能解码'}</strong>
              {payload && draft.source !== 'original' && (!confirmed || confirmed.content !== payload.text) && (
                <button type="button" className="text-button" disabled={busy}
                  onClick={() => void run((signal) => generate(signal, { source: 'original', text: payload.text }, format))}>
                  使用原文
                </button>
              )}
            </div>
            {payload ? <pre className="mini-payload">{payload.text}</pre> : <p>可使用有效链接生成方码，无法关联此圆形码。</p>}
          </div>
          <div>
            <div className="square-row">
              <label htmlFor="square-url">小程序跳转链接</label>
              <span className="link-availability" data-ready={hasLink}>
                {hasLink ? '跳转地址已获取' : draft.text && !textOnly ? '地址待校验' : '未取得地址'}
              </span>
              <button type="button" className="secondary-button square-import" disabled={busy}
                onClick={() => void run(importLink)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10M9 8h6M9 16h6" />
                </svg>
                导入已有方码
              </button>
            </div>
            <input id="square-url" type="url" placeholder="粘贴微信 URL Link 或已配置跳转的网页链接"
              value={textOnly ? '' : draft.text} disabled={busy} spellCheck={false} autoComplete="off"
              onChange={(event) => { setDraft({ source: 'manual', text: event.target.value }); resetPreview() }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !preview && draft.text.trim()) void run(submit)
              }} />
            <p>仅在本机读取 HTTP(S) 链接，不上传图片。另行导入或填写的链接会保存在生成历史中。</p>
          </div>
          {textOnly && !mapping && (
            <div className="square-guide">
              <strong>如何打开同一页面？</strong>
              <p>向小程序运营方获取该页面的方码或链接。导入后用微信分别扫码，核对无误再记住关联。</p>
            </div>
          )}
          {mapping && (
            <div className="square-row square-memory">
              {confirmed ? <strong>同页扫码已验证 · {new Date(mapping.verifiedAt).toLocaleDateString('zh-CN')}</strong> : (
                <button type="button" className="text-button" disabled={busy}
                  onClick={() => void run((signal) => generate(signal, { source: 'confirmed', text: mapping.content }, format))}>
                  使用已确认链接
                </button>
              )}
              <button type="button" className="text-button danger" disabled={busy} onClick={() => void run(forget)}>忘记此关联</button>
            </div>
          )}
          {payload && !textOnly && !confirmed && preview && (
            <div className="square-row square-check">
              <label>
                <input type="checkbox" checked={attested} disabled={busy || !loaded}
                  onChange={(event) => setAttested(event.target.checked)} />
                我已用微信实扫两种码，确认小程序、页面和业务参数一致
              </label>
              <button className="secondary-button" type="button" disabled={busy || !attested || !loaded}
                onClick={() => void run(remember)}>确认并记住</button>
            </div>
          )}
        </div>
        <div className="square-result">
          <strong className="square-source" data-state={textOnly ? 'text' : confirmed ? 'confirmed' : 'link'}>{source}</strong>
          <div className={`square-proof ${preview && format !== 'png' ? 'alpha-preview' : ''}`}>
            {preview ? (
              <img key={preview.recordId} src={preview.previewUrl} alt="方形码预览"
                onLoad={() => setLoaded(true)} onError={() => {
                  resetPreview()
                  setError(true)
                  setMessage('预览加载失败，请重新生成。')
                }} />
            ) : <span>{busy ? '正在本机处理…' : '生成后在此预览'}</span>}
          </div>
          <p>{textOnly ? '仅供测试。扫码只显示原文，无法打开小程序。'
            : confirmed ? '已使用本机记录的链接。链接可能过期，请再次扫码核对。'
              : '普通网址可能只打开网页。请用微信实扫，核对页面和业务参数。'}</p>
        </div>
      </div>
      <footer className="modal-footer square-footer">
        <QrFormatSelect engine="local" format={format} disabled={busy}
          onChange={(next) => { setFormat(next); resetPreview() }} />
        <p role="status" className={error ? 'link-error' : ''} title={message}>
          {message || (preview ? '已回读核对方码内容。生成记录保存在本机。' : '在本机生成标准二维码，生成记录会写入历史。')}
        </p>
        <button className="secondary-button" type="button" onClick={onClose}>返回圆形码</button>
        <button className="primary-button" type="button" disabled={busy || !draft.text.trim() || Boolean(preview && !loaded)}
          onClick={() => void run(submit)}>
          {busy ? '正在处理…' : preview ? '保存方形码' : '生成方形码'}
        </button>
      </footer>
    </ModalShell>
  )
}
