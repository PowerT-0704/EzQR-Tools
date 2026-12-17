import { copyFile, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'

const projectRoot = path.resolve(import.meta.dirname, '..', '..')
const prefix = 'ezqr-persistence-'

async function withTemporaryRoot(run: (root: string) => Promise<void>): Promise<void> {
  const temp = await realpath(os.tmpdir())
  const root = await mkdtemp(path.join(temp, prefix))
  try {
    await Promise.all([mkdir(path.join(root, 'data')), mkdir(path.join(root, 'electron'))])
    await run(root)
  } finally {
    const target = await realpath(root)
    if (target !== root || path.dirname(target) !== temp || !path.basename(target).startsWith(prefix)) {
      throw new Error('拒绝清理测试目录外的路径')
    }
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  }
}

async function withApplication(
  root: string,
  run: (page: Page, app: ElectronApplication) => Promise<void>
): Promise<void> {
  const dataRoot = path.join(root, 'data')
  const userData = path.join(root, 'electron')
  const app = await electron.launch({
    args: ['--disable-gpu', '.'],
    cwd: projectRoot,
    env: {
      ...process.env,
      ELECTRON_RENDERER_URL: '',
      QRTOOL_DATA_ROOT: dataRoot,
      QRTOOL_USER_DATA_DIR: userData,
      QRTOOL_UPDATE_API_URL: 'http://127.0.0.1:1'
    }
  })
  let closed = false
  app.once('close', () => { closed = true })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.app-shell')
    expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData)
    const settings = await page.evaluate(async () => (await window.qrTool.bootstrap()).settings)
    expect(settings.dataRoot).toBe(dataRoot)
    expect(settings.qr.engine).toBe('local')
    expect(settings.output.mode).toBe('source')
    await run(page, app)
  } finally {
    if (!closed) await app.close()
  }
}

test('rebuild preserves the saved image and warns when its history write fails', async () => {
  test.setTimeout(45_000)
  await withTemporaryRoot(async (root) => {
    const source = path.join(root, 'source.png')
    await copyFile(path.join(projectRoot, 'tests', 'fixtures', 'decode', 'base.png'), source)
    await withApplication(root, async (page) => {
      expect(await page.evaluate(() => window.qrTool.getHistory())).toEqual([])
      // Only after startup: a directory at the history destination blocks atomic replacement.
      await mkdir(path.join(root, 'data', 'config', 'history.json'))
      const result = await page.evaluate(async (filePath) => {
        const image = await window.qrTool.prepareDroppedImage(filePath)
        const response = await fetch(image.previewUrl)
        if (!response.ok) throw new Error('无法读取测试图片')
        return window.qrTool.rebuild({
          operationId: 'test-history-failure',
          path: image.path,
          normalizedPng: new Uint8Array(await response.arrayBuffer()),
          format: 'png'
        })
      }, source)
      expect(result.warning).toMatch(/文件已保存.*历史记录写入失败/)
      expect(result.savedPath).toBe(path.join(root, 'source_rebuild.png'))
      expect(result.content).toBe('  易码本地解析 🧪\nhttps://example.com/offline\n  ')
      const png = PNG.sync.read(await readFile(result.savedPath))
      const decoded = jsQR(Uint8ClampedArray.from(png.data), png.width, png.height)
      expect(decoded?.data).toBe(result.content)
      expect(await page.evaluate(() => window.qrTool.getHistory())).toEqual([])
    })
  })
})

test('closing before the settings debounce expires persists the last change on restart', async () => {
  test.setTimeout(60_000)
  await withTemporaryRoot(async (root) => {
    await withApplication(root, async (page, app) => {
      await page.getByRole('button', { name: '软件设置' }).click()
      const settings = page.getByRole('dialog', { name: '软件设置' })
      const palette = settings.getByRole('button', { name: /樱花粉/ })
      await expect(palette).toHaveAttribute('aria-pressed', 'false')
      // Request a normal application close in the same renderer task as the actual UI change.
      // Do not click 完成 or await any settings IPC before requesting shutdown.
      const [, elapsed] = await Promise.all([
        app.waitForEvent('close', { timeout: 15_000 }),
        palette.evaluate((button) => {
          const control = button as HTMLButtonElement
          const start = performance.now()
          control.click()
          void window.qrTool.closeWindow()
          return performance.now() - start
        })
      ])
      expect(elapsed).toBeLessThan(200)
    })
    await withApplication(root, async (page) => {
      const stored = await page.evaluate(async () => (await window.qrTool.bootstrap()).settings.appearance.palette)
      expect(stored).toBe('sakuraPink')
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'sakuraPink')
    })
  })
})
