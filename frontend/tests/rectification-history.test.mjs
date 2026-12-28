import assert from 'node:assert/strict'
import test from 'node:test'
import { hasHistorySource, historyCheck, matchesHistory } from '../src/lib/rectificationHistory.js'

const run = { id: 25, run_no: 7, system_id: 4, domain: 'S', review_domain: 'S-OS' }
const entry = { run_id: 9, run_no: 3, review_item_id: 43 }
const issue = { id: '25-0', item_name: '访问策略', history: [entry] }
const history = { system_id: 4, run_id: 25, run_no: 7, review_domain: 'S-OS', issues: [issue] }
const previous = { ...run, id: 9, run_no: 3 }
const check = { item_name: '访问策略', review_item_id: 43 }
const detail = { run: previous, report: { check_results: [check] } }

test('跨轮追踪必须匹配系统、材料域和截止轮次，不接受未来事件或冒用当前轮次的记录', () => {
  assert.equal(matchesHistory(history, 4, run), true)
  assert.equal(matchesHistory(history, 3, run), false)
  for (const bad of [{ system_id: 9 }, { run_id: 9 }, { run_no: 5 }, { review_domain: 'S' }, { issues: null }]) {
    assert.equal(matchesHistory({ ...history, ...bad }, 4, run), false)
  }
  for (const bad of [{ run_no: 8 }, { run_no: 7 }, { run_id: 25 }, { run_id: '../' }]) {
    const issues = [{ ...issue, history: [{ ...entry, ...bad }] }]
    assert.equal(matchesHistory({ ...history, issues }, 4, run), false)
  }
})

test('按唯一标识和名称绑定历史证据，用原轮次主键和系统，缺失或重复标识时不猜测', () => {
  for (const review_item_id of [null, '', 0, -1, '43', undefined]) {
    assert.equal(hasHistorySource({ review_item_id }), false)
  }
  assert.deepEqual(historyCheck(detail, history, issue, entry), {
    ...check, system_id: 4, run_id: 9, run_no: 3, review_domain: 'S-OS',
  })
  for (const bad of [{ system_id: 5 }, { id: 25 }, { run_no: 7 }, { review_domain: 'S' }]) {
    assert.equal(historyCheck({ ...detail, run: { ...previous, ...bad } }, history, issue, entry), null)
  }
  for (const check_results of [[], [check, check], [{ ...check, item_name: '策略' }], [{ ...check, review_item_id: 58 }],
    [{ ...check, run_id: 25 }], [{ ...check, system_id: 7 }], [{ ...check, review_domain: 'S' }]]) {
    assert.equal(historyCheck({ ...detail, report: { check_results } }, history, issue, entry), null)
  }
})
