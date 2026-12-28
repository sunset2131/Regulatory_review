import assert from 'node:assert/strict'
import { button, buildSystems, mockWorkspace, json, saveScreen } from './review-fixture.mjs'
import { checkText } from './contrast.mjs'

export default async function taskResults(page, prefix, output) {
  const systems = buildSystems()
  const common = { created_at: '2026-12-12T09:30:00', task_type: 'existing_full', requested_review_domain: 'B' }
  const active = [
    { ...common, id: 12, system_display_name: '仓储', phase_label: '解析材料', status: 'running', total_files: 8, completed_files: 2, total_items: 6, completed_items: 0 },
    { ...common, id: 11, system_display_name: '运维', status: 'queued', total_files: 6 },
  ]
  const results = [
    { ...common, id: 9, system_display_name: '巡检系统001', status: 'succeeded', review_status: 'failed', run_no: 2, average_score: 0, system_id: 1, review_run_id: 91 },
    { ...common, id: 8, system_display_name: '归档', status: 'failed', review_status: 'passed', average_score: 100, error_message: '归档失败。\n' + '请检查文档转换服务的连接。'.repeat(14) },
    { ...common, id: 7, system_display_name: '旧记录', status: 'succeeded' },
    { ...common, id: 6, task_type: 'new_full', requested_system_name: '工单服务系统', status: 'failed', source_file_name: '工单服务系统B域.zip', error_message: '服务重启导致审核任务中断，请重新提交。' },
    { ...common, id: 5, system_display_name: '工单服务系统', status: 'failed', source_file_name: '工单服务系统.zip', error_message: '无法连接文档解析服务（DOCUMENT_SERVICE_UNREACHABLE）。' },
  ]
  systems[0].previous = [{ id: 91, run_no: 2, review_domain: 'B', status: 'failed', average_score: 0, system_id: 1 }]
  let mode = 'idle'
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path !== '/api/review-tasks') return false
    const queue = params.get('active') === 'true'
    if (queue && mode === 'no-active') await json(route, { detail: '队列出错' }, 503)
    else if (!queue && mode === 'no-recent') await json(route, { detail: '记录出错' }, 503)
    else await json(route, { items: mode === 'idle' ? [] : queue ? active : [...active, ...results] })
    return true
  } })
  await page.getByText('暂无审核任务').waitFor()
  mode = 'no-recent'
  await page.getByRole('navigation').getByRole('button', { name: /^审核任务/ }).first().click()
  const main = page.locator('#workspace')
  const row = id => main.locator('[data-task-id="' + id + '"]')
  await row(12).waitFor()
  await main.getByText(/记录出错/).waitFor()
  assert.equal(await main.getByText('暂无历史任务').count(), 0)
  const files = row(12).getByRole('progressbar', { name: '文件进度' })
  assert.equal(await files.getAttribute('aria-valuemax'), '8')
  assert.equal(await files.getAttribute('aria-valuenow'), '2')
  const fraction = await files.evaluate(node => {
    const bar = node.querySelector('[data-slot="progress-indicator"]').getBoundingClientRect()
    const box = node.getBoundingClientRect()
    return (bar.right - box.left) / box.width
  })
  assert.ok(Math.abs(fraction - 0.25) < 0.01)
  assert.equal(await row(12).getByRole('progressbar', { name: '检查项进度' }).getAttribute('aria-valuenow'), '0')
  assert.equal(await row(11).getByRole('progressbar').count(), 0)
  mode = 'no-active'
  await button(main, '刷新任务').click()
  await main.getByText(/队列出错/).waitFor()
  await row(9).waitFor()
  assert.equal(await main.getByText('没有进行中的任务').count(), 0)
  assert.equal(await row(12).count(), 0)
  await row(9).getByText('材料未通过').waitFor()
  await row(9).getByText('0.0 分').waitFor()
  await row(8).getByText('处理失败').waitFor()
  assert.doesNotMatch(await row(8).innerText(), /材料通过|100.0|查看整改/)
  assert.doesNotMatch(await row(7).innerText(), /材料通过|材料未通过|0\.0 分|查看报告/)
  mode = 'ok'
  await button(main, '刷新任务').click()
  await row(12).waitFor()
  await main.getByText('最近创建的 20 条任务中已结束 5 条').waitFor()
  await page.setViewportSize({ width: 1500, height: 1080 })
  await row(6).getByText('服务重启导致审核任务中断，请重新提交。').waitFor()
  const normalHeight = (await row(9).boundingBox()).height
  for (const id of [8, 6, 5]) {
    assert.ok((await row(id).boundingBox()).height <= normalHeight + 2, '折叠的失败任务应与完成任务等高 #' + id)
    await button(row(id), '重新提交').waitFor()
    if (id !== 8) assert.equal(await button(row(id), '展开完整错误').count(), 0)
  }
  await checkText(page, '#workspace')
  await saveScreen(page, output, 'tasks-results')
  await main.getByRole('button', { name: /^处理失败/ }).click()
  assert.equal(await row(9).count(), 0)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async text => { window.lastErrorText = text } },
  }))
  await button(row(8), '复制错误').click()
  await button(row(8), '已复制错误').waitFor()
  assert.equal(await page.evaluate(() => window.lastErrorText), results.find(task => task.id === 8).error_message)
  await button(row(6), '复制错误').click()
  await button(row(6), '已复制错误').waitFor()
  assert.equal(await page.evaluate(() => window.lastErrorText), results.find(task => task.id === 6).error_message)
  await button(row(8), '展开完整错误').click()
  assert.equal(await button(row(8), '收起错误详情').getAttribute('aria-expanded'), 'true')
  await button(row(8), '收起错误详情').click()
  assert.equal(await button(row(8), '展开完整错误').getAttribute('aria-expanded'), 'false')
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } }))
  await button(row(8), '复制错误').click()
  await row(8).getByText(/复制失败/).waitFor()
  assert.equal(await button(row(8), '收起错误详情').getAttribute('aria-expanded'), 'true')
  await main.getByRole('button', { name: /^全部/ }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  assert.ok(await main.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  assert.ok(await row(5).evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  await saveScreen(page, output, 'tasks-mobile')
  await row(5).scrollIntoViewIfNeeded()
  await saveScreen(page, output, 'tasks-errors-mobile')
  await button(row(6), '重新提交').click()
  const upload = page.getByRole('dialog', { name: '投递新系统材料' })
  assert.equal(await upload.getByRole('textbox', { name: '系统名称', exact: true }).inputValue(), '工单服务系统')
  await page.keyboard.press('Escape')
  await upload.waitFor({ state: 'hidden' })
  await button(row(9), '查看整改').click()
  await main.getByRole('heading', { name: '整改清单' }).waitFor()
  assert.equal(await main.getByRole('tab', { name: /整改清单/ }).getAttribute('aria-selected'), 'true')
  assert.ok(calls.some(call => call.path === '/api/review-runs/91'))
  assert.deepEqual(unexpected, [])
}
