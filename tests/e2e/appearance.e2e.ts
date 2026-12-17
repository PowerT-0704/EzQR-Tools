import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type CDPSession, type Page } from '@playwright/test'

const projectRoot = path.resolve(import.meta.dirname, '..', '..')
const sizes = [[980, 700], [1081, 700], [1120, 780], [1440, 900], [1720, 1000]] as const
type Style = 'liquid' | 'glass'
type Tone = 'light' | 'dark'

async function resize(session: CDPSession, page: Page, scale: number, width: number, height: number): Promise<string> {
  // Test the CSS viewport independently of the host monitor's work area. Native
  // BrowserWindow min/max resize is exercised separately by app.e2e.ts.
  await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
  await page.waitForFunction(({ w, h, ratio }) => innerWidth === w && innerHeight === h &&
    Math.abs(devicePixelRatio - ratio) < 0.01, { w: width, h: height, ratio: scale })
  return page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    return innerWidth + '×' + innerHeight
  })
}

async function expectTheme(page: Page, style: Style, tone: Tone): Promise<void> {
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-style', style)
  await expect(root).toHaveAttribute('data-tone', tone)
  const solid = await page.evaluate(() =>
    matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)').matches)
  await expect(page.locator('canvas.plasma-ground')).toHaveCount(style === 'liquid' && !solid ? 1 : 0)
  await expect(page.locator('.glass-scene')).toHaveCount(style === 'glass' ? 1 : 0)
  if (style === 'glass') await expect(page.locator('canvas.modal-plasma')).toHaveCount(0)
}

// Inspect the untouched viewport before Playwright can scroll controls into view.
async function expectHitTargets(page: Page, selectors: string[]): Promise<void> {
  const problems = await page.evaluate((targets) => {
    const errors: string[] = []
    if (document.documentElement.scrollWidth > innerWidth) errors.push('页面水平溢出')
    for (const selector of targets) {
      const elements = document.querySelectorAll<HTMLElement>(selector)
      if (!elements.length) errors.push('找不到 ' + selector)
      for (const el of Array.from(elements)) {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
        const name = el.getAttribute('aria-label') || el.innerText || selector
        if (width < 1 || height < 1 || left < -0.5 || top < -0.5 || right > innerWidth + 0.5 ||
          bottom > innerHeight + 0.5 || el.matches(':disabled')) {
          errors.push(name + ' 未完整显示或不可用 ' + JSON.stringify({ left, top, width, height }))
          continue
        }
        for (const [x, y] of [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.18], [0.5, 0.82]] as const) {
          const hit = document.elementFromPoint(left + width * x, top + height * y)
          if (!el.contains(hit)) {
            errors.push(name + ' 被遮挡 ' + x + ',' + y + ' → ' + (hit?.className || hit?.tagName || '空'))
            break
          }
        }
      }
    }
    return errors
  }, selectors)
  expect(problems).toEqual([])
}

async function measureFrames(page: Page, percent: number, style: Style): Promise<void> {
  const result = await page.evaluate(async () => {
    const times: number[] = []
    const tabs = document.querySelectorAll<HTMLButtonElement>('.workspace-nav-track [role="tab"]')
    // Include the actual React layout, navigation indicator and dock changes.
    for (let i = 0; i < 94; i++) {
      if (i >= 4 && (i - 4) % 15 === 0) {
        const step = [0, 2, 3, 0, 2, 1][(i - 4) / 15]!
        tabs[step]!.click()
      }
      times.push(await new Promise<number>((resolve) => requestAnimationFrame(resolve)))
    }
    const ms = times.slice(4).map((time, index) => time - times[index + 3]!).sort((a, b) => a - b)
    return {
      viewport: innerWidth + '×' + innerHeight, dpr: devicePixelRatio, count: ms.length,
      meanMs: Number((ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2)),
      p95Ms: Number(ms[Math.ceil(ms.length * 0.95) - 1]!.toFixed(2))
    }
  })
  console.log('[appearance:frames]', JSON.stringify({ percent, style, ...result }))
  expect(result.count).toBe(90)
  expect(result.meanMs).toBeGreaterThan(0)
  expect(result.meanMs).toBeLessThan(25)
  expect(result.p95Ms).toBeLessThan(34)
  await expect(page.getByRole('tab', { name: '文本生成' })).toHaveAttribute('aria-selected', 'true')
}

async function checkDialogs(page: Page, style: Style): Promise<void> {
  const history = page.getByRole('dialog', { name: '历史记录' })
  await page.locator('.history-toggle').click()
  await expect(history).toBeVisible()
  await expect(history.locator('.history-dialog-item')).toHaveCount(1)
  await expectHitTargets(page, ['.modal-close-button', '.history-dialog-footer button'])
  if (style === 'glass') await expect(page.locator('canvas.modal-plasma')).toHaveCount(0)
  await history.locator('.modal-close-button').click()
  await expect(history).toBeHidden()

  await page.locator('.settings-toggle').click()
  const dialog = page.getByRole('dialog', { name: '软件设置' })
  await expect(dialog).toBeVisible()
  await expectHitTargets(page, ['.modal-close-button', '.settings-footer button', '.style-option'])
  await expect(dialog.getByRole('button', { name: style === 'glass' ? '玻璃拟态' : '经典液态玻璃' }))
    .toHaveAttribute('aria-pressed', 'true')
  if (style === 'glass') {
    const modes = dialog.getByRole('group', { name: '明暗配色' })
    await modes.getByRole('button', { name: '浅色' }).click()
    await expectTheme(page, 'glass', 'light')
    await modes.getByRole('button', { name: '跟随系统' }).click()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectTheme(page, 'glass', colorScheme)
    }
    await modes.getByRole('button', { name: '深色' }).click()
    await expectTheme(page, 'glass', 'dark')
  }
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog).toBeHidden()
}

async function checkMotion(page: Page, style: Style): Promise<void> {
  const layout = page.locator('.workspace-layout')
  await expect(layout).toHaveCSS('animation-name', 'enter-' + style)
  const generate = page.locator('.toolbar-actions .primary-button')
  await generate.hover()
  if (style === 'glass') {
    await expect.poll(() => generate.evaluate((el) => getComputedStyle(el, '::after').animationName)).toBe('glint')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(layout).toHaveCSS('animation-name', 'none')
  const reduced = await generate.evaluate((el) => ({
    animation: getComputedStyle(el, '::after').animationName,
    durations: getComputedStyle(el).transitionDuration.split(',').map((part) => Number.parseFloat(part))
  }))
  expect(reduced.animation).toBe('none')
  expect(Math.max(...reduced.durations)).toBeLessThanOrEqual(0.001)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

test('two appearances at five simulated scales across five window sizes', async () => {
  test.setTimeout(210_000)
  const temp = path.resolve(os.tmpdir())
  const root = await mkdtemp(path.join(temp, 'ezqr-appearance-'))
  const dataRoot = path.join(root, 'data')
  const userData = path.join(root, 'electron')
  const errors: string[] = []
  await Promise.all([mkdir(dataRoot), mkdir(userData)])
  const app = await electron.launch({
    args: ['.'],
    cwd: projectRoot,
    env: {
      ...process.env, ELECTRON_RENDERER_URL: '', QRTOOL_DATA_ROOT: dataRoot, QRTOOL_USER_DATA_DIR: userData,
      QRTOOL_UPDATE_API_URL: 'http://127.0.0.1:1'
    }
  })
  try {
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.waitForSelector('.app-shell')
    const session = await page.context().newCDPSession(page)
    expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData)
    expect(await page.evaluate(async () => (await window.qrTool.bootstrap()).settings.dataRoot)).toBe(dataRoot)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference', forcedColors: 'none' })
    await expectTheme(page, 'liquid', 'light')

    for (const percent of [100, 125, 150, 175, 200]) {
      const scale = percent / 100
      await page.evaluate(() => window.qrTool.clearHistory())
      await resize(session, page, scale, 1120, 780)
      const input = page.locator('textarea.content-input')
      const preview = page.getByAltText('生成的二维码')
      const text = '  易码预览 ' + percent + '%\nhttps://example.test/qr?layout=1  '
      await page.getByRole('tab', { name: '文本生成' }).click()
      await input.fill(text)
      const previous = await preview.count() ? await preview.getAttribute('src') : null
      await page.getByRole('button', { name: '生成二维码', exact: true }).click()
      if (previous) await expect(preview).not.toHaveAttribute('src', previous)
      await expect(preview).toBeVisible()
      await expect.poll(() => preview.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      const previewUrl = await preview.getAttribute('src')
      if (!previewUrl) throw new Error('缺少生成预览地址')

      for (const style of ['liquid', 'glass'] as const) {
        const tone = style === 'glass' ? 'dark' : 'light'
        await page.evaluate(async (appearance) => {
          await window.qrTool.updateSettings({ appearance })
        }, { style, tone } as const)
        await expectTheme(page, style, tone)
        const viewports: string[] = []
        for (const [width, height] of sizes) {
          await test.step(style + ' ' + width + '×' + height, async () => {
            const current = await resize(session, page, scale, width, height)
            viewports.push(current)
            await expect(input).toHaveValue(text)
            await expect(preview).toHaveAttribute('src', previewUrl)
            await expectHitTargets(page, [
              '.settings-toggle', '.history-toggle', '.workspace-nav-track [role="tab"]',
              '.text-task .export-format select', '.toolbar-actions button', '.preview-actions .primary-button'
            ])
            await page.getByRole('button', { name: '下载二维码', exact: true }).click({ trial: true })
            if (width === 980 && percent === 100) await checkDialogs(page, style)
            if (width === 1120) {
              if (percent === 100) await checkMotion(page, style)
              await measureFrames(page, percent, style)
            }
          })
        }
        console.log('[appearance:windows]', JSON.stringify({ percent, style, viewports }))
      }
    }
    await resize(session, page, 1, 1120, 780)
    const input = page.locator('textarea.content-input')
    const text = await input.inputValue()
    const preview = page.getByAltText('生成的二维码')
    const previewUrl = await preview.getAttribute('src')
    if (!previewUrl) throw new Error('缺少生成预览地址')
    await page.locator('.settings-toggle').click()
    const settings = page.getByRole('dialog', { name: '软件设置' })
    for (const style of ['liquid', 'glass', 'liquid', 'glass'] as const) {
      await settings.getByRole('button', { name: style === 'glass' ? '玻璃拟态' : '经典液态玻璃' }).click()
      await expectTheme(page, style, style === 'glass' ? 'dark' : 'light')
    }
    await page.keyboard.press('Escape')
    await expect(settings).toBeHidden()
    await expect(input).toHaveValue(text)
    await expect(preview).toHaveAttribute('src', previewUrl)
    const target = path.join(root, 'preview.png')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog
    }, target)
    await page.getByRole('button', { name: '下载二维码', exact: true }).click()
    await expect(page.locator('.preview-details code')).toHaveText(target)
    expect((await stat(target)).size).toBeGreaterThan(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
    if (path.dirname(root) !== temp || !path.basename(root).startsWith('ezqr-appearance-')) {
      throw new Error('无效的临时预览路径')
    }
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  }
})
