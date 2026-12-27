import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

async function checkHeader(page, width) {
  const bar = page.getByRole('banner').first()
  for (const name of [/打开全局搜索/, '下载材料模板', '投递纳管材料', '刷新', /账号操作/]) {
    assert.ok(await button(bar, name).isVisible(), String(name) + ' hidden at ' + width)
  }
  const { clipped, buttons } = await bar.evaluate(node => ({
    clipped: node.scrollWidth > node.clientWidth + 1,
    buttons: [...node.querySelectorAll('button')].filter(el => el.getClientRects().length).map(el => {
      const style = getComputedStyle(el)
      return {
        label: el.ariaLabel || el.textContent,
        transition: style.transitionDuration,
        animation: style.animationName,
        transform: style.transform,
      }
    }),
  }))
  assert.equal(clipped, false, 'header clipped at ' + width)
  for (const item of buttons) {
    assert.equal(item.transition, '0s', item.label)
    assert.equal(item.animation, 'none', item.label)
    assert.equal(item.transform, 'none', item.label)
  }
}

export default async function shell(page, prefix, output) {
  const systems = buildSystems(12)
  Object.assign(systems[0], { overall_score: null, latest_score: null, latest_status: null, overall_status: null })
  Object.assign(systems[1], { overall_score: 0 })
  Object.assign(systems[2], { overall_status: 'passed' })
  systems[11].review_domains = ['B', 'S-OS']
  const { unexpected } = await mockWorkspace(page, {
    systems,
    async intercept(route, { path }) {
      if (path !== '/api/auth/session') return false
      await json(route, { state: 'authenticated', username: '区域纳管材料预审平台管理员' })
      return true
    },
  })
  const nav = page.getByRole('navigation', { name: '主导航' })
  const search = button(page, /打开全局搜索/)
  const palette = page.getByRole('dialog', { name: '全局搜索与快捷面板' })
  const input = palette.getByRole('textbox', { name: '搜索系统、页面或操作' })
  const press = key => page.keyboard.press(key)
  await button(nav, /系统登记簿.*12/).waitFor()
  await search.locator('[data-slot="kbd-group"]').waitFor()
  assert.deepEqual(await search.locator('[data-slot="kbd"]').allTextContents(), ['Ctrl', 'K'])

  for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 720], [820, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await checkHeader(page, width)
    await saveScreen(page, output, 'shell-' + width)
  }
  await search.click()
  await input.waitFor()
  await palette.getByText('显示前 8 个，共 12 个').waitFor()
  await palette.getByText('未评分', { exact: true }).waitFor()
  await palette.getByText('0.0 分', { exact: true }).waitFor()
  await button(palette, /巡检系统002.*未通过/).waitFor()
  await button(palette, /巡检系统003.*已通过/).waitFor()
  await saveScreen(page, output, 'shell-search-390')
  await page.setViewportSize({ width: 1440, height: 900 })
  await saveScreen(page, output, 'shell-search-1440')
  await input.fill('OS纳管')
  await button(palette, '快览 巡检系统012').waitFor()
  await palette.getByText(/B 域 \/ OS纳管/).waitFor()
  await input.fill('巡检系统012')
  await button(palette, '快览 巡检系统012').waitFor()
  assert.equal(await palette.locator('[aria-current="true"]').count(), 1)
  await press('Escape')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button(nav, '收起侧边栏').click()
  assert.equal(await button(nav, '审核工作台').getAttribute('aria-current'), 'page')
  await button(nav, /系统登记簿.*12/).waitFor()
  await saveScreen(page, output, 'shell-collapsed')
  await button(nav, '负责人列表').click()
  await page.getByPlaceholder('搜索姓名、邮箱或联系电话').waitFor()
  assert.equal(await button(nav, '负责人列表').getAttribute('aria-current'), 'page')
  await press('Control+k')
  await input.fill('概览')
  await press('Enter')
  await palette.waitFor({ state: 'hidden' })
  assert.equal(await button(nav, '审核工作台').getAttribute('aria-current'), 'page')
  await button(nav, '展开侧边栏').click()
  await button(nav, '负责人列表').click()
  await button(nav, '纳管材料预审平台，返回审核工作台').click()
  assert.equal(await button(nav, '审核工作台').getAttribute('aria-current'), 'page')
  assert.deepEqual(unexpected, [])
}
