import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Locator } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import QRCode from 'qrcode'
import { url, web } from '../fixtures/mini-link'

const projectRoot = path.resolve(import.meta.dirname, '..', '..')
const prefix = 'ezqr-mini-payload-'
const updateUrl = 'http://127.0.0.1:1/latest'
const importedLink = 'https://example.com/imported?q=1%2B2&source=fixture'
const manualLink = 'https://example.com/manual?q=a%2Bb&v=2'

async function selectFile(app: ElectronApplication, file: string): Promise<void> {
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false, filePaths: [selectedPath]
    })) as typeof dialog.showOpenDialog
  }, file)
}

async function expectSquare(preview: Locator, expected: string): Promise<void> {
  await expect(preview).toBeVisible()
  await expect.poll(async () => {
    const bytes = await preview.evaluate(async (node) => {
      const image = node as HTMLImageElement
      await image.decode()
      const response = await fetch(image.currentSrc)
      if (!response.ok) throw new Error('读取方形码预览失败')
      return Array.from(new Uint8Array(await response.arrayBuffer()))
    })
    const png = PNG.sync.read(Buffer.from(bytes))
    // Never print the private payload in an assertion diff.
    return jsQR(Uint8ClampedArray.from(png.data), png.width, png.height)?.data === expected
  }).toBe(true)
}

test.use({ trace: 'off', video: 'off', screenshot: 'off' })

test('CDUT mini payload stays offline and separate from imported and manually confirmed links', async () => {
  const file = process.env.QRTOOL_MINI_CODE_PNG
  test.skip(!file, 'Set QRTOOL_MINI_CODE_PNG to the private CDUT PNG outside the repository')
  test.setTimeout(120_000)
  const temp = await realpath(os.tmpdir())
  const root = await mkdtemp(path.join(temp, prefix))
  const data = path.join(root, 'data')
  const userData = path.join(root, 'electron')
  const source = path.join(root, 'source.png')
  const square = path.join(root, 'square.png')
  const mixed = path.join(root, 'mixed.png')
  try {
    await Promise.all([mkdir(data), mkdir(userData), copyFile(file!, source)])
    const mini = PNG.sync.read(await readFile(source))
    const regular = PNG.sync.read(await QRCode.toBuffer(importedLink, { width: 384, margin: 4 }))
    await writeFile(square, PNG.sync.write(regular))
    // The QR comes first in reading order. Selecting the second target must use its own payload.
    const sheet = new PNG({ width: regular.width + 64 + mini.width, height: mini.height + 128 })
    sheet.data.fill(255)
    PNG.bitblt(regular, sheet, 0, 0, regular.width, regular.height, 0, 0)
    PNG.bitblt(mini, sheet, 0, 0, mini.width, mini.height, regular.width + 64, 128)
    await writeFile(mixed, PNG.sync.write(sheet))

    const app = await electron.launch({
      args: ['--disable-gpu', '.'],
      cwd: projectRoot,
      env: {
        ...process.env,
        ELECTRON_RENDERER_URL: '',
        QRTOOL_DATA_ROOT: data,
        QRTOOL_USER_DATA_DIR: userData,
        QRTOOL_UPDATE_API_URL: updateUrl
      }
    })
    try {
      await app.evaluate((_electron, update) => {
        const state = globalThis as typeof globalThis & { miniRequests?: number }
        state.miniRequests = 0
        globalThis.fetch = (async (input) => {
          if (String(input) !== update) state.miniRequests = (state.miniRequests ?? 0) + 1
          throw new TypeError('E2E: 网络已断开')
        }) as typeof fetch
      }, updateUrl)
      const page = await app.firstWindow()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.name))
      let rendererRequests = 0
      await page.context().route(/^https?:\/\//i, (route) => {
        rendererRequests++
        return route.abort()
      })
      await page.waitForSelector('.app-shell')
      expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData)
      expect(await page.evaluate(async () => (await window.qrTool.bootstrap()).settings.dataRoot)).toBe(data)
      await page.evaluate((directory) => window.qrTool.updateSettings({
        api: { baseUrl: 'http://127.0.0.1:1/v1' },
        output: { mode: 'custom', directory },
        qr: { engine: 'caoliao', size: 512, border: 4, errorCorrection: 'M' }
      }), root)

      const raw = await page.evaluate(async (filePath) => {
        const image = await window.qrTool.prepareDroppedImage(filePath)
        const response = await fetch(image.previewUrl)
        const result = await window.qrTool.decode({
          operationId: 'test-mini-reference', path: image.path,
          normalizedPng: new Uint8Array(await response.arrayBuffer())
        })
        const target = result.targets[0]
        if (target?.kind !== 'mini' || !target.verified || target.payload?.status !== 'verified' ||
          target.payload.type !== 'opaque' || !target.payload.text) throw new Error('未读出已校验的 CDUT 小程序码原文')
        return target.payload.text
      }, source)
      expect(/^https?:/i.test(raw)).toBe(false)
      const lookup = () => page.evaluate((payload) => window.qrTool.miniLink({ action: 'lookup', payload }), raw)
      await page.getByRole('tab', { name: '二维码解析', exact: true }).click()
      await selectFile(app, mixed)
      await page.getByRole('button', { name: '选择二维码图片', exact: true }).click()
      const targets = page.locator('.decode-task .decode-result-item')
      await expect(targets).toHaveCount(2)
      await expect(targets.first().locator('.decode-output')).toHaveText(importedLink)
      const selected = targets.nth(1)
      await expect(selected.locator('.mini-details')).toContainText(/掩码 \d+.*已纠错 \d+/)
      expect((await selected.locator('.mini-payload').textContent()) === raw).toBe(true)
      expect(await page.evaluate(async () => (await window.qrTool.getHistory()).length)).toBe(0)

      await selected.getByRole('button', { name: '生成方形码' }).click()
      const modal = page.getByRole('dialog', { name: '生成方形码' })
      const preview = modal.getByAltText('方形码预览')
      const input = modal.getByLabel('小程序跳转链接')
      const check = modal.getByRole('checkbox', { name: /我已用微信/ })
      const close = modal.getByRole('button', { name: '返回圆形码' })
      await expectSquare(preview, raw)
      await expect(modal.locator('.square-original strong')).toHaveText('原始数据已解码')
      await expect(modal.locator('.link-availability')).toHaveText('未取得地址')
      await expect(modal.locator('.square-source')).toContainText('未取得跳转链接')
      await expect(modal.locator('.square-result p')).toContainText('仅供测试')
      await expect(input).toHaveValue('')
      await expect(check).toHaveCount(0)
      expect(await lookup()).toBeNull()

      await input.fill(manualLink)
      await modal.getByRole('button', { name: '生成方形码', exact: true }).click()
      await expectSquare(preview, manualLink)
      expect(await lookup()).toBeNull()
      // Simulate confirmation in this disposable profile only. This does not test a WeChat launch.
      const remember = modal.getByRole('button', { name: '确认并记住' })
      await expect(remember).toBeDisabled()
      await check.check()
      await remember.click()
      await expect.poll(async () => (await lookup())?.content).toBe(manualLink)
      await expect(modal.locator('.square-memory strong')).toContainText('同页扫码已验证')
      const stored = await readFile(path.join(data, 'config', 'mini-links.json'), 'utf8')
      expect(stored.includes(raw)).toBe(false)
      await close.click()
      await expect(modal).toHaveCount(0)

      await selected.getByRole('button', { name: '重构圆形码' }).click()
      await expect(page.locator('.status-pill.success')).toContainText('小程序码重构完成')
      const picker = page.getByRole('combobox', { name: '重构目标' })
      await expect(picker).toHaveValue('1')
      expect((await page.locator('.mini-summary .mini-payload').textContent()) === raw).toBe(true)
      const reopen = page.getByRole('button', { name: '方形码', exact: true })
      await reopen.click()
      await expect(modal.locator('.square-source')).toContainText('已确认链接')
      await expectSquare(preview, manualLink)
      await modal.getByRole('button', { name: '忘记此关联' }).click()
      await expect.poll(lookup).toBeNull()
      await expect(modal.getByRole('status')).toContainText('已忘记此关联')
      await expectSquare(preview, raw)
      await close.click()
      await expect(modal).toHaveCount(0)
      await reopen.click()
      await expectSquare(preview, raw)

      await selectFile(app, square)
      await modal.getByRole('button', { name: '导入已有方码' }).click()
      await expectSquare(preview, importedLink)
      await expect(input).toHaveValue(importedLink)
      await expect(check).not.toBeChecked()
      await check.check()
      await modal.getByRole('button', { name: '使用原文' }).click()
      await expectSquare(preview, raw)
      await expect(check).toHaveCount(0)
      expect(await lookup()).toBeNull()
      await close.click()
      await picker.selectOption('0')
      await expect(page.locator('.status-pill.success')).toContainText('第 1 个')
      await expect(page.locator('.decode-output')).toHaveText(importedLink)
      await expect(reopen).toHaveCount(0)
      // Render the independent symbol off-axis, rescale and recompress it.
      const photo = path.join(root, 'url.jpg')
      const jpeg = await page.evaluate((grid) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 510
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, 510, 510)
        ctx.translate(255, 255)
        ctx.rotate(0.31)
        ctx.scale(8, 8)
        function dot(x: number, y: number, radius: number, color: string): void {
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, 2 * Math.PI)
          ctx.fill()
        }
        const corner = 22.5 / Math.SQRT2
        for (const [x, y] of [[-corner, -corner], [-corner, corner], [corner, -corner]] as const) {
          dot(x, y, 2.45, '#000')
          dot(x, y, 1.73, '#fff')
          dot(x, y, 0.42, '#000')
        }
        dot(0, 0, 12, '#337fbf')
        dot(16.26, 16.26, 5, '#00b75e')
        dot(16.26, 16.26, 1.8, '#fff')
        grid.forEach((flags, i) => {
          ctx.save()
          ctx.rotate((i - 36) * Math.PI / 36)
          ctx.fillStyle = '#000'
          for (let r = 3; r < 16; r++) {
            if (!(flags & (1 << r))) continue
            dot(r + 10.5, 0, 0.5, '#000')
            if (flags & (1 << (r + 1))) ctx.fillRect(r + 10.5, -0.5, 1, 1)
          }
          ctx.restore()
        })
        return canvas.toDataURL('image/jpeg', 0.66).split(',')[1]!
      }, web.match(/.{4}/g)!.map((n) => parseInt(n, 16)))
      await writeFile(photo, Buffer.from(jpeg, 'base64'))
      await page.getByRole('tab', { name: '二维码解析', exact: true }).click()
      await selectFile(app, photo)
      await page.getByRole('button', { name: '选择二维码图片', exact: true }).click()
      await expect(targets).toHaveCount(1)
      await expect(targets.first().locator('.mini-payload')).toHaveText(url)
      await targets.first().getByRole('button', { name: '生成方形码' }).click()
      await expectSquare(preview, url)
      await expect(input).toHaveValue(url)
      await expect(modal.locator('.link-availability')).toHaveText('跳转地址已获取')
      await expect(modal.locator('.square-source')).toContainText('原始链接 · 待实扫')
      await expect(check).not.toBeChecked()
      await page.screenshot({ path: 'test-results/v75-auto-square.png' })
      await close.click()
      const history = await page.evaluate(() => window.qrTool.getHistory())
      expect(history.some((record) => record.content.includes(raw))).toBe(false)
      expect(await app.evaluate(() => (globalThis as typeof globalThis & { miniRequests?: number }).miniRequests)).toBe(0)
      expect(rendererRequests).toBe(0)
      expect(errors).toEqual([])
    } finally {
      await app.close()
    }
  } finally {
    const target = await realpath(root)
    if (target !== root || path.dirname(target) !== temp || !path.basename(target).startsWith(prefix)) {
      throw new Error('拒绝清理测试目录外的路径')
    }
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  }
})
