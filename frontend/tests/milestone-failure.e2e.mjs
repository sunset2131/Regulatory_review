import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace } from './review-fixture.mjs'

// No new run exists when processing fails after the user loaded the list.
export default async function milestoneFailure(page) {
  const systems = buildSystems(1)
  const system = systems[0]
  const when = '2026-12-25T03:45:00Z'
  system.domain_summaries = { B: {
    run_id: 101, run_no: 3, review_domain: 'B', domain_run_no: 3,
    status: 'passed', review_type: 'force_pass', failed: 1, total: 5, created_at: when,
  } }
  system.active_task = { id: 21, review_domain: 'B', status: 'running', updated_at: when }
  system.latest_status = 'passed'
  system.latest_review_type = 'force_pass'
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path }) {
    if (path !== '/api/systems/1/milestones') return false
    system.active_task = null
    system.latest_task = { id: 21, review_domain: 'B', status: 'failed', updated_at: when }
    await json(route, { total: 1, items: [{
      event_id: 'task:21', task_id: 21, system_id: 1, processing_status: 'failed',
      review_domain: 'B', error: { message: '文件解析失败' }, event_at: when,
    }] })
    return true
  } })
  const main = page.locator('#workspace')
  const row = main.locator('[data-progress-row="1"]')
  await button(page, /材料域审核/).click()
  await row.getByText('处理中', { exact: true }).waitFor()
  await button(row, '查看历程').click()
  const panel = main.getByRole('region', { name: '系统交维历程' })
  await panel.locator('[data-event="task:21"]').waitFor()
  await panel.locator('span').filter({ hasText: /B 域.*处理失败/ }).first().waitFor()
  await panel.getByRole('list', { name: '各域最新有效审核' }).getByText('人工确认').waitFor()
  assert.equal(calls.filter(call => call.path === '/api/systems').length, 2)
  await page.goBack()
  await row.getByText('处理失败', { exact: true }).waitFor()
  await row.getByText('通过', { exact: true }).waitFor()
  assert.equal(await row.getByText('处理中', { exact: true }).count(), 0)
  assert.deepEqual(unexpected, [])
}
