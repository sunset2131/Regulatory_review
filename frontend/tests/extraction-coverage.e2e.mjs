import assert from 'node:assert/strict'
import { button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function extractionCoverage(page, _prefix, output) {
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path }) {
    if (path === '/api/settings') await json(route, { groups: [
      { key: 'review_ai', label: '审核 AI', version: 1, effective_version: 'eff-ai', file_version: 'file-ai', fields: [] },
      { key: 'review', label: '审核与任务', version: 1, effective_version: 'eff-review', file_version: 'file-review', fields: [] },
    ] })
    else if (path === '/api/settings/history') await json(route, { items: [], total: 0 })
    else return false
    return true
  } })
  await button(page, '系统设置').click()
  await page.getByText('审核与任务', { exact: true }).first().click()
  const card = page.getByRole('region', { name: '报告材料覆盖联动映射' })
  const tabs = card.getByRole('tablist', { name: '选择材料域模板' })
  const search = card.getByRole('textbox', { name: '搜索材料覆盖文档名' })
  const select = card.getByRole('combobox', { name: '干系人联系列表' })
  const reset = button(card, '恢复默认映射')
  assert.equal(await card.getAttribute('data-slot'), 'card')
  assert.equal(await tabs.locator('[data-slot="tabs-trigger"]').count(), 3)
  assert.equal(await card.locator('select[data-slot="native-select"]').count(), 20)
  assert.equal(await search.getAttribute('data-slot'), 'input-group-control')
  assert.equal(await reset.isDisabled(), true)
  assert.equal(await select.inputValue(), '统一服务台')
  await search.fill('不存在的文档')
  await card.locator('[data-slot="empty"]').getByText('没有匹配的覆盖文档名称。').waitFor()
  await button(card, '清空搜索').click()
  assert.equal(await search.inputValue(), '')
  await search.fill('干系人')
  assert.equal(await card.getByRole('combobox').count(), 1)
  await select.selectOption('')
  assert.equal(await select.inputValue(), '')
  assert.equal(await reset.isEnabled(), true)
  await select.selectOption('监控服务')
  await tabs.getByRole('tab', { name: /B \/ M 域/ }).focus()
  await page.keyboard.press('ArrowRight')
  await tabs.getByRole('tab', { name: /S 域/, selected: true }).waitFor()
  assert.equal(await select.inputValue(), '工程管理')
  await tabs.getByRole('tab', { name: /OS 纳管/ }).click()
  assert.equal(await select.inputValue(), '')
  await select.selectOption('监控交接')
  await tabs.getByRole('tab', { name: /B \/ M 域/ }).click()
  assert.equal(await select.inputValue(), '监控服务')
  await page.setViewportSize({ width: 320, height: 812 })
  await button(card, '清空搜索').click()
  await card.evaluate(el => el.scrollIntoView({ block: 'start' }))
  assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await saveScreen(page, output, 'extraction-coverage-mobile')
  await reset.click()
  assert.equal(await select.inputValue(), '统一服务台')
  assert.equal(await reset.isDisabled(), true)
  await tabs.getByRole('tab', { name: /OS 纳管/ }).click()
  assert.equal(await select.inputValue(), '')
  assert.ok(calls.every(call => call.method === 'GET'), '映射仅在本机生效')
  assert.deepEqual(unexpected, [])
}
