import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

export default async function taskTerminal(page) {
  const systems = buildSystems(1)
  const running = {
    id: 42, status: 'running', task_type: 'existing_full', system_id: 1,
    created_at: '2026-12-25T12:00:00Z', requested_review_domain: 'B',
    system_display_name: systems[0].display_name,
  }
  const removed = { ...running, id: 43, requested_review_domain: 'M' }
  const result = { ...running, status: 'succeeded', review_run_id: 107, run_no: 4, review_status: 'failed', average_score: 0 }
  const history = { ...result, id: 30, review_run_id: 101, run_no: 3, average_score: 90 }
  let stage = 'start'
  let releaseRecent, releaseDetail
  const recent = new Promise(resolve => { releaseRecent = resolve })
  const detail = new Promise(resolve => { releaseDetail = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/review-tasks/42') {
      await detail
      await json(route, { detail: '暂不可用' }, 503)
    } else if (path === '/api/review-tasks/43') {
      await json(route, { detail: '原材料域已删除' }, 404)
    } else if (path === '/api/review-tasks') {
      const active = params.has('active')
      if (!active && stage === 'focused') await recent
      const queue = stage === 'start' ? [running, removed] : stage === 'stale' ? [removed] : []
      const finished = stage === 'start' ? [history] : [result, history]
      await json(route, { items: active ? queue : [...queue, ...finished] })
    } else return false
    return true
  } })
  const main = page.locator('#workspace')
  const row = id => main.locator('[data-task-id="' + id + '"]')
  const count = path => calls.filter(call => call.path === '/api/' + path).length
  const isRecent = response => new URL(response.url()).searchParams.has('recent')
  const rendered = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await row(42).waitFor()
  await row(43).waitFor()
  await row(30).waitFor()
  await openSystem(page, systems[0].display_name)
  await main.getByRole('heading', { name: systems[0].display_name, exact: true }).waitFor()
  assert.equal(count('systems'), 1, '进入工作台时普通历史记录不应刷新系统')
  const runsBefore = count('systems/1/runs')
  Object.assign(systems[0], {
    display_name: '第四轮巡检', run_count: 4, latest_run_id: 107, latest_runs_by_domain: { B: 107 },
    latest_score: 0, overall_score: 0, previous: [{ id: 101, system_id: 1, run_no: 3, review_domain: 'B', status: 'failed' }],
  })
  // 详情先发出但尚未返回，获焦时读到的近期终态应立刻刷新正在看的系统。
  stage = 'focused'
  const lookup = page.waitForRequest(request => request.url().endsWith('/review-tasks/42'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lookup
  const runsUpdated = page.waitForResponse(response => new URL(response.url()).pathname === '/api/systems/1/runs')
  releaseRecent()
  await runsUpdated
  await main.getByRole('heading', { name: '第四轮巡检', exact: true }).waitFor()
  await main.getByText('第 4 轮', { exact: true }).first().waitFor()
  const deleted = page.waitForResponse(response => response.url().endsWith('/review-tasks/43'))
  releaseDetail()
  await (await deleted).finished()
  await rendered()
  assert.equal(count('auth/session'), 2)
  assert.equal(count('systems'), 2)
  assert.equal(count('systems/1/runs'), runsBefore + 1)

  // 模拟服务端列表快照迟到，再手动刷新，已删除的任务仍不得复活或报错。
  stage = 'stale'
  const entering = page.waitForResponse(isRecent)
  await page.getByRole('navigation').getByRole('button', { name: /^审核任务/ }).first().click()
  await (await entering).finished()
  await row(42).getByText('材料未通过').waitFor()
  await row(42).getByText('0.0 分').waitFor()
  const manual = page.waitForResponse(isRecent)
  await button(main, '刷新任务').click()
  await (await manual).finished()
  await rendered()
  assert.equal(await row(43).count(), 0)
  assert.equal(await main.getByText(/审核任务结果加载失败|暂不可用|原材料域已删除/).count(), 0)
  assert.equal(count('review-tasks/42'), 1)
  assert.equal(count('review-tasks/43'), 1)
  assert.equal(count('systems'), 2)
  assert.deepEqual(unexpected, [])
}
