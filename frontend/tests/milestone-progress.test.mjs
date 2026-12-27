import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'
import { checkGroups, hasNewerReview, mergeHistory, missingFieldRows, needsProgressUpdate, progressRow, progressRows, roundLabel, summarySections } from '../src/components/views/milestoneData.js'
import { useMilestoneNavigation } from '../src/composables/useMilestoneNavigation.js'

const filters = { keyword: '', status: 'all', task: 'all', domain: 'all' }
const system = {
  id: 12, system_name: '原名', display_name: '别名', review_domains: ['BM', 'OS'], latest_status: 'passed',
  domain_summaries: {
    B: { run_id: 90, run_no: 3, domain_run_no: 2, review_type: 'force_pass', status: 'passed', failed: 3, created_at: '2026-12-03' },
    'S-OS': { run_id: 86, run_no: 2, domain_run_no: 1, status: 'failed', failed: 1, created_at: '2026-12-02' },
  },
  active_task: { id: 99, review_domain: 'B', status: 'queued', updated_at: '2026-12-09' },
  latest_task: { id: 95, review_domain: 'M', status: 'failed', material_domain_action: 'switch_domain', source_review_domain: 'B', updated_at: '2026-12-05' },
}

test('先投影适用域再合并结论，失败切换仅属于任务', () => {
  const row = progressRow(system)
  assert.equal(row.status, 'failed')
  assert.equal(row.failed, 4)
  assert.equal(row.reviewed, '2026-12-03')
  assert.equal(row.updated, '2026-12-09')
  assert.equal(row.single, null)
  assert.deepEqual(row.runs.map(run => run.review_domain), ['B', 'S-OS'])
  assert.equal(row.tasks[1].label, '切换 B 域 → M 域（未生效）')
  const single = progressRow(system, 'B')
  assert.equal(single.status, 'passed')
  assert.equal(single.failed, 3)
  assert.ok(single.manual)
  assert.equal(single.single.run_id, 90)
  assert.equal(roundLabel(single.single), '第 2 轮')
  assert.equal(roundLabel({ run_no: 3 }), '系统第 3 轮')
  const select = patch => progressRows([system], { ...filters, ...patch }).length
  assert.equal(select({ domain: 'M' }), 0)
  assert.equal(select({ keyword: ' 原名 ', task: 'failed' }), 1)
  assert.equal(select({ keyword: '别名', domain: 'B', status: 'passed', task: 'active' }), 1)
  assert.equal(select({ domain: 'B', task: 'failed' }), 0)
  assert.equal(select({ domain: 'S-OS', status: 'failed' }), 1)
})

test('检查项兼容新旧缺失字段结构，分级后不重复列出', () => {
  assert.deepEqual(missingFieldRows({}), [])
  assert.deepEqual(missingFieldRows({ optional_missing_fields: ['接口人'] }), [{ label: '选填缺失', names: ['接口人'] }])
  assert.deepEqual(missingFieldRows({ missing_fields: ['IP'] }), [{ label: '缺失字段', names: ['IP'] }])
  assert.deepEqual(missingFieldRows({
    missing_fields: ['IP', '主机名', '接口人'], critical_missing_fields: ['IP', 'IP'], optional_missing_fields: ['接口人'],
  }), [
    { label: '必填缺失', names: ['IP'] },
    { label: '选填缺失', names: ['接口人'] },
    { label: '缺失字段', names: ['主机名'] },
  ])
})

const sections = ['当前材料：业务交维材料.zip', '已通过项：\n1. 监控服务：预警，需核实。\n2. 巡检服务：通过。', '未通过项：\n2. 资产：未登记。', '整改要求：补登记。']

test('交维说明按服务端四段分区，保留原文、预警和不对应的编号', () => {
  assert.deepEqual(summarySections(sections.join('\n\n').replaceAll('\n', '\r\n')), {
    material: '业务交维材料.zip', passed: '1. 监控服务：预警，需核实。\n2. 巡检服务：通过。',
    failed: '2. 资产：未登记。', actions: '补登记。',
  })
  assert.equal(summarySections(sections.join('\n  \n')).actions, '补登记。')
})

test('缺段、空段、重复或乱序标题和旧版自由文本均退回完整原文', () => {
  for (const text of [
    undefined, null, '', '旧版说明', sections.slice(1).join('\n\n'), sections.toReversed().join('\n\n'),
    sections.join('\n\n') + '整改要求：补充说明', sections.join('\n\n') + '\n\n附注',
    [...sections.slice(0, 3), '整改要求：  '].join('\n\n'),
  ]) assert.equal(summarySections(text), null)
})

test('缺失结论和计数各自未知，零值保留，不读过期系统级状态', () => {
  const zero = { id: 3, review_domains: ['B'], domain_summaries: { B: { status: 'passed', run_id: 32, failed: 0 } } }
  assert.equal(progressRow(zero).failed, 0)
  const partial = { ...zero, review_domains: ['B', 'S'], overall_status: 'passed' }
  assert.equal(progressRow(partial).status, '')
  assert.equal(progressRow(partial).failed, null)
  const noRun = { id: 4, domain_summaries: {}, latest_runs_by_domain: { B: 33 }, latest_status: 'passed' }
  assert.equal(progressRow(noRun).single, null)
  assert.equal(progressRow(noRun).failed, null)
  assert.equal(progressRow({ ...system, review_domains: ['B', 'S', 'S-OS'] }).status, 'failed')
  const legacy = progressRow({ latest_runs_by_domain: { OS: 18 }, domain_statuses: { OS: 'passed' } })
  assert.equal(legacy.single.review_domain, 'S-OS')
  assert.equal(legacy.status, 'passed')
})

test('排序、筛选与翻页使用全部系统，时间相同按 ID 递增', () => {
  const many = Array.from({ length: 1050 }, (_, i) => ({ ...system, id: 1050 - i }))
  many[1].active_task = null
  const rows = progressRows(many, filters)
  assert.equal(rows.length, 1050)
  assert.equal(rows[0].id, 1)
  assert.equal(rows.at(-1).id, 1049)
})

test('进度快照复制展开列表，返回时重新定位系统所在页', async () => {
  const nav = useMilestoneNavigation(ref(null))
  nav.change({ keyword: '原名', pageSize: 10, page: 2 })
  nav.toggle(12)
  nav.mark('report', 'B')
  const snapshot = nav.snapshot()
  assert.deepEqual(snapshot.anchor, { action: 'report', domain: 'B' })
  nav.reset()
  nav.restore(snapshot, { id: 12, ids: [11, 12, 13] })
  assert.deepEqual(nav.state.expanded, [12])
  assert.equal(nav.state.keyword, '原名')
  await nav.locate([{ id: 13 }, { id: 11 }])
  await nextTick()
  assert.equal(nav.state.page, 1)
  assert.equal(nav.pending.value, null)
})

test('跨系统返回时，明细未展开就聚焦对应域格，域缺失时再回到历程', async () => {
  let focused
  const control = (action, domain) => ({
    dataset: { progressId: '13', action, domain },
    getClientRects: () => [{}],
    focus() { focused = [action, domain] },
    scrollIntoView() {},
  })
  const buttons = [control('history'), control('cell', 'S-OS'), control('cell', 'B')]
  const nav = useMilestoneNavigation(ref({ querySelectorAll: () => buttons }))
  nav.toggle(12)
  nav.mark('report', 'B')
  const snapshot = nav.snapshot()
  const restore = async () => {
    nav.restore(snapshot, { id: 13, ids: [12, 13] })
    await nav.locate([{ id: 12 }, { id: 13 }])
  }
  await restore()
  assert.deepEqual(focused, ['cell', 'B'])
  buttons.pop()
  await restore()
  assert.deepEqual(focused, ['history', undefined])
})

test('处理任务转换为审核轮次，删除旧事件并保留同域的其他轮次', () => {
  const task = { event_id: 'task:3', task_id: 3, processing_status: 'running' }
  const before = { event_id: 'run:4', review_run_id: 4, summary_status: 'ready' }
  const update = { event_id: 'run:5', review_run_id: 5, task_id: 3, summary_status: 'generating' }
  assert.deepEqual(mergeHistory([task, before], [update], ['task:3']), [update, before])
  assert.deepEqual(mergeHistory([task, before], [], ['task:3']), [before])
  assert.ok(needsProgressUpdate(task) && needsProgressUpdate(update))
  assert.ok(!needsProgressUpdate(before))
})

test('预警只列一次，同名不同检查项全部保留', () => {
  const warning = { review_status: 'warning', item_name: '同名' }
  const groups = checkGroups({ passed_items: [warning, { item_name: '同名' }], warning_items: [warning] })
  assert.deepEqual(groups.map(group => group.items.length), [0, 1, 1])
})

test('过期事件和孤立任务都不会替代当前轮次', () => {
  const event = { review_domain: 'B', run_no: 3, review_run_id: 90 }
  assert.equal(hasNewerReview(system, [event, { ...event, review_run_id: 89 }, { task_id: 100 }]), false)
  assert.equal(hasNewerReview(system, [{ ...event, run_no: 2, review_run_id: 91 }]), false)
  assert.ok(hasNewerReview(system, [{ ...event, run_no: 4, review_run_id: 91 }]))
  assert.ok(hasNewerReview(system, [{ ...event, review_domain: 'M' }]))
})


test('按域优先使用该域最后结束的任务，失败未形成新轮时刷新状态', () => {
  const previous = { id: 88, review_domain: 'B', status: 'succeeded' }
  const current = { ...system, latest_tasks_by_domain: { B: previous } }
  assert.deepEqual(progressRow(current).tasks.map(task => task.id), [99, 95])
  assert.deepEqual(progressRow(current, 'B').tasks.map(task => task.id), [99, 88])
  assert.equal(hasNewerReview(current, [{ task_id: 99, processing_status: 'failed' }]), true)
  assert.equal(hasNewerReview(current, [{ task_id: 99, processing_status: 'running' }]), true)
  assert.equal(hasNewerReview(current, [{ task_id: 99, processing_status: 'queued' }]), false)
  assert.equal(hasNewerReview(current, [{ task_id: 88, processing_status: 'failed' }]), false)
})
