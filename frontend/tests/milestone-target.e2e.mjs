import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

const created = '2026-12-11T13:00:00Z'
const name = '访问控制'
const round = (id, run_no, domain = 'S') => ({
  id, run_no, domain_run_no: run_no, review_domain: domain, system_id: 1, status: 'failed',
  review_type: 'full', failed: 2, total: 45, created_at: created,
})
const event = run => ({
  event_id: 'run:' + run.id, review_run_id: run.id, run_no: run.run_no, domain_run_no: run.domain_run_no,
  review_domain: run.review_domain, system: { id: 1 }, processing_status: 'succeeded',
  summary_status: 'ready', has_details: true, review_status: run.status, event_at: created,
})

export default async function milestoneTarget(page, prefix, output) {
  const systems = buildSystems(2)
  const newer = round(91, 2)
  const older = round(81, 1)
  Object.assign(systems[0], {
    review_domains: ['B', 'S'], latest_runs_by_domain: { B: 101, S: 91 }, previous: [newer, older],
    domain_summaries: { B: { ...round(101, 3, 'B'), run_id: 101 }, S: { ...newer, run_id: 91 } },
  })
  const precise = Array.from({ length: 45 }, (_, i) => ({
    review_item_id: 810 + i, item_name: '例行检查' + i, pass: true, score: 89,
  }))
  precise[0] = { review_item_id: 810, item_name: name, reason: '甲项缺失', pass: false, score: 30 }
  precise[41] = { review_item_id: 851, item_name: name, reason: '乙项缺失', pass: false, score: 41 }
  const legacy = [
    { item_name: name, reason: '甲项旧记录', pass: false, score: 30 },
    { item_name: name, reason: '乙项旧记录', pass: false, score: 41 },
    { item_name: '旧版唯一项', reason: '缺少策略', pass: false, score: 34 },
  ]
  let pauseOlder = false
  let release
  const pending = new Promise(resolve => { release = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path }) {
    if (path === '/api/systems/1/milestones') {
      await json(route, { items: [event(newer), event(older)], total: 2, has_more: false })
    } else if (decodeURIComponent(path) === '/api/milestones/events/run:81') {
      await json(route, { ...event(older), failed_items: [precise[0], precise[41]] })
    } else if (decodeURIComponent(path) === '/api/milestones/events/run:91') {
      await json(route, { ...event(newer), failed_items: [legacy[0], legacy[1], { ...legacy[2], review_item_id: 999 }] })
    } else if (path === '/api/review-runs/81' || path === '/api/review-runs/91') {
      const run = path.endsWith('81') ? older : newer
      if (run === older && pauseOlder) await pending
      const items = run === older ? precise : legacy
      const failed = items.filter(item => !item.pass).length
      await json(route, {
        run, system: systems[0],
        report: { check_results: items, summary: { total: items.length, failed, passed: items.length - failed } },
      })
    } else return false
    return true
  } })

  const main = page.locator('#workspace')
  const target = main.locator('[data-check-item-id="851"]')
  const filter = main.getByRole('textbox', { name: '筛选检查项' })
  const progress = main.getByRole('tab', { name: '交维历程', exact: true })
  async function openCheck(run, reason) {
    const card = main.locator('[data-event="run:' + run + '"]')
    await button(card, '查看检查项').click()
    await page.getByRole('dialog', { name: '检查项明细' }).locator('li').filter({ hasText: reason }).getByRole('button').press('Enter')
    await main.getByRole('tab', { name: '审核报告', selected: true }).waitFor()
  }
  async function expectTarget() {
    await target.locator('button[aria-expanded=true]:focus').waitFor()
    assert.equal(await main.locator('[data-check-item-id="810"]').count(), 0)
    assert.equal(await main.locator('[data-report-key]').count(), 5)
    assert.equal(await main.locator('.round-card[aria-current=step]').getByText('第 1 轮', { exact: true }).count(), 1)
    assert.equal(await filter.inputValue(), '')
    assert.ok(await target.evaluate(el => {
      const box = el.getBoundingClientRect()
      return box.top >= 0 && box.bottom <= innerHeight + 1
    }))
  }

  await button(page, /材料域审核/).click()
  await main.getByRole('combobox', { name: '适用材料域' }).selectOption('S')
  await button(main.locator('[data-progress-row="1"]'), '查看历程').click()
  await openCheck(81, '乙项缺失')
  await expectTarget()
  await saveScreen(page, output, 'milestone-target')
  await page.goBack()
  await main.getByRole('table', { name: '材料域审核' }).waitFor()
  assert.equal(await main.getByRole('combobox', { name: '适用材料域' }).inputValue(), 'S')
  await page.setViewportSize({ width: 375, height: 900 })
  await page.goForward()
  await expectTarget()

  // Filtering and sorting after the jump must not move the expansion to its namesake.
  await filter.fill(name)
  await main.getByRole('combobox', { name: '检查项排序' }).selectOption('desc')
  assert.deepEqual(await main.locator('[data-report-key]').evaluateAll(nodes =>
    nodes.map(node => [node.dataset.reportKey, node.querySelector('button[aria-expanded]').getAttribute('aria-expanded')])),
  [['851', 'true'], ['810', 'false']])
  await saveScreen(page, output, 'milestone-target-375')
  const switchRound = number => main.locator('.round-card').filter({ hasText: '第 ' + number + ' 轮' }).click()
  await switchRound(2)
  await main.getByText('乙项旧记录', { exact: true }).waitFor()
  assert.equal(await main.locator('[data-report-key] button[aria-expanded=true]').count(), 0)
  await switchRound(1)
  await main.locator('[data-check-item-id="810"]').waitFor()
  assert.equal(await target.count(), 0, 'manual round changes must clear old navigation')
  await progress.click()
  await openCheck(91, '乙项旧记录')
  await main.getByText(/本轮有 2 个同名检查项/).waitFor()
  assert.equal(await filter.inputValue(), name)
  assert.equal(await main.locator('[data-report-key]').count(), 2)
  assert.equal(await main.locator('[data-report-key] button[aria-expanded=true]').count(), 0)
  await saveScreen(page, output, 'milestone-target-legacy')
  await progress.click()
  await openCheck(91, '缺少策略')
  await main.getByText(/无法在本轮报告中准确定位/).waitFor()
  assert.equal(await main.locator('[data-report-key] button[aria-expanded=true]').count(), 0)

  // A late report must not leave a pending jump after the reader chooses another round.
  await progress.click()
  pauseOlder = true
  try {
    await Promise.all([page.waitForRequest('**/review-runs/81?*'), openCheck(81, '乙项缺失')])
    await switchRound(2)
  } finally {
    pauseOlder = false
    release()
  }
  await main.getByText('乙项旧记录', { exact: true }).waitFor()
  assert.equal(await main.locator('[data-report-key] button[aria-expanded=true]').count(), 0)
  await switchRound(1)
  await main.locator('[data-check-item-id="810"]').waitFor()
  assert.equal(await target.count(), 0)
  assert.ok(calls.some(call => call.path === '/api/review-runs/81' && call.params.get('view') === 'compact'))
  assert.ok(calls.every(call => call.path !== '/api/review-runs/101'))
  assert.deepEqual(unexpected, [])
}
