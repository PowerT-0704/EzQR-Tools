import { Plasma } from '../components/GlassControls'
import type { QrExportFormat, QrSettings, RebuildResult } from '../../../shared/types'
import { QrFormatSelect } from '../components/QrFormatSelect'
import { truncateContent, truncateMiddle } from '../../../shared/format'
import type { MiniTarget, UiStatus } from '../types'

interface RebuildPageProps {
  qrEngine: QrSettings['engine']
  overwrite: boolean
  onOverwrite: (value: boolean) => void
  onRebuild: (index: number) => void
  onSquare: (target: MiniTarget) => void
  format: QrExportFormat
  onFormatChange: (format: QrExportFormat) => void
  busy: boolean
  status: UiStatus
  result: RebuildResult | null
  onChoose: () => void
  onRetry?: () => void
  onOpenImage: (path: string) => void
  onCopy: (text: string) => void
}

export function RebuildPage({
  qrEngine,
  overwrite,
  onOverwrite,
  onRebuild,
  onSquare,
  format,
  onFormatChange,
  busy,
  status,
  result,
  onChoose,
  onRetry,
  onOpenImage,
  onCopy
}: RebuildPageProps): React.JSX.Element {
  const selected = result?.targets[result.targetIndex]
  const mini = selected?.kind === 'mini' ? selected : undefined
  const payload = mini?.payload?.status === 'verified' ? mini.payload : null
  const hasMini = result?.targets.some((target) => target.kind === 'mini')
  return (
    <div className="task-page image-task">
      <Plasma className="task-card import-card" fuse={false} lean={false}>
        <header className="task-card-heading">
          <div>
            <span className="section-kicker">第一步</span>
            <h1>导入二维码图片</h1>
            <p>
              {qrEngine === 'local'
                ? '普通二维码读出原文后重新生成，微信小程序码按图案重绘。'
                : '普通码上传草料解析和生成。识别到的微信小程序码只在本机处理。'}
            </p>
          </div>
          <span className={`status-pill ${status.kind}`}>{status.message}</span>
        </header>

        <div className="output-choice">
          <QrFormatSelect engine={hasMini ? 'local' : qrEngine} format={format} disabled={busy} onChange={onFormatChange} />
          <label title="仅本次重构。遇到同名文件会再次确认，默认自动编号。">
            <input type="checkbox" checked={overwrite} disabled={busy} onChange={(event) => onOverwrite(event.target.checked)} />
            本次覆盖同名
          </label>
        </div>
        <div className={`image-drop-zone ${busy ? 'busy' : ''}`}>
          <div className="drop-icon" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <i />
          </div>
          <div className="drop-wording">
            <strong>把图片拖到这里</strong>
            <span>支持 PNG、JPG、JPEG、BMP、GIF、WebP</span>
          </div>
          <button type="button" className="primary-button" disabled={busy} onClick={onChoose}>
            {busy ? '正在处理…' : '选择二维码图片'}
          </button>
          {onRetry && !busy && (
            <button type="button" className="secondary-button" onClick={onRetry}>重试此图片</button>
          )}
        </div>
      </Plasma>

      <Plasma className="task-card decode-card" fuse={false} lean={false}>
        <header className="task-card-heading compact">
          <div>
            <span className="section-kicker">解析结果</span>
            <h2>{mini ? '微信小程序码' : '识别内容与保存位置'}</h2>
          </div>
          {mini && (
            <div className="shape-options" role="group" aria-label="小程序码输出">
              <button type="button" aria-pressed="true" disabled>圆形码</button>
              <button type="button" aria-pressed="false" disabled={busy} onClick={() => onSquare(mini)}>方形码</button>
            </div>
          )}
          {result && !mini && (
            <button
              type="button"
              className="text-button"
              onClick={() => onCopy(result.content)}
            >
              复制内容
            </button>
          )}
        </header>

        {result ? (
          <div className="decode-content">
            <div className="detail-row">
              <span>原始图片</span>
              <button
                type="button"
                className="path-link"
                title={result.sourcePath}
                onClick={() => onOpenImage(result.sourcePath)}
              >
                {truncateMiddle(result.sourcePath, 84)}
              </button>
            </div>
            <div className="detail-row">
              <span>保存位置</span>
              <button
                type="button"
                className="path-link success"
                title={result.savedPath}
                onClick={() => onOpenImage(result.savedPath)}
              >
                {truncateMiddle(result.savedPath, 84)}
              </button>
            </div>
            {result.targets.length > 1 && (
              <div className="detail-row">
                <span>重构目标</span>
                <select aria-label="重构目标" value={result.targetIndex} className="target-picker"
                  onChange={(event) => onRebuild(Number(event.target.value))}>
                  {result.targets.map((item, index) => (
                    <option key={index} value={index} disabled={item.kind === 'mini' && !item.verified}>
                      {index + 1} · {item.kind === 'mini' ? '微信小程序码' : truncateMiddle(item.text, 31)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {mini ? (
              <div className="decode-output mini-summary">
                <div className="decode-result-heading">
                  <strong>圆形码已重绘 · 原图 {result.width} × {result.height} px</strong>
                  {payload && <button type="button" className="text-button" onClick={() => onCopy(payload.text)}>复制原文</button>}
                </div>
                {payload && <pre className="mini-payload">{payload.text}</pre>}
                <p>{payload?.type === 'url' ? '原链接可生成标准方形码，请用微信核对页面。'
                  : payload ? '已校验文本原文。需要同页跳转？选择「方形码」导入链接。'
                    : '图案已校验，原文未能读取。请用微信扫码核对。'}</p>
              </div>
            ) : <pre className="decode-output">{truncateContent(result.content)}</pre>}
            <div className="task-actions">
              {hasMini && (
                <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => onRebuild(result.targetIndex)}>按当前格式重构</button>
              )}
              <button
                type="button"
                className="secondary-button"
                onClick={() => onOpenImage(result.savedPath)}
              >
                打开重构图片
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={onChoose}
              >
                重新选择
              </button>
            </div>
          </div>
        ) : (
          <div className="empty-task-state">
            <span className="empty-task-orbit" aria-hidden="true" />
            <strong>尚未解析图片</strong>
            <p>选择或拖入一张二维码图片后，识别内容和保存路径会显示在这里。</p>
          </div>
        )}
      </Plasma>
    </div>
  )
}

