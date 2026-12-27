import assert from 'node:assert/strict'
import test from 'node:test'
import { scoreTrendSeries } from '../src/lib/format.js'
import { scoreAxis, scoreChange } from '../src/lib/scoreTrend.js'

const points = (...scores) => scores.map(value => ({ value }))

test('均分图的显式刻度覆盖全部有效分数，分数接近时至少保留十分范围', () => {
  assert.deepEqual(scoreAxis(points(94.7, 96.1, 97.5)), [100, 95, 90])
  assert.deepEqual(scoreAxis(points(0, 100)), [100, 50, 0])
  for (let lo = 0; lo <= 100; lo++) {
    for (let hi = lo; hi <= 100; hi++) {
      const [top, mid, bottom] = scoreAxis(points(lo, hi))
      assert.ok(top <= 100 && top >= hi && bottom >= 0 && bottom <= lo)
      assert.equal(top - mid, mid - bottom)
      assert.ok(top - bottom >= 10)
    }
  }
})

test('分差与页面显示的一位小数一致，持平不产生负零', () => {
  assert.equal(scoreChange(points(94.74, 94.76)), 0.1)
  assert.equal(scoreChange(points(95.83, 95.79)), 0)
  assert.equal(scoreChange(points(100, 0)), -100)
  assert.equal(scoreChange(points(0)), null)
})

test('末轮和中间轮缺分时仅比较同域最后两次有分轮次', () => {
  const rounds = [70, null, '73.7', null].map((average_score, i) => ({
    review_domain: 'M', domain_run_no: i + 1, run_no: i + 6, average_score,
  }))
  const [series] = scoreTrendSeries([...rounds.reverse(), { review_domain: 'S', average_score: 87 }], 'M')
  assert.deepEqual(series.points.map(p => p.round), [1, 3])
  assert.equal(scoreChange(series.points), 3.7)
})
