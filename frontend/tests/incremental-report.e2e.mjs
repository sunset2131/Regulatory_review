import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

export default async function incrementalReport(page, prefix, output) {
  const [system] = buildSystems(1)
  system.run_count = 4
  system.latest_score = 75
  const run = { system_id: 1, review_domain: 'B', review_type: 'full', status: 'failed' }
  system.previous = [3, 2, 1].map(run_no => ({ ...run, run_no, id: 90 + run_no }))
  const changed = '8.资产配置管理/' + 'very-long-name-'.repeat(8) + '.xlsx'
  const changes = { added: ['巡检/新增.pdf'], modified: [changed],
    removed: Array.from({ length: 50 }, (_, i) => '巡检/旧版-' + i + '.pdf'),
    added_count: 1, modified_count: 1, removed_count: 51 }
  const items = [
    { item_name: '资产配置管理', reused: false, reason: '按本轮工作簿重新核验', source_run_no: null },
    { item_name: '监控服务', reused: true, reason: '材料、审核规则及检索依据一致', source_run_no: 3 },
  ]
  const reports = {
    101: { base_run_id: 93, base_run_no: 3, reviewed_count: 1, reused_count: 1, changes, items },
    93: { base_run_id: 92, base_run_no: 2, reviewed_count: 1, reused_count: 0, items: [items[0]],
      changes: { added: [], modified: [], removed: [], added_count: 0, modified_count: 0, removed_count: 0 } },
    92: { base_run_id: 91, base_run_no: 1, reviewed_count: 1, reused_count: 0, changes: null,
      items: [{ ...items[0], reason: '基准轮次没有可用的完整审核快照' }] },
  }
  const { unexpected } = await mockWorkspace(page, { systems: [system], prefix, async intercept(route, { path }) {
    const id = Number(path.match(/^\/api\/review-runs\/(\d+)$/)?.[1])
    const incremental_review = reports[id]
    if (!incremental_review) return false
    const checks = incremental_review.items.map(({ item_name }, i) =>
      ({ item_name, review_item_id: i + 1, pass: Boolean(i), score: i ? 90 : 60, reason: '审核依据' }))
    await json(route, { system, run: id === 101 ? { ...run, id, run_no: 4 } : system.previous.find(r => r.id === id),
      items: checks, report: { incremental_review, check_results: checks,
        summary: { total: checks.length, passed: checks.length - 1, failed: 1, average_score: checks.length > 1 ? 75 : 60 } } })
    return true
  } })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await openSystem(page, system.display_name)
  const summary = page.getByRole('group', { name: '智能增量复审' })
  const details = button(summary, '查看增量详情')
  const dialog = page.getByRole('dialog', { name: '智能增量复审详情' })
  const files = dialog.getByRole('tab', { name: '文件变化' })
  await summary.getByText('重审 1 项 · 复用 1 项').waitFor()
  await summary.getByText('文件新增 1 · 修改 1 · 删除 51').waitFor()
  await page.getByRole('definition').getByText('智能增量复审').first().waitFor()
  await summary.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await saveScreen(page, output, 'incremental-report')
  await details.press('Enter')
  await dialog.getByText(/基准为第 3 轮/).waitFor()
  for (const item of items) {
    const row = dialog.getByRole('listitem').filter({ hasText: item.item_name })
    await row.getByText(item.reason).waitFor()
    await row.getByText(item.reused ? '复用第 3 轮' : '重审', { exact: true }).waitFor()
  }
  await saveScreen(page, output, 'incremental-items')
  await dialog.getByRole('tab', { name: '检查项' }).press('ArrowRight')
  await files.press('Enter')
  await dialog.getByText('仅显示前 50 个').waitFor()
  assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), [...changes.added, ...changes.modified, ...changes.removed])
  // 按下时从长列表切换至短列表，松开时原来的坐标已在弹窗外。
  await page.setViewportSize({ width: 1440, height: 1050 })
  await dialog.getByRole('tab', { name: '检查项' }).click()
  assert.ok(await dialog.isVisible(), '切换内容使弹窗缩小时不应误关')
  await dialog.getByText(items[0].reason).waitFor()
  await page.mouse.click(5, 5)
  await dialog.waitFor({ state: 'hidden' })
  await details.click()
  await files.click()
  await dialog.getByText('仅显示前 50 个').waitFor()
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  for (const [width, height] of [[375, 812], [812, 375]]) {
    await page.setViewportSize({ width, height })
    for (const region of [summary, dialog, dialog.locator('.modal-body')]) {
      assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await saveScreen(page, output, 'incremental-files-' + width)
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await details.evaluate(el => document.activeElement === el))
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page, /第 3 轮.*完整审核/).click()
  await summary.getByText('文件新增 0 · 修改 0 · 删除 0').waitFor()
  await details.click()
  await files.click()
  await dialog.getByText(/文件没有变化/).waitFor()
  await button(dialog, '关闭').click()
  await button(page, /第 2 轮.*完整审核/).click()
  await summary.getByText('重审 1 项 · 复用 0 项').waitFor()
  assert.doesNotMatch(await summary.innerText(), /文件新增/)
  await details.click()
  await dialog.getByText('基准轮次没有可用的完整审核快照').waitFor()
  await files.click()
  await dialog.getByText(/无法确定文件变化/).waitFor()
  await button(dialog, '关闭').click()
  await button(page, /第 1 轮.*完整审核/).click()
  await page.getByText('网络访问控制').first().waitFor()
  assert.equal(await summary.count(), 0)
  assert.deepEqual(unexpected, [])
}
