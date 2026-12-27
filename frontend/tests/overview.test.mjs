import assert from 'node:assert/strict'
import test from 'node:test'
import { domainPassRates, failedDomains, workbenchSizes, workbenchSystems } from '../src/components/overview/workbench.js'
import { taskProgress } from '../src/lib/format.js'
import { systemOverview, taskPreview } from '../src/components/overview/overviewData.js'

test('首页仅显示最近八个已审核系统，统计仍覆盖整份登记簿', () => {
  const systems = Array.from({ length: 104 }, (_, id) => ({
    id, run_count: 3, latest_score: 90, latest_status: 'passed',
  }))
  systems[103] = {
    ...systems[103], review_domains: ['B', 'M'], overall_score: 0, overall_status: 'failed',
  }
  systems.push({ id: 104, run_count: 0, latest_status: null, latest_score: null })
  const stats = systemOverview(systems)
  assert.equal(stats.total, 105)
  assert.equal(stats.passed, 103)
  assert.equal(stats.failed, 1)
  assert.equal(stats.scored, 104)
  assert.equal(stats.avgScore, '89.1')
  assert.deepEqual(workbenchSystems(systems).recent.slice(0, workbenchSizes.recent), systems.slice(0, 8))
  assert.equal(systems.length, 105)
})

test('无轮次、未知状态及缺分不虚构审核结果', () => {
  const reviewed = { id: 1, latest_run_id: 41, latest_status: null }
  const stats = systemOverview([reviewed, { id: 2, run_count: 0 }])
  assert.equal(stats.passed, 0)
  assert.equal(stats.failed, 0)
  assert.equal(stats.avgScore, '—')
  assert.equal(stats.scored, 0)
  assert.deepEqual(workbenchSystems([reviewed, { id: 2, run_count: 0 }]).recent, [reviewed])
  assert.deepEqual(workbenchSystems([]).recent, [])
})

test('待整改按未通过项数、审核时间、登记簿顺序排列，未知数排最后', () => {
  const systems = [null, 0, 1, 1, 1, '4', -1, ''].map((overall_failed, id) => ({
    id, overall_failed, overall_status: 'failed', latest_review_at: id === 3 ? '2026-12-12' : '2026-12-10',
  }))
  const { attention, recent } = workbenchSystems(systems)
  assert.deepEqual(attention.map(s => s.id), [5, 3, 2, 4, 1, 0, 6, 7])
  assert.deepEqual(recent.map(s => s.id), [3, 0, 1, 2, 4, 5, 6, 7])
})

test('域统计仅使用明确的域结论，区分 S 和 OS，同一系统每域只计一次', () => {
  const system = {
    id: 1, domain_statuses: { B: 'passed', S: 'failed', M: 'unknown' },
    domain_summaries: { B: { status: 'passed' }, 'S-OS': { status: 'failed', run_id: 7 } },
    latest_runs_by_domain: { S: 3 },
  }
  assert.deepEqual(failedDomains(system), [{ domain: 'S', runId: 3 }, { domain: 'S-OS', runId: 7 }])
  assert.deepEqual(domainPassRates([system, system, { id: 2, domain_statuses: { B: 'failed', S: 'passed' } }]), [
    { domain: 'B', passed: 1, total: 2 },
    { domain: 'S', passed: 1, total: 2 },
    { domain: 'S-OS', passed: 0, total: 1 },
  ])
  assert.deepEqual(domainPassRates([{ id: 3, overall_status: 'passed', domain: 'B' }]), [])
})

test('任务按 ID 去重，执行失败与材料未通过分开，运行中优先于排队', () => {
  const running = { id: 3, status: 'running' }
  const queued = { id: 5, status: 'queued' }
  const rejected = { id: 4, status: 'succeeded', review_status: 'failed' }
  const failed = { id: 2, status: 'failed' }
  const active = [queued, running, queued]
  const recent = [queued, rejected, running, failed, rejected]
  assert.deepEqual(taskPreview(active, recent), { active: [running, queued], finished: [rejected] })
  assert.deepEqual(taskPreview(active, [{ ...running, status: 'failed' }]), {
    active: [queued], finished: [{ ...running, status: 'failed' }],
  })
  assert.equal(active[0], queued)
})

test('长队列保留最新结果的位置，旧失败不再优先于较新的完成记录', () => {
  const active = Array.from({ length: 7 }, (_, id) => ({ id: id + 1, status: 'queued' }))
  const failed = { id: 55, status: 'failed' }
  const rejected = { id: 56, status: 'succeeded', review_status: 'failed' }
  assert.deepEqual(taskPreview(active, [rejected, ...active, failed]), {
    active: active.slice(0, 2), finished: [rejected],
  })
  assert.deepEqual(taskPreview(active, []), { active: active.slice(0, 3), finished: [] })
})

test('只看按创建时间最新的 20 条，较早任务迟到的完成事件不会顶掉近期任务', () => {
  const recent = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1, created_at: '2026-12-12T09:30:00', status: 'succeeded',
  }))
  const old = { id: 21, status: 'failed', created_at: '2026-12-11T09:30:00', finished_at: '2026-12-13T10:00:00' }
  assert.deepEqual(taskPreview([], [old, ...recent]).finished.map(t => t.id), [20, 19, 18])
  const latest = { ...old, created_at: '2026-12-12T10:30:00' }
  assert.equal(taskPreview([], [...recent, latest]).finished[0], latest)
})


test('文件和检查项分别展示实际计数，缺失或矛盾的值不推算', () => {
  const task = { status: 'running', total_files: 3, completed_files: 0, total_items: 8, completed_items: 7 }
  assert.equal(taskProgress(task).counts, '0/3 个文件 · 7/8 个检查项')
  for (const completed_files of [null, undefined, -1, 4, 0.1, false, '']) {
    assert.equal(taskProgress({ ...task, completed_files }).counts, '7/8 个检查项')
  }
  assert.equal(taskProgress({ ...task, total_files: 0, total_items: null }).counts, '')
  assert.equal(taskProgress({ ...task, status: 'failed' }), null)
})
