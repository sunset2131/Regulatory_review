import test from 'node:test'
import assert from 'node:assert/strict'
import { sameReviewSnapshot } from '../src/lib/reviewSnapshot.js'

const summary = { system_id: 1, domains: [{ id: 111 }, { id: 92 }] }

test('分页按全部材料域的轮次集合核对，结果为空或仅一个域命中也能发现换轮', () => {
  const page = { system_id: 1, items: [{ run_id: 111 }], run_ids: [92, 111] }
  assert.equal(sameReviewSnapshot(summary, page), true)
  assert.equal(sameReviewSnapshot(summary, { ...page, items: [] }), true)
  for (const run_ids of [[93, 111], [111], [92, 111, 110], [92, 92]]) {
    assert.equal(sameReviewSnapshot(summary, { ...page, run_ids }), false)
    assert.equal(sameReviewSnapshot(summary, { ...page, run_ids, items: [] }), false)
  }
  assert.equal(sameReviewSnapshot(summary, { ...page, system_id: 2 }), false)
  assert.equal(sameReviewSnapshot(summary, { ...page, items: [{ run_id: 91 }] }), false)
})

test('旧服务未回传轮次集合时核对检查项归属，沿用的证据来源不参与', () => {
  assert.equal(sameReviewSnapshot(summary, { items: [{ run_id: 92, evidence_run_id: 6 }] }), true)
  assert.equal(sameReviewSnapshot(summary, { items: [{ run_id: 100 }, { run_id: 111 }] }), false)
  assert.equal(sameReviewSnapshot(summary, { items: [{ review_item_id: 92 }] }), false)
  assert.equal(sameReviewSnapshot({ domains: [] }, { items: [], run_ids: [] }), true)
})
