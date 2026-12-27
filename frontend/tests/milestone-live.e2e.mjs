import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace } from './review-fixture.mjs'

export default async function live(page) {
  const systems = buildSystems(1)
  const system = systems[0]
  const active = { id: 31, status: 'running', review_domain: 'B', updated_at: '2026-12-24T01:00:00Z' }
  const task = { event_id: 'task:31', task_id: 31, system: { id: 1 }, review_domain: 'B', processing_status: 'running' }
  const run = (id, round, failed) => ({
    run_id: id, run_no: round, domain_run_no: round, review_domain: 'B', failed, total: 4,
    created_at: '2026-12-23T01:00:00Z', status: failed ? 'failed' : 'passed',
  })
  const event = run => ({
    event_id: 'run:' + run.run_id, review_run_id: run.run_id, system: { id: 1 }, review_domain: 'B',
    run_no: run.run_no, domain_run_no: run.domain_run_no, event_at: run.created_at, processing_status: 'succeeded',
    review_status: run.status, summary_status: 'ready', summary_text: '已完成第 ' + run.run_no + ' 轮审核。',
  })
  const previous = run(103, 4, 2)
  const latest = run(104, 5, 0)
  system.domain_summaries = { B: run(101, 3, 1) }
  system.active_task = active
  let phase = 'initial'
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path !== '/api/systems/1/milestones') return false
    if (!params.has('event_id')) {
      phase = 'newer'
      Object.assign(system, {
        latest_run_id: 103, run_count: 4, latest_runs_by_domain: { B: 103 },
        previous: [{ id: 101, run_no: 3, system_id: 1, review_domain: 'B', status: 'failed' }],
        domain_summaries: { B: previous },
      })
      await json(route, { items: [task, event(previous)], total: 2, current: task, current_by_domain: { B: task } })
    } else {
      assert.deepEqual(params.getAll('event_id'), ['task:31'])
      phase = 'complete'
      Object.assign(system, {
        latest_run_id: 104, run_count: 5, latest_status: 'passed', latest_runs_by_domain: { B: 104 },
        previous: [{ id: 103, run_no: 4, system_id: 1, review_domain: 'B', status: 'failed' }, ...system.previous],
        domain_summaries: { B: latest }, active_task: null, latest_task: { ...active, status: 'succeeded' },
      })
      await json(route, { items: [{ ...event(latest), task_id: 31 }], removed_event_ids: ['task:31'] })
    }
    return true
  } })
  await button(page, /交维总进度/).click()
  const main = page.locator('#workspace')
  await button(main.locator('[data-progress-row="1"]'), '查看历史').click()
  const panel = main.getByRole('region', { name: '系统交维进度' })
  const summary = panel.getByRole('list', { name: '各域最新有效审核' })
  await panel.locator('[data-event="task:31"]').waitFor()
  await summary.getByText('第 4 轮').waitFor()
  await main.locator('.round-card[aria-current="step"]').getByText('第 4 轮', { exact: true }).waitFor()
  assert.equal(phase, 'newer')
  await summary.getByText('原始未通过 2 / 4').waitFor()
  await panel.locator('[data-event="run:103"]').getByText('当前有效轮次').waitFor()
  await summary.getByText('第 5 轮').waitFor()
  assert.equal(phase, 'complete')
  await summary.getByText('原始未通过 0 / 4').waitFor()
  const card = panel.locator('[data-event="run:104"]')
  await card.getByText('当前有效轮次').waitFor()
  assert.equal(await panel.getByText('当前有效轮次').count(), 1)
  assert.equal(await panel.locator('[data-event="task:31"]').count(), 0)
  assert.equal(await panel.locator('[data-event]').count(), 2)
  await main.locator('.round-card[aria-current="step"]').getByText('第 5 轮', { exact: true }).waitFor()
  assert.ok(calls.filter(call => call.path === '/api/systems/1/runs').length >= 3)
  await button(card, '查看报告').click()
  await main.getByRole('tab', { name: '审核报告', selected: true }).waitFor()
  await main.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.ok(calls.some(call => call.path === '/api/review-runs/104'))
  assert.deepEqual(unexpected, [])
}
