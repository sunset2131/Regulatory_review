import { checkText } from './contrast.mjs'
import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

async function checkMetrics(page, output, mode, values) {
  const metrics = page.locator('dl[aria-label="审核指标"]')
  const viewport = page.viewportSize()
  for (const [width, fontSize] of [[1440, 16], [320, 20]]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, fontSize)
    const result = await metrics.evaluate(dl => {
      const cells = [...dl.querySelectorAll('dd')]
      const styles = selector => new Set([...dl.querySelectorAll(selector)].map(el => {
        const css = getComputedStyle(el)
        return [css.fontSize, css.fontWeight, css.lineHeight].join('/')
      })).size
      return {
        values: cells.map(el => el.textContent.replace(/\s/g, '')),
        rows: new Set(cells.map(el => el.offsetTop)).size,
        labels: styles('dt'), numbers: styles('dd, dd span'), units: styles('small'),
        overflow: [dl, ...cells].some(el => el.scrollWidth > el.clientWidth + 1),
      }
    })
    assert.deepEqual(result, { values, rows: width === 320 ? 2 : 1, labels: 1, numbers: 1, units: 1, overflow: false })
    await saveScreen(page, output, 'header-' + mode + '-' + width)
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'))
  await page.setViewportSize(viewport)
}

export default async function reportReading(page, prefix, output) {
  const systems = buildSystems()
  const system = systems[0]
  Object.assign(system, { review_domains: ['B', 'S'], latest_runs_by_domain: { B: 101, S: 91 }, business_domains: ['B', 'S'] })
  const runs = [
    { id: 101, run_no: 3, review_domain: 'B', domain_run_no: 2, review_type: 'force_pass', status: 'passed' },
    { id: 91, run_no: 2, review_domain: 'S', domain_run_no: 1, review_type: 'recheck', status: 'failed' },
    { id: 81, run_no: 1, review_domain: 'B', domain_run_no: 1, review_type: 'force_pass', status: 'passed' },
  ].map(run => ({ ...run, system_id: 1, average_score: 84, total: 45, failed: 1, passed: 44, created_at: '2026-12-12T10:02:00Z' }))
  runs[1].average_score = 0
  runs[2].average_score = null
  const reason = '默认策略中没有拒绝未授权访问。补充核查控制策略。'
  const checks = Array.from({ length: 105 }, (_, i) => ({
    id: 1000 + i, review_item_id: 1000 + i, item_name: '核对测试项' + (i + 1), run_id: 101, run_no: 3, review_domain: 'B',
    pass: i !== 0 && i !== 104, review_status: i === 0 || i === 104 ? 'failed' : i === 1 ? 'warning' : 'passed', score: i + 1, reason,
    ...(i === 1 ? {
      inherited_from_run_no: 1, workbook_validation: { rules_version: 'asset-review-2026.12.1' },
      fields: { 数量: 0, 开启: false, 附件: { found: false, value: '不应展示的值' } },
    } : {}),
    ...(i === 0 ? { critical_missing_fields: ['默认拒绝'], deductions: [{ reason: '策略不完整' }] } : {}),
  }))
  let failures = 0
  let changeRound = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, call) {
    const { path, params } = call
    if (path === '/api/systems/1/runs') await json(route, { runs })
    else if (path === '/api/systems/1/review-summary') {
      await json(route, { system_id: 1, domains: runs.slice(0, 2), status: 'failed', total: 105, passed: 103, failed: 2, coverage_rate: 0.6, average_score: 85 })
    } else if (path === '/api/systems/1/review-items') {
      const matching = checks.filter(item => !params.has('status') || params.get('status') === item.review_status)
      const offset = Number(params.get('offset'))
      const limit = Number(params.get('limit'))
      if (offset === 100 && failures++ === 0) await json(route, { detail: '检查项服务暂不可用' }, 503)
      else {
        const items = matching.slice(offset, offset + limit)
        await json(route, {
          items: changeRound ? items.map(item => ({ ...item, run_id: 701, run_no: 4, item_name: '更新后的检查项' })) : items,
          total: matching.length, offset, limit, run_ids: [91, changeRound ? 701 : 101],
        })
      }
    } else if (path.startsWith('/api/review-runs/')) {
      const run = runs.find(r => r.id === Number(path.split('/').pop()))
      if (!run) return false
      await json(route, { run, system, report: {
        summary: { passed: 44, failed: 1, total: 45, average_score: run.average_score, warning_count: 1 },
        check_results: checks.slice(0, 45).map(item => ({ ...item, run_id: run.id, run_no: run.run_no })),
        ...(run.id === 101 ? { manual_confirmation: { username: '复核甲', reason: '工单记录随材料一起核验通过。' } } : {}),
      } })
    } else return false
    return true
  } })
  const list = page.locator('[data-check-item-id]')
  const pager = page.getByRole('navigation', { name: '检查项分页' })
  const history = page.locator('.round-card')
  await openSystem(page, system.display_name)
  await list.first().waitFor()
  await checkMetrics(page, output, 'overall', ['85.0分', '103/2', '60%', '2个'])
  const tabs = page.getByRole('tablist', { name: '系统工作区' })
  const reportTab = tabs.getByRole('tab', { name: '审核报告' })
  assert.equal(await tabs.getAttribute('data-slot'), 'tabs-list')
  await reportTab.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.textContent.includes('信息提取'))
  assert.equal(await reportTab.getAttribute('aria-selected'), 'true')
  await page.keyboard.press('End')
  await page.waitForFunction(() => document.activeElement?.textContent.includes('交维历程'))
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => document.activeElement?.textContent.includes('负责人'))
  assert.equal(await reportTab.getAttribute('aria-selected'), 'true')
  assert.equal(calls.some(call => /\/(contacts|extracted|monitor-commands|milestones)$/.test(call.path)), false)
  await page.keyboard.press('Home')
  await checkText(page, '[data-slot="tabs-trigger"], [data-slot="toggle-group-item"]')
  assert.equal(await list.count(), 100)
  assert.equal(calls.filter(c => /review-runs/.test(c.path)).length, 0)
  await button(pager, '下一页').click()
  await page.getByText('检查项服务暂不可用').waitFor()
  assert.equal(await list.count(), 0)
  await button(page, '重试本页').click()
  await list.first().waitFor()
  assert.equal(await list.count(), 5)
  assert.match(await list.first().innerText(), /核对测试项101/)
  changeRound = true
  await button(pager, '上一页').click()
  await page.getByRole('alert').filter({ hasText: /审核轮次已更新/ }).waitFor()
  assert.equal(await list.count(), 0)
  changeRound = false
  await button(page, '重新加载汇总').click()
  await list.first().waitFor()
  await pager.getByRole('combobox').selectOption('20')
  await page.getByText('核对测试项20', { exact: true }).waitFor()
  assert.equal(await list.count(), 20)
  await button(pager, '下一页').click()
  await page.getByText('核对测试项21', { exact: true }).waitFor()
  await button(page, '预警').click()
  await page.getByText('核对测试项2', { exact: true }).waitFor()
  assert.equal(await list.count(), 1)
  assert.match(await list.first().innerText(), /沿用第 1 轮/)
  await button(page, 'B 域').click()
  await page.getByRole('region', { name: '人工确认记录' }).getByText('复核甲').waitFor()
  await page.getByText('工单记录随材料一起核验通过。').waitFor()
  await checkMetrics(page, output, 'round', ['84.0分', '44/1', '—', '人工确认通过'])
  assert.equal(await history.count(), 2)
  assert.equal(await list.count(), 20)
  assert.equal(await history.first().getAttribute('aria-current'), 'step')
  const card = history.last()
  const before = await card.boundingBox()
  const ring = await card.evaluate(el => getComputedStyle(el).boxShadow)
  await card.hover()
  assert.notEqual(await card.evaluate(el => getComputedStyle(el).boxShadow), ring)
  assert.deepEqual(await card.boundingBox(), before)
  await saveScreen(page, output, 'history-hover')

  const summary = list.first().locator('.check-summary')
  const plain = await summary.evaluate(el => getComputedStyle(el).backgroundColor)
  const explanation = summary.getByText(reason, { exact: true })
  await explanation.hover()
  await page.locator('[role="tooltip"]').waitFor()
  assert.notEqual(await summary.evaluate(el => getComputedStyle(el).backgroundColor), plain)
  await saveScreen(page, output, 'item-hover')
  await page.mouse.move(0, 0)
  await explanation.focus()
  await page.locator('[role="tooltip"]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[role="tooltip"]').waitFor({ state: 'hidden' })
  await button(list.first(), '展开详情').click()
  await list.first().getByText('默认拒绝', { exact: true }).waitFor()
  await button(list.first(), '收起详情').click()
  const result = page.getByRole('dialog', { name: '检查结果' })
  // 拖选说明可以复制，单击分数则打开同一项的结果，关闭后保留键盘操作位置。
  await explanation.scrollIntoViewIfNeeded()
  const box = await explanation.boundingBox()
  await page.mouse.move(box.x + 2, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 88, box.y + 10, { steps: 8 })
  await page.mouse.up()
  assert.ok(await page.evaluate(() => window.getSelection().toString().length > 0))
  assert.equal(await result.count(), 0)
  await summary.getByText('1', { exact: true }).click()
  await result.getByText(checks[0].item_name, { exact: true }).waitFor()
  assert.equal(await page.locator('[role="tooltip"]').count(), 0)
  await page.keyboard.press('Escape')
  assert.ok(await button(list.first(), '检查结果').evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  await result.getByText(/没有提取/).waitFor()
  await result.getByText(/策略不完整/).waitFor()
  await result.getByText('默认拒绝', { exact: true }).waitFor()
  await saveScreen(page, output, 'check-result')
  await page.keyboard.press('Escape')
  await button(list.nth(1), '检查结果').click()
  assert.match(await result.innerText(), /提取值：\s*0/)
  assert.match(await result.innerText(), /提取值：\s*false/)
  assert.doesNotMatch(await result.innerText(), /不应展示的值/)
  const review = result.locator('div.grid').filter({ hasText: '工作簿核对' }).first()
  for (const name of ['扣分原因', '缺失字段', '整改建议']) {
    await review.getByRole('heading', { name }).waitFor()
  }
  assert.doesNotMatch(await review.innerText(), /提取字段|补充核查控制策略/)
  assert.ok(await review.evaluate(el => {
    const style = getComputedStyle(el)
    return ['Top', 'Bottom', 'Left', 'Right'].every(side => style['border' + side + 'Width'] === '1px')
      && ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].every(corner => parseFloat(style['border' + corner + 'Radius']) >= 10)
  }))
  await saveScreen(page, output, 'check-workbook')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'check-workbook-mobile')
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goBack()
  await result.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { level: 1, name: '巡检系统001' }).waitFor()
  await button(pager, '下一页').click()
  await page.getByText('核对测试项21', { exact: true }).waitFor()
  await button(page, '通过').click()
  assert.match(await list.first().innerText(), /核对测试项3/)
  await button(page, '预警项').click()
  assert.equal(await list.count(), 1)
  await button(page, '全部').click()
  await page.getByLabel('检查项排序').selectOption('desc')
  assert.match(await list.first().innerText(), /核对测试项45/)
  await page.getByLabel('筛选检查项').fill('测试项23')
  assert.equal(await list.count(), 1)
  await card.click()
  const record = page.getByRole('region', { name: '人工确认记录' })
  await record.getByText('未记录', { exact: true }).first().waitFor()
  assert.doesNotMatch(await record.innerText(), /复核甲/)
  const headerScore = page.locator('dl[aria-label="审核指标"] dd').first()
  assert.equal((await headerScore.textContent()).trim(), '—')
  assert.equal(await page.getByLabel('筛选检查项').inputValue(), '')
  await button(page, '回到全部域汇总').click()
  await page.getByText('核对测试项2', { exact: true }).waitFor()
  assert.equal(await button(page, '预警').getAttribute('aria-pressed'), 'true')
  assert.equal(await list.count(), 1)
  await button(page, '全部').click()
  await page.getByText('核对测试项1', { exact: true }).waitFor()
  assert.equal(await history.count(), 3)
  assert.equal(await record.count(), 0)
  await button(page, 'S 域').click()
  await page.getByText('核对测试项1', { exact: true }).waitFor()
  assert.equal(await history.count(), 1)
  assert.equal(await record.count(), 0)
  assert.equal((await headerScore.textContent()).replace(/\s/g, ''), '0.0分')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await list.first().scrollIntoViewIfNeeded()
  await saveScreen(page, output, 'check-mobile')
  assert.ok(await page.locator('#workspace').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page, '返回系统登记簿').click()
  await button(page.locator('[data-system-id="1"]:visible'), '快览').click()
  const quick = page.getByRole('dialog', { name: /快速预览/ })
  await quick.getByText(/已加载 100 \/ 105/).waitFor()
  assert.equal(await quick.getByText('核对测试项105', { exact: true }).count(), 0)
  changeRound = true
  await button(quick, '加载更多检查项').click()
  await quick.getByText(/审核轮次已更新/).waitFor()
  assert.equal(await quick.getByText('更新后的检查项').count(), 0)
  changeRound = false
  await button(quick, '重新加载').click()
  await button(quick, '加载更多检查项').click()
  await button(quick, '全部 (105)').waitFor()
  await quick.getByText('核对测试项105', { exact: true }).waitFor()
  await button(quick, '检查结果').click()
  await result.getByText(/没有提取/).waitFor()
  await result.getByText('默认拒绝', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await result.waitFor({ state: 'hidden' })
  await quick.waitFor()
  await page.keyboard.press('Escape')
  await quick.waitFor({ state: 'hidden' })
  assert.deepEqual(unexpected, [])
}
