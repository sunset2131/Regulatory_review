import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function workbench(page, prefix, output) {
  const systems = buildSystems(32)
  systems.forEach((s, i) => {
    if (i < 9) Object.assign(s, { overall_status: 'passed', latest_status: 'passed', domain_statuses: { B: 'passed' } })
    else Object.assign(s, { overall_failed: 2, domain_statuses: { B: 'failed' } })
  })
  const current = systems[13]
  Object.assign(current, {
    review_domains: ['B', 'M', 'S'], latest_runs_by_domain: { B: 114, S: 614, M: 514 },
    domain_statuses: { B: 'failed', S: 'failed', M: 'passed' }, run_count: 5,
  })
  let advanced = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path }) {
    if (path === '/api/systems/14/runs') {
      const runs = [
        ...(advanced ? [{ id: 815, run_no: 6, review_domain: 'S', status: 'passed' }] : []),
        { id: 114, run_no: 5, review_domain: 'B', status: 'failed' },
        { id: 614, run_no: 4, review_domain: 'S', status: 'failed' },
        { id: 514, run_no: 3, review_domain: 'M', status: 'passed' },
      ].map(run => ({ ...run, system_id: 14, review_type: 'full' }))
      await json(route, { runs })
    } else if (path === '/api/review-runs/614') {
      const run = { id: 614, run_no: 4, review_domain: 'S', status: 'failed', system_id: 14 }
      const item = { review_item_id: 981, item_name: '补充安全访问策略', score: 10, pass: false, reason: '未提供访问范围', suggestion: '向材料中补充访问范围' }
      await json(route, { run, report: { check_results: [item], summary: { total: 1, passed: 0, failed: 1 } } })
    } else return false
    return true
  } })
  const attention = page.getByRole('table', { name: '待整改系统' })
  const paging = page.getByRole('navigation', { name: '待整改系统分页' })
  const recent = page.getByRole('table', { name: '最近审核的系统' })
  const scope = button(attention, '巡检系统014 S 域 整改清单')
  const back = button(page, '返回审核工作台')
  const activeEntry = (list, id) => page.waitForFunction(({ list, id }) => {
    const target = document.activeElement
    return target.closest('[data-workbench]')?.dataset.workbench === list && target.closest('[data-entry]')?.dataset.entry === String(id)
  }, { list, id })
  await attention.waitFor()
  await button(page.getByRole('region', { name: '审核统计' }), /待整改/).getByText('23', { exact: true }).waitFor()
  assert.match(await attention.innerText(), /巡检系统010/)
  assert.equal(await recent.count(), 0)
  const next = button(paging, '下一页')
  const previous = button(paging, '上一页')
  for (let i = 1; i < 6; i++) await next.press('Enter')
  assert.equal(await next.getAttribute('aria-disabled'), 'true')
  assert.ok(await next.evaluate(el => el === document.activeElement))
  await next.press('Space')
  assert.match(await paging.innerText(), /6 \/ 6/)
  for (let i = 1; i < 6; i++) await previous.press('Space')
  assert.equal(await previous.getAttribute('aria-disabled'), 'true')
  assert.ok(await previous.evaluate(el => el === document.activeElement))
  await next.click()
  await scope.waitFor()
  assert.equal(await attention.getByRole('button', { name: /巡检系统014.*整改清单/ }).count(), 2)
  assert.equal(calls.filter(c => c.path.includes('review-runs/') || c.path.endsWith('/runs')).length, 0)
  await saveScreen(page, output, 'workbench-action')
  await scope.click()
  await page.getByRole('heading', { name: '整改清单' }).waitFor()
  await page.getByText('补充安全访问策略', { exact: true }).first().waitFor()
  assert.deepEqual(calls.filter(c => c.path.includes('/review-runs/')).map(c => c.path), ['/api/review-runs/614'])
  await back.click()
  await activeEntry('attention', 14)
  assert.ok(await scope.evaluate(node => node === document.activeElement), 'return to the selected S domain action')
  await page.goForward()
  await page.getByRole('heading', { name: '整改清单' }).waitFor()
  await page.goBack()
  await activeEntry('attention', 14)
  assert.ok(await scope.evaluate(node => node === document.activeElement), 'keep the same action across repeated back/forward')
  await button(attention, '快览待整改 巡检系统017').click()
  await page.getByText('8/23', { exact: true }).waitFor()
  await button(page, '下一个系统').click()
  await button(page, '进入完整详情').click()
  await page.getByRole('heading', { name: '巡检系统018', level: 1 }).waitFor()
  await page.goBack()
  await activeEntry('attention', 18)
  assert.match(await paging.innerText(), /3 \/ 6/)
  await button(paging, '上一页').click()
  advanced = true
  await scope.click()
  await page.getByText(/该材料域的审核结果已更新/).waitFor()
  assert.equal(await page.getByRole('heading', { name: '整改清单' }).count(), 0)
  await back.click()
  await activeEntry('attention', 14)
  await page.getByRole('tab', { name: /最近审核/ }).click()
  await button(recent, '巡检系统008').click()
  await button(page, '下一系统').click()
  await page.getByRole('heading', { name: '巡检系统009', level: 1 }).waitFor()
  await page.goBack()
  await activeEntry('recent', 9)
  assert.deepEqual(unexpected, [])
}
