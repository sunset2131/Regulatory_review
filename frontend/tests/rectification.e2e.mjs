import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function rectification(page, prefix, output) {
  const systems = buildSystems(1)
  const system = Object.assign(systems[0], {
    run_count: 6, latest_run_id: 106, review_domains: ['B', 'M', 'S', 'S-OS'],
    latest_runs_by_domain: { B: 106, M: 103, S: 105, 'S-OS': 104 },
    domain_statuses: { B: 'failed', M: 'passed', S: 'failed', 'S-OS': 'passed' },
  })
  const runs = [
    [6, 'B', 'failed', 3], [5, 'S', 'failed', 1], [4, 'S-OS', 'passed', 2, 'force_pass'],
    [3, 'M', 'passed', 0], [2, 'M', 'failed', 7], [1, 'S', 'failed', 2],
  ].map(([run_no, review_domain, status, failed, review_type = 'full']) => ({
    id: 100 + run_no, system_id: 1, run_no, review_domain, status, review_type, failed,
    total: Math.max(3, failed), passed: Math.max(3 - failed, 0), reviewed_at: '2026-12-12T08:30:00',
  }))
  const domains = runs.slice(0, 4)
  const aggregateItems = domains.flatMap(run => Array.from({ length: run.total }, (_, index) => ({
    review_item_id: run.id * 10 + index, run_id: run.id, run_no: run.run_no, review_domain: run.review_domain,
    item_name: '汇总检查项 ' + index, pass: index >= run.failed, review_status: index >= run.failed ? 'passed' : 'failed',
  })))
  let retry = true
  const { unexpected, calls } = await mockWorkspace(page, { prefix, systems, async intercept(route, { path }) {
    if (path === '/api/systems/1/runs') {
      await json(route, { system, runs })
      return true
    }
    if (path === '/api/systems/1/review-summary') {
      await json(route, { system_id: 1, domains, total: 12, passed: 6, failed: 6, status: 'failed', average_score: 75 })
      return true
    }
    if (path === '/api/systems/1/review-items') {
      await json(route, { system_id: 1, run_ids: domains.map(run => run.id), items: aggregateItems, total: aggregateItems.length })
      return true
    }
    const resource = path.match(/^\/api\/review-runs\/106\/items\/(86|87)\/(evidence|materials)$/)
    if (resource) {
      await json(route, { run_id: 106, item_id: Number(resource[1]), materials: [], evidences: [] })
      return true
    }
    const run = runs.find(row => path === '/api/review-runs/' + row.id)
    if (!run) return false
    if (run.id === 105 && retry) {
      retry = false
      await json(route, { detail: '本轮清单读取失败' }, 503)
      return true
    }
    const checks = Array.from({ length: run.id === 102 ? 0 : run.failed }, (_, i) => ({
      review_item_id: 86 + i, item_name: i === 2 ? '接口文档' : '访问策略', pass: false,
      score: 63, reason: run.id === 101 ? '旧数据' : ['甲项缺失', '乙项缺失', '丙项缺失'][i],
      fields: { 依据: { source: '测试目录/' + (i + 1) + '.pdf', value: '字段原文' } },
      workbook_validation: i === 0 ? { rules_version: 'v1', violations: [{ sheet: '主机表', message: '核对甲项缺失' }] } : undefined,
    }))
    const report = {
      check_results: checks, summary: { total: run.total, failed: run.failed, passed: run.passed },
      // 保留服务端的优先级与顺序，模拟没有关联 ID 的旧整改清单。
      rectification_items: checks.map((item, i) => ({
        item_name: item.item_name, score: item.score, reason: item.reason,
        priority: i === 1 ? 'high' : 'medium',
        deductions: [{ dimension: 'compliance', reason: '尚未明确访问范围。' }],
        suggestions: i === 1 ? ['核对访问范围', '更新巡检记录', '补充审核说明', '归档复核依据'] : ['核对' + item.reason],
      })).reverse(),
    }
    await json(route, { system, run, report })
    return true
  } })
  const main = page.locator('#workspace')
  const panel = main.getByRole('tabpanel')
  const domain = code => panel.locator('[data-review-domain="' + code + '"]')
  const open = code => button(domain(code), /查看清单/).press('Enter')
  const back = () => button(main, '回到全部域汇总').click()
  const tab = main.getByRole('tab', { name: /整改清单/ })
  const rows = panel.locator('[data-rectification-key]')
  const recheck = button(panel, /发起本轮复审/)
  const widthOk = () => main.evaluate(node => node.scrollWidth <= node.clientWidth + 1)

  await button(page, /系统登记簿/).click()
  await button(main.locator('tr[data-system-id="1"]'), '去整改').click()
  await domain('S-OS').getByText('原未通过 2 项').waitFor()
  await domain('B').getByText('待整改 3 项').waitFor()
  await domain('S').getByText('待整改 1 项').waitFor()
  await domain('M').getByText('未通过 0 项').waitFor()
  // 页头保留人工确认前的原始发现，页签和清单只统计尚待整改的 4 项。
  await main.locator('dl dd').filter({ hasText: /6\s*\/\s*6/ }).waitFor()
  await main.locator('dl dd').filter({ hasText: '4 个' }).waitFor()
  assert.match(await tab.innerText(), /4/)
  assert.ok(calls.every(call => !call.path.startsWith('/api/review-runs/')))
  await saveScreen(page, output, 'rectification-domains')
  await open('B')
  await rows.nth(2).waitFor()
  assert.match(await tab.innerText(), /3/)
  const details = rows.locator('.result-details')
  assert.equal(await details.count(), 3)
  const compare = async (index, paired) => {
    const bounds = name => details.nth(index).getByRole('heading', { name, exact: true }).boundingBox()
    const [reasons, suggestions, missing] = await Promise.all(['扣分原因', '整改建议', '缺失字段'].map(bounds))
    if (paired) assert.ok(Math.abs(reasons.y - suggestions.y) < 1 && reasons.x < suggestions.x)
    else assert.ok(reasons.y < suggestions.y && Math.abs(reasons.x - suggestions.x) < 1)
    assert.ok(missing.y > suggestions.y)
  }
  await compare(0, true)
  await compare(1, false)
  await details.last().getByRole('heading', { name: '工作簿核对' }).waitFor()
  assert.equal(await details.last().getByText('核对甲项缺失', { exact: true }).count(), 1)
  await rows.first().evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'rectification-details')
  await page.evaluate(() => {
    window.copiedLists = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => window.copiedLists.push(text) } })
  })
  await button(panel, '高优先级').click()
  await panel.getByText('乙项缺失', { exact: true }).waitFor()
  assert.equal(await rows.count(), 1)
  assert.match(await rows.first().innerText(), /检查项 #87 · 2.pdf/)
  await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/review-runs/106/items/87/evidence')),
    button(rows, '源文件').click(),
  ])
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await button(panel, '复制当前筛选的 1 项').click()
  await button(panel, '复制本轮全部 3 项').click()
  const [filtered, all] = await page.evaluate(() => window.copiedLists)
  assert.match(filtered, /巡检系统001 · B 域 · 第 6 轮 · 本域最新/)
  assert.match(filtered, /材料结论 未通过/)
  assert.match(filtered, /当前筛选 · 高优先级 · 共 1 项/)
  assert.match(filtered, /检查项 #87 · 2.pdf/)
  assert.doesNotMatch(filtered, /甲项|丙项|字段原文|测试目录/)
  assert.match(all, /本轮全部 · 共 3 项/)
  assert.match(all, /核对甲项缺失/)
  for (const label of ['甲项', '乙项', '丙项']) assert.ok(all.includes(label))
  assert.match(await recheck.innerText(), /全部 3 项/)
  await button(panel, '低优先级').click()
  assert.ok(await button(panel, '复制当前筛选的 0 项').isDisabled())
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('拒绝复制')) })
  await button(panel, '复制本轮全部 3 项').click()
  const manual = panel.getByRole('textbox', { name: '手动复制整改清单' })
  assert.equal(await manual.inputValue(), all)
  await button(panel, '查看全部优先级').click()
  assert.equal(await manual.count(), 0)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    document.execCommand = () => false
  })
  await button(panel, '复制当前筛选的 3 项').click()
  await manual.waitFor()
  assert.equal(await page.locator('body > textarea').count(), 0)
  await page.setViewportSize({ width: 375, height: 840 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  assert.ok(await widthOk())
  await compare(0, false)
  await panel.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'rectification-manual-375')
  await back()
  await domain('S-OS').waitFor()
  assert.ok(await widthOk())
  await panel.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'rectification-domains-375')
  await open('S-OS')
  await panel.getByText(/原未通过项仅供查阅/).waitFor()
  assert.equal(await recheck.count(), 0)
  assert.doesNotMatch(await tab.innerText(), /\d/)
  await main.locator('.round-card').filter({ hasText: '第 1 轮' }).click()
  await panel.getByText('历史只读', { exact: true }).waitFor()
  assert.equal(await panel.getByText(/无法唯一核实来源/).count(), 2)
  assert.equal(await panel.getByText('工作簿核对').count(), 0)
  assert.equal(await panel.getByRole('button', { name: /证据|源文件|发起本轮复审/ }).count(), 0)
  await back()
  await open('M')
  await panel.getByText('本轮暂无整改项').waitFor()
  await main.locator('.round-card').filter({ hasText: '第 2 轮' }).click()
  await panel.getByText('未取得本轮整改明细').waitFor()
  assert.equal(await panel.getByText('本轮暂无整改项').count(), 0)
  await back()
  await open('S')
  await panel.getByText(/本轮清单读取失败/).waitFor()
  assert.equal(await rows.count(), 0)
  await button(panel, '重新加载报告').click()
  await rows.first().waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(calls.filter(call => call.path === '/api/review-runs/105').length, 2)
  assert.deepEqual(unexpected, [])
}
