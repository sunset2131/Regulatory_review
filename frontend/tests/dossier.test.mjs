import assert from 'node:assert/strict'
import test from 'node:test'
import { dossierEvidence, dossierPart, dossierQueue, dossierSources } from '../src/lib/dossier.js'

const system = { id: 3, review_domains: ['B', 'M', 'S-OS'], latest_runs_by_domain: { B: 100, M: 999, 'S-OS': 102 } }
const runs = ['B', 'M', 'S-OS', 'B'].map((review_domain, i) => ({ id: 100 + i, system_id: 3, run_no: i + 1, review_domain }))
const source = { systemId: 3, domain: 'S-OS', run: runs[2] }
const header = { system_id: 3, run_id: 102, run_no: 3, review_domain: 'S-OS' }

test('全部域以映射为准，缺失时不以其他系统或旧轮次替代，单轮仅看当前范围', () => {
  const aggregate = dossierSources({ system, aggregate: true, runs: [...runs, { ...runs[1], id: 999, system_id: 7 }] })
  assert.deepEqual(aggregate.map(row => [row.domain, row.run?.id]), [['B', 100], ['M', undefined], ['S-OS', 102]])
  const single = (scope, runId) => dossierSources({ system, scope, runs, runId })
  assert.deepEqual(single('all', 102), [source])
  assert.equal(single('B', 103)[0].run.id, 103)
  assert.equal(single('S', 102)[0].run, null)
  assert.equal(single('B', 999)[0].run, null)
  assert.deepEqual(single('all', null), [])
})

test('概况、资料和追踪的响应需匹配系统、材料域及轮次，不能接受不完整数据', () => {
  const data = { ...header, overview: [], operations: [], resources: [], documents: [], issues: [] }
  for (const kind of ['summary', 'documents', 'history']) {
    for (const bad of [{ run_id: 103 }, { system_id: 4 }, { review_domain: 'S' }, { run_no: 4 }]) {
      assert.throws(() => dossierPart(kind, { ...data, ...bad }, source), /不符/)
    }
    assert.throws(() => dossierPart(kind, header, source), /不完整/)
  }
  assert.equal(dossierPart('summary', data, source), data)
  assert.throws(() => dossierPart('summary', { ...data, resources: [null] }, source), /不完整/)
})

test('回查只指向指定字段、工作簿或文件，检查项缺标识和仅有审核结论时不打开首个文件', () => {
  const field = { item_name: '交维设备清单', review_item_id: 51, field_name: '系统概述', value: '部署业务网关' }
  const target = { system_id: 3, run_id: 102, item_name: field.item_name, review_item_id: 51 }
  assert.deepEqual(dossierEvidence(source, field), { ...target, initial_field_name: '系统概述' })
  assert.deepEqual(dossierEvidence(source, { ...field, workbook_file: '设备.xlsx' }), { ...target, initial_workbook_file: '设备.xlsx' })
  for (const change of [{ review_item_id: null }, { item_name: '' }, { field_name: null }, { value: null }]) {
    assert.equal(dossierEvidence(source, { ...field, ...change }), null)
  }
  const file = { ...field, material_id: 'mat_target', file_name: '架构.pdf' }
  const documents = [file, { ...file, material_id: 'wrong' }, { ...file, review_item_id: 0 }]
  assert.deepEqual(dossierEvidence(source, file, true), { ...target, initial_material_id: 'mat_target' })
  assert.deepEqual(dossierPart('documents', { ...header, documents }, source), { documents: [file], partial: true })
})

test('预审遗留问题只剔除已修复，待核对、预警保留，人工处置显示最近一次确认', () => {
  const manual = { event: 'manual', run_id: 102, run_no: 3, username: '测试人', reason: '签字确认' }
  const issues = ['manual', 'pending', 'new', 'ongoing', 'fixed'].map(status => ({
    id: status, status, severity: 'warning', history: status === 'manual' ? [{ ...manual, run_id: 100, run_no: 1 }, manual] : [],
  }))
  const result = dossierPart('history', { ...header, issues, truncated: true }, source)
  assert.deepEqual(result.issues.map(row => row.status), ['manual', 'pending', 'new', 'ongoing'])
  assert.equal(result.issues[0].manual, manual)
  assert.equal(result.truncated, true)
})

test('各域档案共用两个请求位，切换后不再发起队列中的请求', async () => {
  const controller = new AbortController()
  const enqueue = dossierQueue(controller.signal)
  const done = []
  for (let i = 0; i < 6; i++) enqueue(() => new Promise(resolve => done.push(resolve)))
  assert.equal(done.length, 2)
  done[1]()
  await Promise.resolve()
  assert.equal(done.length, 3)
  controller.abort()
  done[0]()
  done[2]()
  await Promise.resolve()
  assert.equal(done.length, 3)
})
