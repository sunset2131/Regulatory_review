import assert from 'node:assert/strict'
import { button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function workspaceMotion(page, prefix, output) {
  const { unexpected } = await mockWorkspace(page, { prefix, async intercept(route, { path }) {
    if (path.endsWith('/monitor-commands')) {
      await json(route, { detail: '测试命令暂不可用' }, 503)
      return true
    }
  } })
  const nav = page.getByRole('navigation', { name: '主导航' })
  const tabs = page.getByRole('tablist', { name: '系统工作区' })
  const tab = name => tabs.getByRole('tab', { name })
  const result = page.getByRole('dialog', { name: '检查结果' })
  const trigger = button(page, '检查结果')
  await page.getByText('暂无审核任务').waitFor()

  // 逐帧采样浏览器实际播放的效果。不要靠固定等待时间判断一个短动画是否出现。
  await page.evaluate(() => {
    const seen = new WeakSet()
    window.fades = []
    function sample() {
      for (const animation of document.getAnimations()) {
        if (seen.has(animation)) continue
        seen.add(animation)
        const effect = animation.effect
        const target = effect.target
        const frames = effect.getKeyframes()
        if (!frames.some(frame => frame.opacity !== undefined)) continue
        const type = target.matches('[data-system-panel], [data-register-panel]') ? 'tab'
          : target.matches('.overlay-enter') ? 'dialog'
            : target.matches('#workspace > div > div') ? 'page' : 'other'
        window.fades.push({
          type, duration: effect.getTiming().duration,
          still: frames.every(frame => !frame.transform && !frame.translate && !frame.scale),
        })
      }
      requestAnimationFrame(sample)
    }
    sample()
  })
  async function expectFades(...types) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const effects = await page.evaluate(() => window.fades.splice(0))
    assert.deepEqual(effects, types.map(type => ({ type, duration: type === 'dialog' ? 150 : 120, still: true })))
  }
  const settle = () => page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running'))

  await button(nav, /系统登记簿/).click()
  await page.getByRole('table', { name: '系统登记簿' }).waitFor()
  await expectFades('page')
  await button(nav, /系统登记簿/).click()
  await expectFades()
  const register = page.getByRole('tablist', { name: '登记簿视图' })
  await register.getByRole('tab', { name: '材料域审核' }).click()
  await page.getByRole('table', { name: '材料域审核' }).waitFor()
  await expectFades('tab')
  await register.getByRole('tab', { name: '系统列表' }).click()
  await page.getByRole('table', { name: '系统登记簿' }).waitFor()
  await expectFades('tab')
  await page.locator('tbody .system-name:visible').first().click()
  await trigger.waitFor()
  await expectFades('page')
  await tab('审核报告').press('ArrowRight')
  assert.equal(await tab('审核报告').getAttribute('aria-selected'), 'true')
  await expectFades()
  await tab('负责人').press('Enter')
  await page.locator('[data-system-panel]').waitFor()
  assert.equal(await tab('负责人').getAttribute('aria-selected'), 'true')
  await expectFades('tab')
  await tab('审核报告').press('Space')
  await trigger.waitFor()
  await expectFades('tab')
  // 首次加载一个较慢的页签。占位和真实响应共用一次进入效果。
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/MonitorCommandsView-*.js', async route => {
    await gate
    await route.fallback()
  })
  await tab('监控命令参考').click()
  await page.getByText('正在打开页面…').waitFor()
  await expectFades('tab')
  release()
  await page.getByText('测试命令暂不可用').waitFor()
  await expectFades()
  await tab('审核报告').click()
  await trigger.waitFor()
  await expectFades('tab')
  await settle()

  // 组件仍在下载时切到减少动效，之后出现的占位不闪动。离开后迟到的响应不再触发过渡。
  let releaseExtract
  const extract = new Promise(resolve => { releaseExtract = resolve })
  await page.route('**/ExtractedView-*.js', async route => {
    await extract
    await route.fallback()
  })
  const loading = page.waitForRequest('**/ExtractedView-*.js')
  await tab('信息提取').click()
  await loading
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByText('正在打开页面…').waitFor()
  await expectFades()
  await tab('审核报告').click()
  await trigger.waitFor()
  const loaded = page.waitForResponse('**/ExtractedView-*.js')
  releaseExtract()
  await loaded
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expectFades()

  await trigger.press('Enter')
  await result.waitFor()
  await expectFades('dialog')
  await settle()
  await saveScreen(page, output, 'check-result-open')
  await page.keyboard.press('Escape')
  await result.waitFor({ state: 'detached' })
  assert.ok(await trigger.evaluate(el => document.activeElement === el))
  await trigger.press('Enter')
  await page.keyboard.press('Escape')
  await result.waitFor({ state: 'detached' })
  assert.ok(await trigger.evaluate(el => document.activeElement === el && !el.closest('[inert]')))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => window.fades.splice(0))
  await trigger.click()
  await result.waitFor()
  await expectFades()
  // 修改系统偏好不会让已在阅读的窗口重新淡入。
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expectFades()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button(result, '关闭').click()
  await tab('负责人').click()
  await expectFades()
  await button(nav, '审核工作台').click()
  await page.getByRole('region', { name: '审核统计' }).waitFor()
  await expectFades()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await button(nav, /系统登记簿/).click()
  await page.getByRole('table', { name: '系统登记簿' }).waitFor()
  await expectFades('page')
  await button(page.locator('tbody tr:visible').first(), '去整改').click()
  await page.getByRole('heading', { name: '整改清单' }).waitFor()
  assert.equal(await tab('整改清单').getAttribute('aria-selected'), 'true')
  await expectFades('page')
  assert.deepEqual(unexpected, [])
}
