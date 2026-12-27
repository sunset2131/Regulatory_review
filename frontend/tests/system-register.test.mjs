import test from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { useSystemRegister, nextRegisterSort } from '../src/composables/useSystemRegister.js'

const makeSystems = (count = 105) => Array.from({ length: count }, (_, index) => ({
  id: index + 1, system_name: '巡检系统' + (index + 1), latest_review_at: '2026-10-03T01:00:00',
  latest_status: 'passed', latest_score: 95, run_count: index + 1, review_domains: ['B'],
}))
const ids = rows => rows.value.map(system => system.id)

test('登记簿先全量排序后分页，输入数组不变，切换容量和筛选回到首页', () => {
  const systems = ref(makeSystems().reverse())
  const { state, rows, total, ordered, change, locate } = useSystemRegister(systems)
  assert.equal(state.value.pageSize, 20)
  assert.equal(total.value, 105)
  assert.equal(ordered.value.length, 105)
  assert.equal(rows.value.length, 20)
  assert.equal(rows.value[0].id, 1)
  assert.equal(systems.value[0].id, 105)
  change({ page: 6 })
  assert.deepEqual(ids(rows), [101, 102, 103, 104, 105])
  change({ pageSize: 10 })
  assert.equal(state.value.page, 1)
  assert.equal(rows.value.length, 10)
  assert.ok(locate(101))
  assert.equal(state.value.page, 11)
  change({ query: '  巡检系统10 ' })
  assert.equal(state.value.page, 1)
  assert.deepEqual(ids(rows), [10, 100, 101, 102, 103, 104, 105])
  assert.equal(locate(1), false)
  change({ pageSize: 12 })
  assert.equal(state.value.pageSize, 10)
})

test('容量、排序、关键词可在内存恢复，预设保留容量且清除旧条件', () => {
  const systems = ref(makeSystems())
  const { state, rows, change, restore, applyPreset, locate } = useSystemRegister(systems)
  change({ query: '巡检', domain: 'B', status: 'passed', sortBy: 'runs', sortDir: 'desc', pageSize: 50 })
  change({ page: 2 })
  const snapshot = { ...state.value }
  applyPreset({ status: 'failed' })
  assert.equal(state.value.pageSize, 50)
  assert.equal(state.value.page, 1)
  assert.equal(state.value.query, '')
  assert.equal(state.value.domain, 'all')
  assert.equal(state.value.sortBy, 'latest')
  assert.equal(rows.value.length, 0)
  restore(snapshot)
  assert.deepEqual(state.value, snapshot)
  assert.equal(rows.value[0].id, 55)
  assert.equal(locate(3), true)
  assert.equal(state.value.page, 3)
  assert.equal(snapshot.page, 2)
  applyPreset({})
  assert.equal(state.value.status, 'all')
  assert.equal(state.value.pageSize, 50)
  assert.equal(rows.value[0].id, 1)
})

test('刷新收缩无效页，删除与新增后按 ID 重新定位', () => {
  const systems = ref(makeSystems())
  const { state, rows, total, change, locate } = useSystemRegister(systems)
  change({ page: 6 })
  systems.value = systems.value.slice(0, 99)
  assert.equal(state.value.page, 5)
  assert.equal(rows.value.length, 19)
  systems.value = systems.value.slice(19)
  assert.ok(locate(21))
  assert.equal(state.value.page, 1)
  systems.value = makeSystems()
  assert.ok(locate(21))
  assert.equal(state.value.page, 2)
  systems.value = []
  assert.equal(state.value.page, 1)
  assert.equal(total.value, 0)
  assert.equal(locate(21), false)
})

test('先恢复页码再加载列表，空响应也应结束等待并收缩到首页', () => {
  const systems = ref([])
  const { state, rows, restore } = useSystemRegister(systems)
  restore({ page: 5, pageSize: 20 })
  assert.equal(state.value.page, 5)
  systems.value = []
  assert.equal(state.value.page, 1)
  restore({ page: 8, pageSize: 20 })
  systems.value = makeSystems()
  assert.equal(state.value.page, 6)
  assert.deepEqual(ids(rows), [101, 102, 103, 104, 105])
})

test('均分有升降序，缺分固定最后，真零和整体分数优先，时间无效固定最后', () => {
  const systems = ref([
    { id: 5, latest_score: null, latest_review_at: 'bad' },
    { id: 2, latest_score: 81, latest_review_at: '2026-11-01', updated_at: '2026-11-02' },
    { id: 4, latest_score: 81, latest_review_at: '2026-11-03' },
    { id: 3, latest_score: 81, latest_review_at: '2026-11-01', updated_at: '2026-11-04' },
    { id: 1, latest_score: 94, overall_score: 0, latest_review_at: null },
  ])
  const { rows, state, change } = useSystemRegister(systems)
  assert.deepEqual(ids(rows), [4, 3, 2, 1, 5])
  change(nextRegisterSort(state.value, 'score'))
  assert.deepEqual(ids(rows), [1, 4, 3, 2, 5])
  change(nextRegisterSort(state.value, 'score'))
  assert.deepEqual(ids(rows), [4, 3, 2, 1, 5])
  assert.equal(state.value.sortDir, 'desc')
  change(nextRegisterSort(state.value, 'score'))
  assert.equal(state.value.sortBy, 'latest')
  change(nextRegisterSort(state.value, 'latest'))
  assert.deepEqual(ids(rows), [3, 2, 4, 1, 5])
  change({ scoreBand: 'low' })
  assert.deepEqual(ids(rows), [1])
})

test('多域和旧字段能同时按业务域、材料域、类型、结论和别名筛选', () => {
  const systems = ref([
    { id: 1, review_domains: ['B', 'S-OS'], latest_status: 'passed', overall_status: 'failed', display_name: '网关 APP' },
    { id: 2, review_domain: 'OS', latest_status: 'passed' },
    { id: 3, review_domain: 'BM', domain: 'B', system_type: '应用系统', latest_status: 'failed' },
    { id: 4, business_domains: ['B', 'S'], review_domains: ['B', 'S'], system_types: ['应用系统'], latest_status: null },
  ])
  const { rows, change, applyPreset } = useSystemRegister(systems)
  change({ domain: 'S' })
  assert.deepEqual(ids(rows), [1, 2, 4])
  change({ type: 'OS纳管' })
  assert.deepEqual(ids(rows), [1, 2])
  change({ status: 'failed', reviewDomain: 'S-OS', query: 'app' })
  assert.deepEqual(ids(rows), [1])
  applyPreset({ domain: 'B', type: '应用系统', status: 'failed' })
  assert.deepEqual(ids(rows), [1, 3])
  applyPreset({ reviewDomain: 'S' })
  assert.deepEqual(ids(rows), [4])
})
