import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

export default async function reportSafety(page, prefix, output) {
  const systems = buildSystems(3)
  systems[0].previous = [{
    id: 301, run_no: 2, review_domain: 'B', status: 'failed', average_score: 60, system_id: 1,
    reviewed_at: '2026-12-01T09:00:00',
  }]
  const tasks = [
    {
      id: 10, task_type: 'existing_full', system_display_name: '巡检系统001', system_id: 1,
      review_run_id: 301, review_status: 'failed', run_no: 2, status: 'succeeded', created_at: '2026-12-01T09:00:00',
    },
    {
      id: 9, task_type: 'new_full', requested_system_name: '异常任务', error_message: '载入附件失败',
      status: 'failed', created_at: '2026-11-01T09:00:00',
    },
  ]
  let releaseHistory, releaseExport
  const historyPending = new Promise(resolve => { releaseHistory = resolve })
  const exportPending = new Promise(resolve => { releaseExport = resolve })
  let failNextHistory = false
  const history = '/api/systems/1/runs'
  const latestPdf = '/api/review-runs/101/report.pdf'
  const previousPdf = '/api/review-runs/301/report.pdf'
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/review-tasks') {
      await json(route, { items: params.get('recent') ? tasks : [] })
    } else if (path === history && failNextHistory) {
      failNextHistory = false
      await historyPending
      await json(route, { detail: '审核历史暂时不可用' }, 503)
    } else if (path === latestPdf) {
      await exportPending
      await json(route, { detail: '第三轮报告导出失败' }, 503)
    } else if (path === previousPdf) {
      await route.fulfill({
        contentType: 'application/pdf', body: 'offline fixture',
        headers: { 'Content-Disposition': 'attachment; filename="round-301.pdf"' },
      })
    } else if (path === '/api/review-runs/301/items/301/evidence') {
      await json(route, { run_id: 301, run_no: 2, item_id: 301, evidences: [] })
    } else if (path === '/api/review-runs/301/items/301/materials') {
      await json(route, { run_id: 301, run_no: 2, item_id: 301, materials: [] })
    } else return false
    return true
  } })
  const main = page.locator('#workspace')
  const selected = number => main.locator('.round-card[aria-current="step"]').getByText('第 ' + number + ' 轮', { exact: true })
  const download = button(main, '下载报告')
  const pdf = page.getByRole('menuitem', { name: '导出 PDF 报告' })
  const exportPrevious = async () => {
    await download.click()
    const [file] = await Promise.all([page.waitForEvent('download'), pdf.click()])
    assert.equal(file.suggestedFilename(), 'round-301.pdf')
    assert.equal(await file.failure(), null)
  }

  // Reuse the same system with a different requested run. Cached round 3 must
  // never be actionable while entering the task for round 2, even on failure.
  await openSystem(page, '巡检系统001')
  await selected(3).waitFor()
  await button(page, '返回上一页').click()
  await button(page, /审核任务/).click()
  const completed = button(main.getByRole('group', { name: '按处理结果筛选' }), /处理完成/)
  await completed.click()
  const report = button(main.locator('[data-task-id="10"]'), '查看报告')
  const noCachedRun = async () => {
    assert.equal(await main.locator('.round-card').count(), 0)
    assert.equal(await main.getByRole('button', { name: /下载报告|人工确认通过|复审未通过项|重新完整审核/ }).count(), 0)
  }
  failNextHistory = true
  try {
    await Promise.all([page.waitForRequest(request => new URL(request.url()).pathname === history), report.click()])
    await main.getByRole('status', { name: '正在加载系统详情' }).waitFor()
    await noCachedRun()
    await saveScreen(page, output, 'report-history-pending')
  } finally {
    releaseHistory()
  }
  const retry = button(main, '重新加载系统')
  await retry.waitFor()
  await noCachedRun()
  await retry.click()
  await selected(2).waitFor()
  await exportPrevious()
  assert.deepEqual(calls.filter(c => c.path.includes('/report.')).map(c => c.path), [previousPdf])
  await button(page, '返回上一页').click()
  await main.locator('[data-task-id="10"] [data-task-action="report"]:focus').waitFor()
  assert.equal(await completed.getAttribute('aria-pressed'), 'true')
  assert.equal(await main.locator('[data-task-id="9"]').count(), 0)

  // The old request is still in flight when switching runs. Neither its busy
  // flag nor its eventual error belongs to the report now on screen.
  await report.click()
  await selected(2).waitFor()
  await main.locator('.round-card').filter({ hasText: '第 3 轮' }).click()
  await selected(3).waitFor()
  await download.click()
  try {
    await Promise.all([page.waitForRequest('**' + latestPdf), pdf.click()])
    await main.locator('.round-card').filter({ hasText: '第 2 轮' }).click()
    await selected(2).waitFor()
    await download.click()
    await pdf.waitFor()
    assert.ok(await pdf.isEnabled())
    await page.keyboard.press('Escape')
  } finally {
    releaseExport()
  }
  await exportPrevious()
  await selected(2).waitFor()
  assert.equal(await page.getByText(/第三轮报告导出失败/).count(), 0)
  assert.deepEqual(calls.filter(c => c.path.includes('/report.')).map(c => c.path), [previousPdf, latestPdf, previousPdf])

  // Each mobile Back dismisses just the top layer. Wait for the app to restore
  // its history entry before sending the next Back.
  await page.setViewportSize({ width: 390, height: 844 })
  const source = button(main, '源文件')
  const reader = page.locator('section[aria-modal="true"][aria-label$="源文件"]')
  const materials = button(reader, '材料列表')
  const panel = page.getByRole('dialog', { name: '材料列表', exact: true })
  const detailIndex = await page.evaluate(() => history.state.workspaceNavigation.index)
  const stayInDetail = () => page.waitForFunction(index => history.state?.workspaceNavigation?.index === index, detailIndex)
  await source.click()
  await panel.waitFor()
  assert.equal(await materials.getAttribute('aria-expanded'), 'true')
  assert.ok(await panel.evaluate(el => el.contains(document.activeElement)))
  await page.goBack()
  await panel.waitFor({ state: 'hidden' })
  await stayInDetail()
  assert.ok(await reader.isVisible())
  assert.ok(await materials.evaluate(node => node === document.activeElement))
  await page.goBack()
  await reader.waitFor({ state: 'hidden' })
  await stayInDetail()
  assert.ok(await source.evaluate(node => node === document.activeElement))
  await selected(2).waitFor()
  await page.goBack()
  await main.locator('[data-task-id="10"] [data-task-action="report"]:focus').waitFor()
  assert.equal(await completed.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(unexpected, [])
}
