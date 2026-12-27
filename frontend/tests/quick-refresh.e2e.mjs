import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

export default async function quickRefresh(page) {
  const systems = buildSystems(1)
  const system = systems[0]
  const old = { id: 101, system_id: 1, review_domain: 'B', run_no: 3, status: 'failed', review_type: 'full' }
  const latest = { ...old, id: 701, run_no: 4, status: 'passed' }
  let current = old
  let retry = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/systems/1/runs') {
      const runs = current === old ? [old] : [latest, old]
      await json(route, { runs, latest_by_domain: { B: current }, system: { ...system } })
    } else if (path === '/api/systems/1/review-summary') {
      await json(route, { system_id: 1, domains: [current], total: 105, status: current.status, average_score: null })
    } else if (path === '/api/systems/1/review-items') {
      const offset = Number(params.get('offset'))
      if (retry) {
        retry = false
        await json(route, { detail: '读取下一批暂时失败' }, 503)
        return true
      }
      const items = Array.from({ length: offset === 0 ? 100 : 5 }, (_, i) => ({
        id: current.id * 1000 + offset + i, review_item_id: current.id * 1000 + offset + i, run_id: current.id,
        run_no: current.run_no, review_domain: 'B', review_status: current.status,
        item_name: '第' + current.run_no + '轮项目' + (1 + offset + i),
      }))
      // 旧版本只返回每条检查项的 run_id，仍不能混合两个轮次。
      await json(route, { items, total: 105, offset })
    } else if (path.startsWith('/api/review-runs/')) {
      const run = path.endsWith('701') ? latest : old
      const item = { item_name: '仅属于轮次' + run.id, run_id: run.id, pass: run.status === 'passed', review_item_id: run.id + 1000 }
      await json(route, { run, system, report: { check_results: [item], summary: { total: 1, passed: Number(item.pass) } } })
    } else return false
    return true
  } })
  await openSystem(page, system.display_name)
  await page.getByText('仅属于轮次101').waitFor()
  const back = button(page, '返回系统登记簿')
  await back.click()
  const open = button(page.locator('[data-system-id="1"]:visible'), '快览')
  await open.click()
  const quick = page.getByRole('dialog', { name: /快速预览/ })
  await quick.getByText('第3轮项目1', { exact: true }).waitFor()
  const more = button(quick, '加载更多检查项')
  retry = true
  await more.click()
  await quick.getByText('读取下一批暂时失败').waitFor()
  current = latest
  Object.assign(system, {
    latest_run_id: 701, latest_runs_by_domain: { B: 701 }, run_count: 4,
    latest_status: 'passed', overall_status: 'passed', overall_score: null,
  })
  await more.click()
  await quick.getByText(/审核轮次已更新/).waitFor()
  assert.equal(await quick.getByText('第4轮项目105').count(), 0)
  await button(quick, '重新加载').click()
  await quick.locator('header').getByText(/已审核 4 轮/).waitFor()
  assert.doesNotMatch(await quick.locator('header').innerText(), /未通过/)
  await more.click()
  await quick.getByText('第4轮项目105').waitFor()
  assert.equal(await quick.getByText('第3轮项目1', { exact: true }).count(), 0)
  for (const name of ['进入完整详情', /第 4 轮/]) {
    await button(quick, name).click()
    await page.getByText('仅属于轮次701').waitFor()
    assert.ok(!await button(page, '人工确认通过').isVisible())
    await back.click()
    await open.click()
  }
  assert.equal(calls.filter(c => c.path === '/api/review-runs/701').length, 1, 'report for immutable run should remain cached')
  assert.deepEqual(unexpected, [])
}
