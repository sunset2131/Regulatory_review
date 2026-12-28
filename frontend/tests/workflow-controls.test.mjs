import assert from 'node:assert/strict'
import test from 'node:test'
import { rectificationDomains } from '../src/lib/rectificationDomains.js'
import { rectificationContext, rectificationItems, rectificationText, sourceLabel } from '../src/lib/rectification.js'
import { monitorCommand } from '../src/lib/monitorCommand.js'
import { countError } from '../src/lib/workloadInput.js'
import { calculateOsWorkload } from '../src/lib/workload.js'
import { taskTypeText } from '../src/lib/format.js'

test('已有系统完整包仅在明确申请增量时标注策略，旧任务、新系统与补件复审保留原文案', () => {
  assert.equal(taskTypeText('existing_full', true), '已申请智能增量复审')
  for (const value of [undefined, false, 'false']) assert.equal(taskTypeText('existing_full', value), '重新完整审核')
  assert.equal(taskTypeText('new_full', true), '新系统完整审核')
  assert.equal(taskTypeText('recheck', true), '复审未通过项')
})

test('同一业务域里的应用和 OS 分列，按本域最新轮次统计，人工通过只保留原发现', () => {
  const system = { id: 7, latest_runs_by_domain: { B: 3, 'S-OS': 4 } }
  const runs = [
    { id: 1, run_no: 1, status: 'failed', failed: 4, review_domain: 'B' },
    { id: 5, run_no: 5, status: 'failed', failed: 3, review_domain: 'S' },
    { id: 2, run_no: 2, status: 'failed', failed: 7, review_domain: 'S' },
    { id: 3, run_no: 3, status: 'passed', failed: 0, review_domain: 'B' },
    { id: 4, run_no: 4, status: 'passed', review_type: 'force_pass', failed: 6, domain: 'S', review_domain: 'S-OS' },
    { id: 6, run_no: 6, status: 'failed', failed: 1, review_domain: 'M' },
    { id: 7, run_no: 7, status: 'failed', failed: 8, review_domain: 'M', system_id: 8 },
  ]
  assert.deepEqual(rectificationDomains(system, runs).map(row => [row.domain, row.runId, row.failed, row.pendingCount]), [
    ['B', 3, 0, 0], ['M', 6, 1, 1], ['S', 5, 3, 3], ['S-OS', 4, 6, 0],
  ])
})

test('缺少最新轮次或计数时不回退到历史失败，不借用其他域的轮次', () => {
  const system = { id: 4, latest_runs_by_domain: { B: 3, M: 4, S: 3 } }
  const runs = [
    { id: 1, run_no: 1, status: 'failed', failed: 9, review_domain: 'B' },
    { id: 3, run_no: 3, status: 'failed', failed: -1, review_domain: 'S' },
    { id: '4', run_no: 4, status: 'failed', review_domain: 'M' },
  ]
  assert.deepEqual(rectificationDomains(system, runs).map(row => [row.runId, row.failed, row.pendingCount]),
    [[null, null, 0], [4, null, 0], [3, null, 0]])
  assert.deepEqual(rectificationDomains(null, null), [])
})

const check = {
  item_name: '隔离策略', pass: false, score: 51, reason: '甲项未说明',
  fields: { 说明: { source: '内部目录/申请书.pdf', value: '不可复制的字段原文' } },
  review_item_id: 81, inherited_from_run_no: 2,
}
const second = { ...check, review_item_id: 82, reason: '乙项未说明' }
test('保留服务端优先级与次序，同名项只按显式关联或唯一核实的来源定位', () => {
  const report = {
    check_results: [check, second, { ...check, review_item_id: 83, pass: true }],
    rectification_items: [
      { ...second, review_item_id: undefined, priority: 'high' },
      { ...check, priority: 'medium' },
    ],
  }
  const items = rectificationItems(report)
  assert.deepEqual(items.map(item => [item.priority, item.check.review_item_id]), [['high', 82], ['medium', 81]])
  const mismatched = rectificationItems({ ...report, rectification_items: [{ ...check, review_item_id: 83 }] })
  assert.equal(mismatched[0].check, null)
  const conflicting = rectificationItems({ check_results: [check], rectification_items: [{ ...second, review_item_id: undefined }] })
  assert.equal(conflicting[0].check, null)
  const ambiguous = rectificationItems({
    check_results: [check, { ...check, review_item_id: 88 }],
    rectification_items: [{ ...check, review_item_id: undefined }],
  })
  assert.equal(ambiguous[0].check, null)
  assert.match(sourceLabel(ambiguous[0].check), /无法唯一核实来源/)
})

test('整改仅向唯一匹配项补充工作簿与主机关联提示，保留清单原建议', () => {
  const workbook = { rules_version: '1', violations: [{ message: '核对主机' }] }
  const source = { ...check, workbook_validation: workbook, host_check_skipped: true }
  const row = { ...check, suggestion: ['补充主机清单'] }
  const [item] = rectificationItems({ check_results: [source], rectification_items: [row] })
  assert.deepEqual(item.workbook_validation, workbook)
  assert.equal(item.host_check_skipped, true)
  assert.deepEqual(item.suggestions, ['补充主机清单'])
  for (const duplicate of rectificationItems({ check_results: [source], rectification_items: [row, row] })) {
    assert.equal(duplicate.check, null)
    assert.equal(duplicate.workbook_validation, undefined)
    assert.equal(duplicate.host_check_skipped, undefined)
  }
})

test('旧报告没有单独清单时直接使用原检查项，复制只包含选定范围与必要来源', () => {
  const items = rectificationItems({ check_results: [{ ...check, pass: true }, second, check] })
  assert.equal(items.length, 2)
  const context = rectificationContext({ display_name: '巡检系统' }, {
    review_type: 'force_pass', status: 'passed', review_domain: 'S-OS', run_no: 5,
  }, { force_pass_base_run_no: 4 }, false)
  const text = rectificationText(context, [items[0]], '当前筛选 · 高优先级')
  assert.match(text, /巡检系统 · OS纳管 · 第 5 轮 · 历史只读/)
  assert.match(text, /人工确认通过/)
  assert.match(text, /原未通过项来自第 4 轮/)
  assert.match(text, /当前筛选 · 高优先级 · 共 1 项/)
  assert.match(text, /沿用第 2 轮 · 检查项 #82 · 申请书.pdf/)
  assert.doesNotMatch(text, /甲项未说明|不可复制的字段原文|内部目录/)
})

test('同一监控项分环境判断参数，不传播另一个脚本的缺失提示', () => {
  const mount = { name: 'mount_point', placeholder: '__FILL_WINDOWS_MOUNT_POINT__', reason: 'platform_mismatch' }
  const item = {
    readiness: 'template', missing_parameters: [mount],
    commands: {
      bash: { command: 'Bash 示例', readiness: 'ready', missing_parameters: [] },
      powershell: { command: mount.placeholder, readiness: 'template', missing_parameters: [mount] },
    },
  }
  assert.equal(monitorCommand(item, 'bash').ready, true)
  assert.deepEqual(monitorCommand(item, 'bash').parameters, [])
  assert.equal(monitorCommand(item, 'powershell').ready, false)
  assert.deepEqual(monitorCommand(item, 'powershell').parameters, [mount])
  assert.equal(monitorCommand(item, 'missing'), null)
  item.commands.powershell = { command: mount.placeholder + ' __FILL_HOST__ __FILL_HOST__', readiness: 'ready' }
  const legacy = monitorCommand(item, 'powershell')
  assert.equal(legacy.ready, false)
  assert.deepEqual(legacy.parameters.map(param => param.name), ['mount_point', 'host'])
  item.commands.bash.command = '  '
  assert.equal(monitorCommand(item, 'bash'), null)
})

test('仅台套和次数限制非负安全整数，零台和超过 100 台沿用原 OS 公式', () => {
  for (const value of ['', ' ', null, undefined, -1, 1.5, '1.5', '2.0000000000000001', '-1e-400', '9007199254740990.5', true, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(countError(value, '主机数'))
  }
  for (const value of [0, '0', '100', '11.00', 101, Number.MAX_SAFE_INTEGER]) assert.equal(countError(value, '主机数'), '')
  assert.equal(calculateOsWorkload(0).total, 20)
  assert.equal(calculateOsWorkload(100).total, 932)
  assert.equal(calculateOsWorkload(101).total, 941.12)
})
