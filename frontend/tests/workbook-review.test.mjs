import assert from 'node:assert/strict'
import test from 'node:test'
import axios from 'axios'
import { workbookReviewGroups } from '../src/lib/workbookReview.js'
import { workbookSources } from '../src/lib/workbookSources.js'

test('按完整统计展示分级、冲突行和截断信息，不带出原始值', () => {
  const [blocking, ordinary, advice] = workbookReviewGroups({
    required_failed: 2, violations_total: 91, advisories_total: 10,
    violations: [{
      source_file: '目录/资产.xlsx', sheet: '云主机', row_number: 9, cell: 'B9',
      first_row_number: 2, missing_fields: ['主机名'], message: '请核对同名记录。',
      raw_value: 'secret',
    }],
    ordinary_missing: { '云主机·用途': { sheet: '云主机', rows: [5, 6], total: 99 } },
    advisories: [{ severity: 'P2', message: '请核对。' }, { severity: 'P3', message: '已合并。' }],
  })
  assert.equal(blocking.label, '阻断 91 条')
  assert.equal(blocking.clipped, true)
  assert.deepEqual(blocking.entries[0], {
    location: '资产.xlsx · 云主机 · 第 9 行 · B9',
    message: '请核对同名记录。',
    detail: '涉及字段 · 主机名　首次出现于第 2 行',
  })
  assert.equal(ordinary.label, '普通缺项 1 组')
  assert.match(ordinary.entries[0].message, /用途.*99 行/)
  assert.match(ordinary.entries[0].detail, /5、6 行.*仅保留 2 行定位/)
  assert.equal(advice.label, '提示 10 条')
  assert.equal(advice.clipped, true)
  assert.deepEqual(advice.entries.map((entry) => entry.detail), ['风险提示', '自动处理'])
})

test('历史报告兼容旧统计字段，未记录明细时不臆造结论', () => {
  assert.deepEqual(workbookReviewGroups(null), [])
  assert.deepEqual(workbookReviewGroups({ required_failed: 2 }), [])
  const [group] = workbookReviewGroups({
    total_violations: 70, truncated: true, violations: [{ message: '缺少工作表。' }],
  })
  assert.equal(group.label, '阻断 70 条')
  assert.equal(group.entries[0].location, '')
  assert.equal(group.clipped, true)
  const [legacy] = workbookReviewGroups({ advisories: Array(50).fill({ message: '请核对。' }) })
  assert.equal(legacy.label, '已记录提示 50 条')
})

test('单轮仅提供已就绪或沿用且有源文件的工作簿，排除账号和未知类型', () => {
  const ready = { status: 'ready', source_file: '材料/表.xlsx' }
  const sources = workbookSources({
    review_domain: 'S-OS', review_run_id: 8,
    workbooks: {
      devices: { ...ready, status: 'inherited', source_run_id: 3 },
      assets: { ...ready, status: 'stale' }, k8s: { ...ready, source_file: ' ' },
      interfaces: { ...ready, status: 'failed' }, accounts: ready, unknown: ready,
    },
  })
  assert.deepEqual(sources, [{
    kind: 'devices', key: 'devices-8', runId: 8, domain: 'S-OS', filename: '表.xlsx',
    sourceRunId: 3, inherited: true,
  }])
})

test('合并数据按具体域选择查看轮次，缺少轮次或域时禁止下载', () => {
  const source = { status: 'ready', source_file: '资产.xlsx', review_domain: 'B' }
  const sources = workbookSources({
    review_domain: 'all',
    workbooks: {
      assets: { sources: [
        { ...source, review_run_id: 5 },
        { ...source, review_run_id: 6, review_domain: 'M' },
        { ...source, review_run_id: 7, review_domain: null },
        source,
      ] },
      k8s: source,
    },
  })
  assert.deepEqual(sources.map((item) => [item.key, item.domain]), [['assets-5', 'B'], ['assets-6', 'M']])
})

test('下载请求绑定系统和轮次，支持中文文件名及取消', async () => {
  const controller = new AbortController()
  const blob = new Blob(['fixture'])
  axios.defaults.adapter = async (config) => {
    assert.equal(config.method, 'get')
    assert.equal(config.baseURL + config.url, '/api/systems/3/runs/4/extractions/source/k8s.xlsx')
    assert.equal(config.responseType, 'blob')
    assert.equal(config.signal, controller.signal)
    return { data: blob, headers: { 'content-disposition': "attachment; filename*=UTF-8''%E8%A1%A8.xlsx" } }
  }
  const { downloadSourceWorkbook } = await import('../src/api/index.js')
  const request = () => downloadSourceWorkbook(3, 4, 'k8s', controller.signal)
  assert.deepEqual(await request(), { blob, filename: '表.xlsx' })
  controller.abort()
  await assert.rejects(request(), axios.isCancel)
})
