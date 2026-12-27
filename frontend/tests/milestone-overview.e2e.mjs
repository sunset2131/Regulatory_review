import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'
import { checkListFrame } from './list-frame.mjs'

const when = '2026-12-18T13:45:00Z'
const row = (page, id) => page.locator('[data-progress-row="' + id + '"]')
const ids = page => page.locator('[data-progress-row]').evaluateAll(nodes => nodes.map(node => Number(node.dataset.progressRow)))

export default async function overview(page, prefix, output) {
  const systems = buildSystems(43).map(system => ({
    ...system,
    domain_summaries: { B: {
      run_id: system.latest_run_id, review_domain: 'B', run_no: 3, domain_run_no: 3,
      status: 'failed', failed: 1, total: 5, created_at: when, average_score: 90,
    } },
  }))
  const multi = systems[20]
  Object.assign(multi, {
    display_name: '跨域进度', system_alias: '跨域进度', review_domains: ['B', 'S-OS'],
    latest_runs_by_domain: { B: multi.latest_run_id, 'S-OS': 2021 },
    previous: [{ id: 2021, system_id: 21, run_no: 2, domain_run_no: 1, review_domain: 'S-OS', status: 'failed' }],
    domain_summaries: {
      B: { ...multi.domain_summaries.B, domain_run_no: 2, status: 'passed', review_type: 'force_pass', failed: 2, average_score: 0 },
      'S-OS': { review_domain: 'S-OS', run_no: 2, domain_run_no: 1, run_id: 2021, status: 'failed', failed: 1, created_at: when },
    },
    active_task: { id: 309, review_domain: 'B', status: 'queued', updated_at: when },
    latest_task: { id: 307, review_domain: 'M', material_domain_action: 'add_domain', status: 'failed', updated_at: when },
  })
  systems[0].display_name += '跨部门账务数据接入与交换平台'.repeat(5)
  systems[1].domain_summaries.B = { ...systems[1].domain_summaries.B, failed: 0, status: 'passed' }
  Object.assign(systems[2], {
    domain_summaries: {}, review_domains: [], active_task: { id: 308, review_domain: 'B', status: 'running', updated_at: when },
  })

  let failed = true
  let release
  const pending = new Promise(resolve => { release = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path }) {
    if (path.endsWith('/milestones')) {
      await json(route, { items: [], total: 0 })
      return true
    }
    if (path !== '/api/systems') return false
    await pending
    if (failed) await json(route, { detail: '总表读取失败' }, 503)
    else await json(route, { items: [...systems].reverse() })
    return true
  } })
  const main = page.locator('#workspace')
  const table = main.getByRole('table', { name: '材料域审核' })
  const pagination = main.getByRole('navigation', { name: '材料域审核分页' })
  const domain = main.getByRole('combobox', { name: '适用材料域' })
  const status = main.getByRole('combobox', { name: '当前结论' })
  const task = main.getByRole('combobox', { name: '任务处理状态' })
  const search = main.getByRole('textbox', { name: '搜索审核系统' })
  const reset = button(main, '重置筛选')
  const summary = main.getByRole('status', { name: '筛选结果' })
  const counts = async () => (await summary.innerText()).replace(/\s/g, '')
  const layout = async width => {
    await page.setViewportSize({ width, height: 900 })
    const overflow = await main.evaluate(node => [node, ...node.querySelectorAll('.system-filters, [data-slot="table-container"], [data-progress-row], nav')]
      .filter(element => element.clientWidth)
      .map(element => element.scrollWidth - element.clientWidth))
    await saveScreen(page, output, 'milestone-overview-' + width)
    assert.ok(Math.max(...overflow) <= 1, width + 'px，溢出 ' + overflow)
  }

  await button(page, /材料域审核/).click()
  await main.getByText('正在加载材料域审核…').waitFor()
  assert.equal(await table.count(), 0)
  assert.equal(await summary.count(), 0)
  release()
  await main.getByRole('alert').filter({ hasText: '总表读取失败' }).waitFor()
  assert.equal(await summary.count(), 0)
  failed = false
  await button(main, '重试').click()
  await row(main, 1).waitFor()
  assert.equal(await table.getAttribute('data-slot'), 'table')
  assert.equal(await domain.getAttribute('data-slot'), 'native-select')
  assert.equal(await pagination.getAttribute('data-slot'), 'pagination')
  assert.equal(await search.getAttribute('data-slot'), 'input-group-control')
  assert.equal((await ids(main)).length, 20)
  assert.equal((await ids(main))[0], 1)
  assert.equal(await row(main, 2).locator('[data-label="原始未通过"]').innerText(), '0')
  await row(main, 3).getByText('未知', { exact: true }).first().waitFor()
  await row(main, 3).getByText('暂无有效审核').waitFor()
  assert.equal(calls.some(call => call.path.includes('/milestones')), false)
  assert.equal(await counts(), '共43个系统通过1未通过41未知1最近任务处理失败1个系统')
  await layout(1280)
  await checkListFrame(table)
  const scroll = () => table.evaluate(el => {
    const y = el.tHead.getBoundingClientRect().top
    el.parentElement.scrollTop = 150
    return [el.parentElement.scrollTop, el.tHead.getBoundingClientRect().top - y]
  })
  assert.deepEqual(await scroll(), [150, 0])
  await button(pagination, '下一页').click()
  await row(main, 21).waitFor()
  assert.equal(await counts(), '共43个系统通过1未通过41未知1最近任务处理失败1个系统')
  assert.equal(await table.evaluate(el => el.parentElement.scrollTop), 0)
  assert.deepEqual(await scroll(), [150, 0])
  await page.setViewportSize({ width: 375, height: 812 })
  for (const [action, id] of [['上一页', 1], ['下一页', 21]]) {
    await table.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight })
    await button(pagination, action).click()
    await row(main, id).waitFor()
    assert.equal(await table.evaluate(el => el.parentElement.scrollTop), 0)
    assert.ok(await row(main, id).evaluate(el => {
      const first = el.getBoundingClientRect()
      const workspace = el.closest('#workspace').getBoundingClientRect()
      return first.top >= workspace.top - 1 && first.bottom <= workspace.bottom + 1
    }), '窄屏从页尾翻页后应看到首行')
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await search.fill('巡检系统021')
  assert.deepEqual(await ids(main), [21])
  await search.fill('跨域')
  await task.selectOption('failed')
  assert.deepEqual(await ids(main), [21])
  assert.equal(await counts(), '共1个系统通过0未通过1最近任务处理失败1个系统')
  await row(main, 21).getByText('未通过', { exact: true }).waitFor()
  assert.equal(await row(main, 21).locator('[data-label="原始未通过"]').innerText(), '3')
  assert.doesNotMatch(await row(main, 21).locator('.progress-name').innerText(), /第 .* 轮/)
  assert.deepEqual(await row(main, 21).locator('td[data-review-domain]').evaluateAll(cells =>
    cells.map(cell => cell.dataset.reviewDomain)), ['B', 'M', 'S', 'S-OS'])
  await row(main, 21).locator('td[data-review-domain="B"]').getByText('第 2 轮').waitFor()
  await row(main, 21).locator('td[data-review-domain="S-OS"]').getByText('第 1 轮').waitFor()
  assert.equal(await row(main, 21).locator('td[data-review-domain="M"] button, td[data-review-domain="S"] button').count(), 0)
  await task.selectOption('all')
  await domain.selectOption('M')
  await main.getByText('没有匹配的系统').waitFor()
  assert.equal(await counts(), '共0个系统通过0未通过0最近任务处理失败0个系统')
  await domain.selectOption('B')
  await status.selectOption('passed')
  assert.equal(await counts(), '共1个系统通过1未通过0最近任务处理失败0个系统')
  await row(main, 21).getByText('人工确认通过', { exact: true }).waitFor()
  await main.getByText('仅统计 B 域').waitFor()
  assert.equal(await row(main, 21).locator('[data-review-domain]').count(), 1)
  assert.equal(await row(main, 21).locator('[data-label="均分"]').innerText(), '0.0')
  assert.equal(await row(main, 21).locator('[data-label="原始未通过"]').innerText(), '2')
  assert.doesNotMatch(await row(main, 21).innerText(), /处理失败/)
  await reset.press('Enter')
  assert.ok(await search.evaluate(el => el === document.activeElement))
  await button(pagination, '下一页').click()
  const expand = button(row(main, 21), '展开 2 域明细')
  await expand.press('Enter')
  const details = main.locator('#progress-runs-21')
  await details.getByText('均分 0.0').waitFor()
  await layout(768)
  await layout(375)
  await button(row(main, 21), '收起 2 域明细').press('Space')
  await details.waitFor({ state: 'detached' })
  await expand.click()
  const cell = row(main, 21).locator('[data-action="cell"][data-domain="S-OS"]')
  await cell.focus()
  await cell.press('Enter')
  await main.getByRole('heading', { level: 1, name: '跨域进度' }).waitFor()
  await main.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.ok(calls.some(call => call.path === '/api/review-runs/2021'))
  await button(main, '返回系统登记簿').click()
  await page.waitForFunction(() => document.activeElement.dataset.action === 'cell' && document.activeElement.dataset.domain === 'S-OS')
  await details.getByText('均分 0.0').waitFor()
  const report = button(details, /OS纳管.*查看报告/)
  await report.click()
  await main.getByRole('heading', { level: 1, name: '跨域进度' }).waitFor()
  await main.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.ok(calls.some(call => call.path === '/api/review-runs/2021'))
  await page.goBack()
  await report.waitFor()
  await page.waitForFunction(() => document.activeElement.dataset.action === 'report' && document.activeElement.dataset.domain === 'S-OS')
  assert.equal((await ids(main))[0], 21)
  await layout(1280)
  await button(row(main, 21), '查看历程').click()
  await main.getByRole('heading', { level: 1, name: '跨域进度' }).waitFor()
  await button(main, '上一系统').click()
  await main.getByRole('heading', { level: 1, name: '巡检系统020' }).waitFor()
  await page.goBack()
  await row(main, 20).waitFor()
  await page.waitForFunction(() => document.activeElement.dataset.progressId === '20')
  await row(main, 20).locator('[data-action="cell"][data-domain="B"]').click()
  await button(main, '下一系统').click()
  await main.getByRole('heading', { level: 1, name: '跨域进度' }).waitFor()
  await page.goBack()
  await row(main, 21).waitFor()
  const focused = () => page.evaluate(() => {
    const { progressId, action, domain } = document.activeElement.dataset
    return [progressId, action, domain || '']
  })
  await page.waitForFunction(() => document.activeElement.dataset.progressId === '21')
  assert.deepEqual(await focused(), ['21', 'cell', 'B'])
  await cell.click()
  await button(main, '上一系统').click()
  await main.getByRole('heading', { level: 1, name: '巡检系统020' }).waitFor()
  await page.goBack()
  await page.waitForFunction(() => document.activeElement.dataset.progressId === '20')
  assert.deepEqual(await focused(), ['20', 'history', ''], '未登记 OS 纳管时应落在历程入口')
  await pagination.getByRole('combobox', { name: '每页条数' }).selectOption('10')
  assert.equal((await ids(main)).length, 10)
  await button(pagination, '下一页').press('End')
  await row(main, 43).waitFor()
  systems.splice(40)
  await button(main.locator('.system-filters'), '刷新').click()
  await row(main, 40).waitFor()
  assert.equal((await ids(main))[0], 31)
  systems.splice(0)
  await button(main.locator('.system-filters'), '刷新').click()
  await main.getByText('还没有系统').waitFor()
  assert.deepEqual(unexpected, [])
}
