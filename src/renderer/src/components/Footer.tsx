import { useEffect, useState } from 'react'
import type { ApiStatus, QrSettings } from '../../../shared/types'
import { formatClock } from '../../../shared/format'
import { GlassButton, Plasma } from './GlassControls'

interface FooterProps {
  localTask: 'decode' | 'convert' | null
  appVersion: string
  authorEmail: string
  apiStatus: ApiStatus
  apiBusy: boolean
  qrEngine: QrSettings['engine']
  onRecheck: () => void
  onCopyEmail: () => void
}

export function Footer({
  localTask,
  appVersion,
  authorEmail,
  apiStatus,
  apiBusy,
  qrEngine,
  onRecheck,
  onCopyEmail
}: FooterProps): React.JSX.Element {
  const [clock, setClock] = useState(formatClock())

  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <Plasma
      as="footer"
      className="footerbar"
      fuse={false}
      lean={false}
      radius={17}
      elevation={0.3}
    >
      <div className="footer-api">
        <span className="footer-engine">
          <span className={`status-dot ${localTask || qrEngine === 'local' ? 'ok' : ''}`} />
          {localTask === 'convert' ? '本地转换 · 离线' : localTask === 'decode' ? '本地解析 · 离线' : qrEngine === 'local' ? '本地处理 · 可离线' : '草料在线处理'}
        </span>
        {!localTask && (
          <>
            <span className="footer-online-label">在线接口</span>
            <span
              className={`status-dot ${
                apiStatus.ok === true ? 'ok' : apiStatus.ok === false ? 'error' : apiBusy ? 'busy' : ''
              }`}
            />
            <span className="footer-api-text" title={apiStatus.message}>
              {apiBusy
                ? '检测中…'
                : apiStatus.ok === null
                  ? '未检测'
                  : apiStatus.message.replace(/^(接口状态|在线接口)[：:]\s*/, '')}
            </span>
            <GlassButton
              size="sm"
              disabled={apiBusy}
              onClick={onRecheck}
              className="footer-retry"
            >
              {apiBusy ? '检测中…' : '检测接口'}
            </GlassButton>
          </>
        )}
      </div>
      <div className="footer-meta">
        <button type="button" className="link-button" onClick={onCopyEmail}>
          {authorEmail}
        </button>
        <span className="clock-divider">·</span>
        <span className="footer-clock">当前时间：{clock}</span>
        <span>·</span>
        <span>版本 v{appVersion}</span>
      </div>
    </Plasma>
  )
}

