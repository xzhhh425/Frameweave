import { expect, Page, test } from '@playwright/test'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { button, start } from './helpers'

const touch = { hasTouch: true, isMobile: true, deviceScaleFactor: 1 }
const phone = { width: 390, height: 844 }
const tablet = { width: 768, height: 1024 }

async function fits(page: Page) {
  const { w, h, overflows } = await page.evaluate(() => {
    const doc = document.documentElement
    const dialog = document.querySelector('dialog')
    const scope = dialog ?? doc
    const overflows = [...scope.querySelectorAll('button, input:not([type=range]), a')]
      .filter(el => !el.closest('.tools,.viewport,.shotList,.altList,.selectMedia'))
      .filter(el => {
        const box = el.getBoundingClientRect()
        return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1)
      })
      .map(el => el.getAttribute('aria-label') || el.textContent)
    return {
      w: Math.max(0, doc.scrollWidth - innerWidth, dialog ? dialog.scrollWidth - dialog.clientWidth : 0),
      h: Math.max(0, doc.scrollHeight - innerHeight), overflows,
    }
  })
  expect({ w, h, overflows }).toEqual({ w: 0, h: 0, overflows: [] })
}

test('真实主机与独立手机配对、双向同步、旧版冲突和退出', async ({ page, browser }) => {
  const pid = await start(page)
  const mobile = await browser.newContext({ ...touch, viewport: phone })
  try {
    const guest = await mobile.newPage()
    await button(page, '连接设备').click()
    const share = button(page, '开启工程共享')
    await expect(share).toBeDisabled()
    await page.getByRole('checkbox').check()
    await share.click()
    const dialog = page.getByRole('dialog')
    const code = await dialog.getByLabel('一次性配对码').innerText()
    const address = await dialog.locator('.shareUrl').innerText()
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    await expect(dialog.getByRole('img', { name: '共享工程连接二维码' })).toBeVisible()
    await guest.goto(address)
    await expect(guest.getByRole('heading', { name: '连接剪辑主机' })).toBeVisible()
    await expect(guest.getByText('验收工程')).toHaveCount(0)
    await guest.getByLabel('配对码').fill(code)
    await button(guest, '进入工程').tap()
    await expect(guest.getByTestId('shot')).toHaveCount(6)
    await expect(dialog.getByText('1 台设备已配对')).toBeVisible()
    await button(page, '关闭').click()
    await button(guest, '工程菜单').tap()
    await expect(button(guest, '新建工程')).toHaveCount(0)
    await button(guest, '工程菜单').tap()
    await button(guest, '镜头后移').tap()
    await expect(page.getByTestId('shot').first()).toContainText('沿海公路.mp4', { timeout: 15000 })
    await button(page, '删除镜头').click()
    await expect(guest.getByTestId('shot')).toHaveCount(5, { timeout: 15000 })
    await button(guest, '精剪').tap()
    await button(page, '复制镜头').click()
    await expect(page.getByText('已保存', { exact: true })).toBeVisible()
    await guest.getByLabel('入点秒数').fill('0')
    await button(guest, '应用修改').tap()
    await button(guest, '处理冲突').tap()
    await expect(button(guest, '下载本地清单')).toBeVisible()
    await button(guest, '载入主机版本').tap()
    await expect(guest.getByTestId('shot')).toHaveCount(6)
    await button(guest, '连接设备').tap()
    await button(guest, '断开本设备').tap()
    await expect(guest.getByLabel('配对码')).toBeVisible()
    const privateProject = await mobile.request.get(address + 'api/projects/' + pid)
    expect(privateProject.status()).toBe(401)
    await guest.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await button(page, '连接设备').click()
    await button(page, '结束共享').click()
    await expect(share).toBeVisible()
    await guest.reload()
    await expect(guest.getByText('暂时连不上剪辑主机')).toBeVisible()
  } finally {
    await mobile.close()
    await page.request.delete('/api/devices', { headers: { 'X-Frameweave': '1' } })
  }
})

test.describe('触屏布局与操作', () => {
  test.use({ ...touch, viewport: phone })

  test('竖屏、横屏和分屏可切换面板，并保留选段、画幅和可见的播放控件', async ({ page }) => {
    await start(page)
    await page.getByLabel('画幅比例').selectOption('9:16')
    await button(page, '镜头后移').tap()
    for (const [width, height] of [[320, 568], [568, 320], [375, 667], [390, 844], [844, 390],
      [430, 932], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1280, 580]]) {
      await page.setViewportSize({ width, height })
      await expect(page.getByLabel('画幅比例')).toHaveValue('9:16')
      await expect(page.getByTestId('shot').first()).toContainText('沿海公路.mp4')
      for (const title of ['播放', '调整取景', '导出视频', '连接设备', '编辑分镜脚本']) {
        await expect(page.getByRole('button', { name: new RegExp(title) })).toBeInViewport({ ratio: 0.9 })
      }
      await fits(page)
      const track = button(page, '时间线')
      if (await track.isVisible()) {
        await track.tap()
        await expect(button(page, '精剪')).toBeInViewport()
        await expect(page.getByTestId('ruler')).toBeInViewport()
        await expect(button(page, '放大时间线')).toBeInViewport()
        await button(page, '后一帧').tap()
        await expect(page.getByText('镜头 02 · 2 / 120 帧')).toBeVisible()
        await button(page, '前一帧').tap()
        await button(page, 'AI 分镜').tap()
      }
      await expect(button(page, '镜头前移')).toBeVisible()
    }
    await page.setViewportSize({ width: 320, height: 568 })
    await button(page, '替换镜头 2').tap()
    await fits(page)
    await button(page, '关闭').tap()
    await button(page, '调整取景').tap()
    await fits(page)
    await button(page, '居中').tap()
    await button(page, '应用取景').tap()
    await page.getByRole('button', { name: /编辑分镜脚本/ }).tap()
    await fits(page)
    await button(page, '关闭').tap()
    await button(page, '导出视频').tap()
    await fits(page)
  })

  test('触屏从空白工程导入，语义搜索、精剪、回放并下载竖屏视频', async ({ page }, info) => {
    await start(page, false)
    const file = info.outputPath('trip.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-i', resolve('../samples/road.mp4'), '-t', '3', '-an', '-c:v', 'copy', file])
    const picker = page.waitForEvent('filechooser')
    await button(page, '导入素材').tap()
    await (await picker).setFiles(file)
    await expect(button(page, '移除素材 trip.mp4')).toBeVisible({ timeout: 45000 })
    await page.getByLabel('搜索画面').fill('海边的蓝色面包车')
    await button(page, '开始搜索').tap()
    await page.getByRole('button', { name: /trip.mp4 00:/ }).first().tap()
    await page.getByLabel('入点秒数').fill('0')
    await page.getByLabel('出点秒数').fill('2')
    await button(page, '加入时间线').tap()
    await expect(page.getByTestId('shot').first()).toContainText('2.0s')
    await page.setViewportSize(tablet)
    await page.getByLabel('画幅比例').selectOption('9:16')
    await button(page, '播放').tap()
    await expect.poll(() => page.locator('video.live').evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0.25)
    await button(page, '暂停').tap()
    await button(page, '导出视频').tap()
    await page.getByLabel('分辨率').selectOption('720')
    await button(page, '开始导出').tap()
    const save = page.getByRole('link', { name: '下载 MP4' })
    await expect(save).toBeVisible({ timeout: 45000 })
    const download = page.waitForEvent('download')
    await save.tap()
    const out = info.outputPath('mobile.mp4')
    await (await download).saveAs(out)
    const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', out]).toString()).streams[0]
    expect([stream.width, stream.height, +stream.nb_frames]).toEqual([720, 1280, 60])
  })
})

test('可安装清单、图标和断网重连页面不缓存工程数据', async ({ page, context, browserName }) => {
  await start(page)
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' })
  for (const item of manifest.icons) {
    const image = await page.request.get(item.src)
    expect(image.ok()).toBeTruthy()
    const png = await image.body()
    expect(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20)).toBe(item.sizes)
  }
  await button(page, '连接设备').click()
  await expect(page.getByText('安装帧序', { exact: true })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('frameweave-reconnect-v1')
    return (await cache.keys()).map(r => new URL(r.url).pathname)
  })
  expect(cached).toEqual(['/offline.html'])
  // Also cover recovery with Chromium's network emulation. Both engines exercise
  // a real server disconnect in the pairing test.
  if (browserName === 'chromium') {
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('暂时连不上剪辑主机')).toBeVisible()
    await context.setOffline(false)
    await page.getByRole('link', { name: '重新连接' }).click()
    await expect(page.getByTestId('shot')).toHaveCount(6)
  }
})
