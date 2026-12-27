import assert from 'node:assert/strict'
import test from 'node:test'
import * as scores from '../src/lib/format.js'

const missing = [null, undefined, '', '  \t', NaN, Infinity, -Infinity, 'Infinity', '未评分', false, true, [], [90]]

test('缺分显示破折号，有限数值字符串和真零分保留', () => {
  for (const value of missing) assert.equal(scores.formatScore(value), '—')
  for (const value of missing) assert.equal(scores.scoreValue(value), null)
  assert.equal(scores.scoreValue(' 85.25 '), 85.25)
  assert.equal(scores.formatScore(' 85.25 ', 2), '85.25')
  assert.equal(scores.formatScore(0), '0.0')
  assert.equal(scores.formatScore('0', 0), '0')
})

test('概览按完整系统集合求均分，超过八条、换序或超过一页均不截断', () => {
  const systems = Array.from({ length: 8 }, () => ({ overall_score: 90 }))
  systems.push({ overall_score: 45 })
  assert.deepEqual(scores.systemScoreStats(systems), { count: 9, average: 85 })
  assert.deepEqual(scores.systemScoreStats([...systems].reverse()), { count: 9, average: 85 })
  assert.deepEqual(scores.systemScoreStats([...systems, ...systems, ...systems]), { count: 27, average: 85 })
})

test('多域系统只计一次，优先使用整体分，缺失时兼容最新一轮分数', () => {
  const multi = { review_domains: ['B', 'S'], overall_score: '90', latest_score: 65 }
  assert.equal(scores.overallScore(multi), 90)
  assert.equal(scores.overallScore({ overall_score: 0, latest_score: 100 }), 0)
  assert.equal(scores.overallScore({ latest_score: '0' }), 0)
  assert.equal(scores.overallScore({ overall_score: null, latest_score: 75 }), 75)
  assert.deepEqual(scores.systemScoreStats([multi, { latest_score: 0 }]), { count: 2, average: 45 })
})

test('缺分不进分母，全部缺分或空集合均无平均分', () => {
  const unscored = missing.map((overall_score) => ({ overall_score, latest_score: null }))
  assert.deepEqual(scores.systemScoreStats([{ overall_score: 90 }, ...unscored]), { count: 1, average: 90 })
  for (const systems of [[], unscored]) {
    const { count, average } = scores.systemScoreStats(systems)
    assert.equal(count, 0)
    assert.equal(scores.formatScore(average), '—')
  }
})

test('登记簿升降序都把缺分放在最后，并保持缺分记录的相对顺序', () => {
  const systems = [{}, { overall_score: '90' }, { overall_score: ' ' }, { latest_score: 0 }, { overall_score: 80 }]
  function sorted(direction) {
    return [...systems].sort((a, b) => scores.compareScores(scores.overallScore(a), scores.overallScore(b), direction))
  }
  assert.deepEqual(sorted('asc'), [systems[3], systems[4], systems[1], systems[0], systems[2]])
  assert.deepEqual(sorted('desc'), [systems[1], systems[4], systems[3], systems[0], systems[2]])
})

test('登记簿按 80 和 90 分分段，缺分只在不限分数时保留', () => {
  const systems = [null, ' ', 0, 79.99, '80', 89.99, 90, 100].map((overall_score) => ({ overall_score }))
  const bandScores = (band) => systems.filter((s) => scores.matchesScoreBand(s, band)).map(scores.overallScore)
  assert.deepEqual(bandScores('low'), [0, 79.99])
  assert.deepEqual(bandScores('mid'), [80, 89.99])
  assert.deepEqual(bandScores('high'), [90, 100])
  assert.equal(bandScores('all').length, systems.length)
})

test('单域和汇总趋势跳过缺分轮次，保留域内轮次号、真实 0 分和材料域边界', () => {
  const rounds = [
    { review_domain: 'S-OS', domain: 'S', run_no: 6, domain_run_no: 3, average_score: '88' },
    { review_domain: 'S-OS', run_no: 5, domain_run_no: 2, average_score: null },
    { domain: 'B', run_no: 4, average_score: '  ' },
    { domain: 'S', run_no: 3, average_score: 91 },
    { domain: 'S', run_no: 2, average_score: Infinity },
    { review_domain: 'S-OS', run_no: 1, domain_run_no: 1, average_score: 0 },
  ]
  const series = scores.scoreTrendSeries(rounds, 'all')
  assert.deepEqual(series.map((s) => s.domain), ['S', 'S-OS'])
  assert.deepEqual(series[0].points.map((p) => p.label), ['第 3 轮'])
  assert.deepEqual(series[1].points.map((p) => [p.label, p.value, p.display]), [
    ['第 1 轮', 0, '分数 0.0'],
    ['第 3 轮', 88, '分数 88.0'],
  ])
  assert.deepEqual(scores.scoreTrendSeries(rounds, 'S-OS'), [series[1]])
  assert.deepEqual(scores.scoreTrendSeries(rounds, 'B'), [])
})
