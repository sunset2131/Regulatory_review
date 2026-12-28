import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'
import { checkText } from './contrast.mjs'

export default async function rectificationHistory(page, prefix, output) {
  const [system] = buildSystems(1)
  system.run_count = 6
  const previous = [5, 4, 3, 2, 1].map(run_no => ({
    id: run_no + 90, run_no, system_id: 1, review_domain: 'B', review_type: 'full', status: 'failed',
  }))
  system.previous = previous
  const issue = {
    id: '101-0', item_name: '访问策略', title: '缺少字段 · 生效时间', severity: 'failed',
    detail: '请补充生效日期。', first_run_no: 1, last_run_no: 6, verified_count: 4, occurrences: 3, status: 'ongoing',
    history: ['new', 'inherited', 'reused', 'fixed', 'reopened', 'ongoing'].map((event, i) => ({
      run_id: i === 5 ? 101 : 91 + i, run_no: i + 1, event, review_item_id: i === 1 ? null : 201 + i,
      severity: i === 3 ? 'passed' : i === 2 ? 'warning' : 'failed', detail: '第 ' + (i + 1) + ' 轮核对说明',
    })),
  }
  const issues = [issue, ...['新增材料', '人工确认项', '检查项结论', '预警记录', '旧版策略'].map((title, i) => {
    const status = ['new', 'manual', 'pending', 'new', 'fixed'][i]
    const severity = i === 3 ? 'warning' : 'failed'
    return { ...issue, id: '101-' + (i + 1), item_name: '系统检查', status, title, severity,
      last_run_no: 1, verified_count: 1, occurrences: 1, history: [
      { ...issue.history[0], event: status, severity, ...(status === 'manual' ? { username: '测试员', reason: '已核对审批单' } : {}) },
    ] }
  })]
  const data = { system_id: 1, review_domain: 'B', run_no: 6, run_id: 101, round_count: 6, truncated: true, issues }
  let retry = true
  let failReport = true
  let releaseHistory, releaseReport
  const historyWait = new Promise(resolve => { releaseHistory = resolve })
  const reportWait = new Promise(resolve => { releaseReport = resolve })
  const { unexpected, calls } = await mockWorkspace(page, { systems: [system], prefix, async intercept(route, { path }) {
    if (path.endsWith('/rectification-history')) {
      if (path.includes('/101/')) {
        if (retry) await json(route, { detail: '暂时无法加载整改历史' }, 503)
        else await json(route, data)
        retry = false
      } else if (path.includes('/95/')) {
        await historyWait
        await json(route, data)
      } else {
        await json(route, { ...data, run_no: 4, run_id: 94, round_count: 4, truncated: false, issues: [] })
      }
      return true
    }
    if (path.match(/^\/api\/review-runs\/91\/items\/201\/(evidence|materials)$/)) {
      await json(route, { run_id: 91, item_id: 201, materials: [], evidences: [] })
      return true
    }
    const run = previous.find(r => path === '/api/review-runs/' + r.id)
    if (!run || run.id > 94) return false
    if (run.id === 91 && failReport) {
      failReport = false
      await json(route, { detail: '旧报告暂时不可用' }, 503)
      return true
    }
    if (run.id === 94) await reportWait
    const check = { item_name: issue.item_name, review_item_id: run.run_no + 200, reason: '历史检查结果正文', pass: true }
    await json(route, { run, report: { check_results: run.id === 93 ? [check, check] : [check] } })
    return true
  } })

  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await openSystem(page, system.display_name)
  const main = page.locator('#workspace')
  const toggle = button(main, '跨轮追踪')
  const panel = main.getByRole('region', { name: '跨轮整改追踪' })
  const details = button(panel, /查看历程.*访问策略/)
  const dialog = page.getByRole('dialog', { name: '整改历程' })
  const focused = target => target.evaluate(el => el === document.activeElement)
  const fits = target => target.evaluate(el => el.scrollWidth <= el.clientWidth + 1)
  const select = no => button(main, new RegExp('第 ' + no + ' 轮.*完整审核')).click()
  await main.getByRole('tab', { name: /整改清单/ }).press('Enter')
  await toggle.waitFor()
  assert.ok(!calls.some(call => call.path.endsWith('/rectification-history')))
  await toggle.press('Enter')
  await panel.getByText('暂时无法加载整改历史').waitFor()
  await button(main, '复制本轮全部 1 项').waitFor()
  await button(panel, '重试加载历史').click()
  await panel.getByText(/历史范围已截断/).waitFor()
  await panel.getByText('B 域 · 截至第 6 轮 · 统计 6 轮').waitFor()
  await panel.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await checkText(page, '[aria-label="跨轮整改追踪"]')
  await saveScreen(page, output, 'history-overview')
  await button(panel, '下一页').click()
  await panel.getByText('原未通过 · 旧版策略').waitFor()
  await button(panel, /^人工处置/).click()
  await button(panel, /查看历程.*人工确认项/).click()
  await dialog.getByText('确认人 测试员').waitFor()
  await dialog.getByText('确认原因 已核对审批单').waitFor()
  await page.keyboard.press('Escape')
  await button(panel, /^持续/).press('Enter')
  assert.equal(await panel.getByRole('listitem').count(), 1)
  await panel.getByText('实际核验 4 次').waitFor()
  await details.press('Enter')
  await dialog.getByText(/范围内首次发现于第 1 轮/).waitFor()
  assert.deepEqual(await dialog.locator('[data-slot="badge"]').allTextContents(), ['新增', '沿用', '复用', '已修复', '复发', '持续'])
  await dialog.getByText('无法唯一定位检查项').waitFor()
  assert.equal(await button(dialog, /源文件.*第 2 轮/).count(), 0)
  assert.ok(!calls.some(call => call.path === '/api/review-runs/91'))
  await checkText(page, '[role="dialog"]')
  await saveScreen(page, output, 'history-detail')
  const first = button(dialog, /检查结果.*第 1 轮/)
  await first.press('Enter')
  await dialog.getByText('旧报告暂时不可用').waitFor()
  await first.press('Enter')
  await page.getByRole('dialog', { name: '检查结果' }).getByText('历史检查结果正文').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor()
  assert.ok(await focused(first))
  const source = button(dialog, /源文件.*第 1 轮/)
  await Promise.all([
    page.waitForRequest(req => req.url().endsWith('/review-runs/91/items/201/evidence')),
    source.press('Enter'),
  ])
  await page.getByRole('dialog', { name: '访问策略源文件' }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor()
  assert.ok(await focused(source))
  const duplicate = button(dialog, /检查结果.*第 3 轮/)
  await duplicate.click()
  await dialog.getByText(/无法唯一核实该轮检查项/).waitFor()
  assert.ok(await button(dialog, /源文件.*第 3 轮/).isDisabled())
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  for (const [width, height] of [[375, 812], [812, 375]]) {
    await page.setViewportSize({ width, height })
    for (const region of [dialog, dialog.locator('.modal-body')]) assert.ok(await fits(region))
    await saveScreen(page, output, 'history-detail-' + width)
  }
  await Promise.all([
    page.waitForRequest(req => req.url().endsWith('/review-runs/94?view=compact')),
    button(dialog, /检查结果.*第 4 轮/).click(),
  ])
  await dialog.getByText(/正在核对该轮检查项/).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  releaseReport()
  assert.ok(await focused(details))
  await page.setViewportSize({ width: 375, height: 812 })
  for (const region of [main, panel]) assert.ok(await fits(region))
  await panel.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'history-overview-375')
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await select(5)
  await Promise.all([
    page.waitForRequest(req => req.url().endsWith('/review-runs/95/rectification-history')),
    toggle.click(),
  ])
  await panel.getByText(/正在加载整改历史/).waitFor()
  await select(4)
  await toggle.click()
  await panel.getByText('所选范围内暂无可追踪的问题').waitFor()
  releaseHistory()
  assert.ok(calls.filter(call => call.path === '/api/review-runs/91').every(call => call.params.get('view') === 'compact'))
  assert.ok(calls.every(call => call.method === 'GET'))
  assert.deepEqual(unexpected, [])
}
