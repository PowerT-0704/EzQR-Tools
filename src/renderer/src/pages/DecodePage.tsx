import { Plasma } from '../components/GlassControls'
import type { DecodeResult } from '../../../shared/types'
import type { MiniTarget, UiStatus } from '../types'

interface DecodePageProps {
  busy: boolean
  status: UiStatus
  result: DecodeResult | null
  onSquare: (target: MiniTarget) => void
  onRound: (index: number) => void
  onChoose: () => void
  onRetry?: () => void
  onCopy: (text: string) => void
}

function MiniContents({ target, onCopy }: {
  target: MiniTarget
  onCopy: (text: string) => void
}): React.JSX.Element {
  const data = target.payload
  if (data?.status !== 'verified') {
    return <p>{target.verified ? '已识别图案，未能校验原文。可重绘圆形码，或提供同页链接生成方形码。'
      : '图案校验未通过，请换用清晰、完整的原图。'}</p>
  }
  return (
    <>
      <div className="decode-output mini-data">
        <div className="decode-result-heading">
          <strong>{data.type === 'url' ? '链接原文' : '文本原文'} · 已校验</strong>
          <button type="button" className="text-button" onClick={() => onCopy(data.text)}>复制原文</button>
        </div>
        <pre className="mini-payload">{data.text}</pre>
        <div className="mini-details">
          掩码 {data.mask} · 总码字 {data.total} · 校验码字 {data.parity} · 已纠错 {data.corrected}
        </div>
      </div>
      <p>{data.type === 'url' ? '方形码将保留原链接，请用微信核对跳转页面。'
        : '原文仅为文本。要跳转到同一页面，请在生成方形码时导入同页方码或提供链接。'}</p>
    </>
  )
}

export function DecodePage({ busy, status, result, onChoose, onRetry, onCopy, onRound, onSquare }: DecodePageProps): React.JSX.Element {
  return (
    <div className="task-page image-task decode-task" aria-busy={busy}>
      <Plasma className="task-card import-card" fuse={false} lean={false}>
        <header className="task-card-heading">
          <div>
            <span className="section-kicker">本地解析</span>
            <h1>解析二维码图片</h1>
            <p>在本机读取普通二维码和微信小程序码。解析不上传图片，不写入历史。</p>
          </div>
          <span className={`status-pill ${status.kind}`}>{status.message}</span>
        </header>
        <div className={`image-drop-zone ${busy ? 'busy' : ''}`}>
          <div className="drop-icon" aria-hidden="true"><span /><span /><span /><span /><i /></div>
          <div className="drop-wording">
            <strong>{busy ? '正在本地解析…' : '把图片拖到这里'}</strong>
            <span>PNG、JPG、JPEG、BMP、GIF、WebP · 动画读取首帧</span>
          </div>
          <button type="button" className="primary-button" disabled={busy} onClick={onChoose}>
            {busy ? '正在解析…' : '选择二维码图片'}
          </button>
          {onRetry && !busy && <button type="button" className="secondary-button" onClick={onRetry}>重试此图片</button>}
        </div>
      </Plasma>
      <Plasma className="task-card decode-card" fuse={false} lean={false}>
        <header className="task-card-heading compact">
          <div>
            <span className="section-kicker">解析结果</span>
            <h2>{result ? `共识别 ${result.targets.length} 个二维码` : '二维码内容'}</h2>
          </div>
        </header>
        {busy ? (
          <div className="empty-task-state decode-loading" role="status">
            <span className="decode-loading-orbit" aria-hidden="true" />
            <strong>{status.message}</strong>
            <p>内容始终在本机处理，请稍候。</p>
          </div>
        ) : result ? (
          <div className="decode-results">
            {result.targets.map((target, index) => target.kind === 'mini' ? (
              <article className="decode-result-item mini-summary" key={index} aria-label={`小程序码 ${index + 1}`}>
                <strong>微信小程序码{result.targets.length > 1 ? ` ${index + 1}` : ''} · {result.width} × {result.height} px</strong>
                <MiniContents target={target} onCopy={onCopy} />
                <div className="shape-options" role="group" aria-label="小程序码输出">
                  <button type="button" disabled={!target.verified} onClick={() => onRound(index)}>重构圆形码</button>
                  <button type="button" onClick={() => onSquare(target)}>生成方形码</button>
                </div>
              </article>
            ) : (
              <article className="decode-result-item" key={index} aria-label={`二维码 ${index + 1}`}>
                <div className="decode-result-heading">
                  <strong>二维码 {index + 1}{target.text.length === 0 ? ' · 空内容' : ''}</strong>
                  <button type="button" className="text-button" aria-label={`复制二维码 ${index + 1} 内容`} onClick={() => onCopy(target.text)}>复制内容</button>
                </div>
                <pre className="decode-output">{target.text}</pre>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-task-state">
            <span className="empty-task-orbit" aria-hidden="true" />
            <strong>{status.kind === 'error' ? '本次解析未完成' : '尚未解析图片'}</strong>
            <p>选择或拖入图片，识别到的全部内容将显示在这里，可逐条复制。</p>
          </div>
        )}
      </Plasma>
    </div>
  )
}
