import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

const deductions = [
  { dimension: 'compliance', reason: '备份策略清单未单独说明恢复时间和恢复点目标，仅能从演练方案间接了解恢复安排。' },
  { dimension: 'evidence_quality', reason: '恢复演练报告的末页不完整，本次演练的实际恢复时长和数据校验结果无法核实。' },
  { dimension: 'defect_risk', reason: '演练问题分析记录了性能波动，指标仍在服务目标范围内，但未提供问题跟踪与关闭记录。' },
]
const suggestions = [
  '在备份策略清单中补充 RTO、RPO 目标和恢复操作指引，明确各项恢复要求。',
  '补充完整的演练报告，记录实际恢复时长与备份数据校验结果。',
  '跟踪演练中发现的性能波动，记录处理结果，并在下次演练中复核。',
]
const sample = {
  item_name: '业务连续性保障服务',
  reason: '材料包含备份策略清单、两份演练方案及对应的演练报告。清单列出了主机、备份类型、频率、保留时间及存储目录。高可用切换与备份恢复方案均包含演练目标、时间计划、执行步骤和人员分工，报告记录了实施过程、量化验证结果及问题分析。备份策略中尚未明确恢复目标，部分演练记录不完整，未见问题跟踪记录。',
  deductions, suggestions,
  fields: {
    备份策略: '业务数据库每日全量备份，日志每 15 分钟备份一次。备份文件按策略保留 30 天，异地保存一份副本。',
    演练方案: '高可用切换演练、备份恢复演练',
    ...Object.fromEntries(Array.from({ length: 19 }, (_, i) => ['演练记录 ' + (i + 1), '已归档'])),
  },
}

const issue = { field: '恢复目标', issue: '恢复时长超出目标。', evidence: '演练记录-' + 'R'.repeat(96), source: '内部目录/主站记录.pdf' }
const longField = '策略编号-' + 'A'.repeat(112)
const advisory = '请核对演练记录。'
const cases = [
  sample,
  { item_name: '仅扣分', deductions },
  { item_name: '仅建议', suggestions },
  { item_name: '空记录' },
  { item_name: '长短列表', deductions: [...deductions, ...deductions.slice(0, 2)], suggestions: suggestions.slice(0, 1) },
  {
    item_name: '分类与证据', critical_missing_fields: ['恢复时长'], optional_missing_fields: [longField],
    missing_fields: ['恢复时长', longField, '历史字段'],
    critical_semantic_findings: [issue], semantic_findings: [
      issue, { ...issue, source: '备站记录.pdf' }, { ...issue, evidence: '另一次演练耗时 40 分钟。' },
      { field: '备份记录', issue: '缺少执行日期。' },
    ],
  },
  {
    item_name: '工作簿核验', suggestions: [advisory],
    workbook_validation: {
      rules_version: '2026.12', advisories: ['主站', '备站'].map(sheet => ({ sheet, message: advisory, row_number: 3 })),
    },
  },
]

export default async function checkResultLayout(page, prefix, output) {
  const systems = buildSystems(1)
  const items = cases.map((data, i) => ({
    id: i + 1, review_item_id: i + 1, run_id: 101, run_no: 3, review_domain: 'B',
    pass: true, passed: true, review_status: 'passed', score: 98, ...data,
  }))
  const { unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path }) {
    if (path !== '/api/review-runs/101') return false
    const run = { id: 101, run_no: 3, system_id: 1, review_domain: 'B', status: 'passed', average_score: 98,
      total: items.length, passed: items.length, failed: 0 }
    await json(route, { run, system: systems[0], items, report: { check_results: items, summary: run } })
    return true
  } })
  await openSystem(page, systems[0].display_name)
  const row = item => page.locator('[data-check-item-name="' + item.item_name + '"]')
  const result = page.getByRole('dialog', { name: '检查结果' })
  const block = result.locator('.result-details')
  const heading = (scope, name) => scope.getByRole('heading', { name, exact: true })
  const bounds = async loc => {
    await loc.waitFor()
    return loc.boundingBox()
  }
  const fits = async loc => assert.ok(await loc.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '详情不应横向溢出')
  async function view(item) {
    if (await result.isVisible()) {
      await button(result, '关闭').click()
      await result.waitFor({ state: 'hidden' })
    }
    await row(item).getByText(item.item_name, { exact: true }).click()
    await result.getByText(item.item_name, { exact: true }).waitFor()
    await block.waitFor()
    await fits(block)
  }
  async function checkColumns(scope, paired) {
    const first = await bounds(heading(scope, '扣分原因'))
    const second = await bounds(heading(scope, '整改建议'))
    if (paired) {
      assert.ok(Math.abs(first.y - second.y) < 2 && second.x - first.x > 300, '原因和建议应独立分列')
    } else {
      assert.ok(first.y < second.y && Math.abs(first.x - second.x) < 2, '窄容器或条数悬殊时应纵向排列')
    }
    await fits(scope)
  }

  await view(sample)
  await page.mouse.move(0, 0)
  await saveScreen(page, output, 'check-result-balanced')
  await checkColumns(block, true)
  assert.equal(await block.locator('ul > li').count(), deductions.length)
  assert.equal(await block.locator('ol > li').count(), suggestions.length)
  assert.equal(await result.getByText('已命中', { exact: true }).count(), 21)
  const box = await bounds(block)
  const fields = await bounds(heading(result, '提取字段 · 21 / 21 命中'))
  const body = await bounds(result.locator('.modal-body'))
  assert.ok(fields.y >= box.y + box.height && fields.y >= body.y && fields.y + fields.height <= body.y + body.height,
    '提取字段标题应在核对区下方且完全露出')
  const secondValue = await bounds(result.getByText(sample.fields.演练方案))
  assert.ok(secondValue.y + secondValue.height <= body.y + body.height, '相同材料应能在首屏直接读到前两项提取值')
  const advice = await bounds(block.locator('ol'))
  assert.ok((await bounds(heading(block, '缺失字段'))).y >= advice.y + advice.height)
  await page.setViewportSize({ width: 375, height: 812 })
  await checkColumns(block, false)
  await saveScreen(page, output, 'check-result-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })

  for (const [item, list] of [[cases[1], 'ul'], [cases[2], 'ol']]) {
    await view(item)
    assert.ok((await bounds(block.locator(list))).width > box.width * 0.9, '单组内容要占满可用宽度')
  }
  await view(cases[3])
  assert.ok((await bounds(block)).height < 70, '空状态只需一行')
  for (const label of ['扣分原因', '整改建议', '缺失字段']) await heading(block, label).waitFor()
  await view(cases[4])
  await checkColumns(block, false)

  await view(cases[5])
  assert.equal(await block.getByText(issue.issue, { exact: true }).count(), 3)
  assert.equal(await block.getByText(issue.evidence, { exact: true }).count(), 2)
  assert.doesNotMatch(await block.innerText(), /内部目录/)
  assert.equal(await block.getByText('历史字段').getAttribute('data-variant'), 'neutral')
  for (const text of ['关键缺失', '普通缺失', '未分类', '恢复时长', longField, '历史字段', '阻断项',
    '来源 · 备站记录.pdf', '另一次演练耗时 40 分钟。', '缺少执行日期。']) {
    assert.equal(await block.getByText(text, { exact: true }).count(), 1, text)
  }
  await page.setViewportSize({ width: 375, height: 812 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await fits(block)
  await fits(result)
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })

  await view(cases[6])
  assert.equal(await block.getByText(advisory, { exact: true }).count(), 2)
  for (const sheet of ['主站', '备站']) await block.getByText(sheet + ' · 第 3 行').waitFor()
  await block.getByText('请参阅上方工作簿核对明细。').waitFor()
  assert.ok((await bounds(block.locator('ol'))).width > box.width * 0.9)
  await button(result, '关闭').click()
  await result.waitFor({ state: 'hidden' })

  // 宽屏下的行内展开可能受到报告侧栏、分屏或缩放限制。
  await button(row(sample), '展开详情').click()
  const inline = row(sample).locator('.result-details')
  await inline.evaluate(el => { el.style.maxWidth = '540px' })
  await checkColumns(inline, false)
  await button(row(sample), '收起详情').click()
  await inline.waitFor({ state: 'hidden' })
  assert.deepEqual(unexpected, [])
}
