import assert from 'node:assert/strict'
import { button, buildSystems, json, mockWorkspace, saveScreen } from './review-fixture.mjs'
import { checkText } from './contrast.mjs'

async function fits(locator) {
  assert.ok(await locator.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'horizontal overflow: ' + locator)
}

export default async function quickControls(page, prefix, output) {
  const systems = buildSystems(2)
  Object.assign(systems[0], { review_domains: ['B', 'S'], latest_runs_by_domain: { B: 101, S: 91 }, business_domains: ['B', 'S'] })
  const runs = [
    { id: 101, run_no: 3, review_domain: 'B', status: 'failed', total: 2, passed: 1, average_score: 49.5, warning_count: 1 },
    { id: 91, run_no: 2, review_domain: 'S', status: 'passed', total: 1, passed: 1, average_score: 99 },
    { id: 81, run_no: 1, review_domain: 'B', status: 'passed', total: 1, passed: 1, average_score: 99 },
  ].map(run => ({ ...run, system_id: 1, review_type: 'full' }))
  const validation = {
    rules_version: '2026.12', violations_total: 12,
    violations: Array.from({ length: 10 }, (_, index) => ({
      sheet: '资产清单', row_number: index + 2, source_file: '交维/台账.xlsx', message: '阻断说明 ' + (index + 1),
    })),
    ordinary_missing: { 负责人: { sheet: '应用清单', rows: [5, 7], total: 3 } },
    advisories: [{ sheet: '主机清单', row_number: 31, severity: 'P2', message: '建议复查主机用途' }],
  }
  const checks = ['failed', 'warning', 'passed'].map((status, i) => ({
    id: 311 + i, review_item_id: 311 + i, review_status: status, pass: i !== 0, score: i ? 99 : 0,
    run_id: i === 2 ? 91 : 101, run_no: i === 2 ? 2 : 3, review_domain: i === 2 ? 'S' : 'B',
    item_name: ['工作簿阻断项', '工作簿预警项', '完整检查项'][i],
    ...(i ? {} : { workbook_validation: validation, fields: { 已填行数: 0, 启用: false, 联系人: { found: false } } }),
  }))
  let attempts = 0, unpause
  const delay = new Promise(resolve => { unpause = resolve })
  const { calls, unexpected } = await mockWorkspace(page, {
    systems,
    async intercept(route, { path }) {
      if (path === '/api/systems/1/review-summary') {
        if (++attempts === 1) {
          await delay
          await json(route, { detail: '快览服务暂不可用' }, 503)
        } else {
          await json(route, { system_id: 1, domains: runs.slice(0, 2), status: 'failed', average_score: 66, passed: 2, failed: 1, warning_count: 1, total: 3, coverage_rate: 0.75 })
        }
      } else if (path === '/api/systems/1/review-items') {
        await json(route, { run_ids: [101, 91], items: checks, total: checks.length })
      } else if (path === '/api/systems/1/runs') {
        await json(route, { runs })
      } else if (path.startsWith('/api/review-runs/')) {
        const run = runs.find(r => r.id === Number(path.split('/').pop()))
        if (!run) return false
        const item = { ...checks[run.id === 101 ? 0 : 2], run_id: run.id, run_no: run.run_no, review_domain: run.review_domain, item_name: '轮次明细 ' + run.id }
        const results = run.id === 101 ? [item, checks[1]] : [item]
        await json(route, { run, system: systems[0], report: { check_results: results, summary: { passed: run.passed, total: run.total } } })
      } else return false
      return true
    },
  })
  const press = key => page.keyboard.press(key)
  const quick = page.getByRole('dialog', { name: /快速预览/ })
  const filters = quick.getByRole('group', { name: '快览检查项筛选' })
  await button(page, /系统登记簿/).click()
  await button(page.locator('[data-system-id="1"]:visible'), '快览').click()
  await quick.locator('[data-slot="skeleton"]').first().waitFor()
  unpause()
  await quick.locator('[data-slot="alert"]').getByText('快览服务暂不可用').waitFor()
  await button(quick, '重新加载').click()
  const issues = button(filters, '问题与预警 (2)')
  const all = button(filters, '全部 (3)')
  await issues.waitFor()
  assert.equal(await issues.getAttribute('aria-pressed'), 'true')
  assert.equal(await quick.getByText('完整检查项').count(), 0)
  await issues.press('ArrowRight')
  assert.ok(await all.evaluate(el => el === document.activeElement))
  await press('Enter')
  await quick.getByText('完整检查项').waitFor()
  assert.equal(await all.getAttribute('aria-pressed'), 'true')
  assert.equal(await quick.locator('li[data-slot="card"]').count(), 3)
  await checkText(page, '.quick-drawer-panel [data-slot="toggle-group-item"]')
  await saveScreen(page, output, 'quick-controls')
  await page.setViewportSize({ width: 375, height: 760 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await fits(quick.locator('aside'))
  await fits(quick.getByRole('heading', { name: '巡检系统001' }))
  await fits(quick.locator('header'))
  await fits(filters)
  await saveScreen(page, output, 'quick-controls-375')
  await button(quick, '检查结果').click()
  const fields = page.getByRole('dialog', { name: '检查结果' })
  const groups = fields.getByRole('group', { name: '按工作簿问题类型筛选' })
  const block = button(groups, '阻断 12 条')
  await block.waitFor()
  assert.equal(await block.getAttribute('aria-pressed'), 'true')
  await fields.getByText('本轮报告仅保留 10 条明细。').waitFor()
  assert.equal(await fields.getByText('阻断说明 10').count(), 0)
  await fields.getByText(/台账.xlsx · 资产清单 · 第 2 行/).waitFor()
  await fits(fields.locator('.modal-body'))
  await fits(groups)
  await saveScreen(page, output, 'quick-workbook-375')
  await button(fields, /查看更多/).click()
  await fields.getByText('阻断说明 10').waitFor()
  await block.press('ArrowRight')
  await press('Enter')
  await fields.getByText('请补充「负责人」，共缺失 3 行。').waitFor()
  await fields.getByText(/仅保留 2 行定位/).waitFor()
  await button(groups, '提示 1 条（不扣分）').click()
  await fields.getByText('主机清单 · 第 31 行').waitFor()
  await fields.getByText('建议复查主机用途').waitFor()
  await block.click()
  assert.equal(await fields.getByText('阻断说明 10').count(), 0)
  assert.equal(await fields.locator('[data-slot="badge"]').filter({ hasText: '已命中' }).count(), 2)
  await fields.getByText('缺失', { exact: true }).waitFor()
  await press('Escape')
  assert.equal(calls.filter(call => call.path === '/api/systems/2/review-summary').length, 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await quick.focus()
  await press('ArrowRight')
  await quick.getByText('巡检系统002').waitFor()
  await quick.getByText('网络访问控制').waitFor()
  await quick.focus()
  await press('ArrowLeft')
  await quick.getByText('工作簿阻断项').waitFor()
  await button(quick, '进入完整详情').click()

  const scope = page.getByRole('group', { name: '查看范围' })
  const domain = button(scope, 'B 域')
  await button(scope, '全部域').waitFor()
  await page.getByText('各域最新轮次', { exact: true }).waitFor()
  await saveScreen(page, output, 'quick-controls-aggregate')
  await domain.click()
  await page.getByText('轮次明细 101').waitFor()
  await button(page, /第 1 轮/).click()
  await page.getByText('轮次明细 81').waitFor()
  assert.equal(await button(page, '展开工作簿明细').count(), 0)
  assert.equal(await domain.getAttribute('aria-pressed'), 'true')
  // 重新点当前域，应回到该域最新一轮，不能清空或留在历史报告。
  await domain.click()
  await page.getByText('轮次明细 101').waitFor()
  await button(page, '展开工作簿明细').click()
  await page.getByText('阻断说明 1', { exact: true }).waitFor()
  assert.equal(await domain.getAttribute('aria-pressed'), 'true')
  await button(scope, '全部域').click()
  await page.getByText('各域最新轮次', { exact: true }).waitFor()
  assert.deepEqual(unexpected, [])
}
