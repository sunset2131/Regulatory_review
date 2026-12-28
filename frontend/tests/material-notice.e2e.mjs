import assert from 'node:assert/strict'
import { buildReviewSample, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'
import { submitNewUpload } from './upload-fixture.mjs'

export default async function materialNotice(page, prefix, output) {
  const systems = buildReviewSample()
  const issues = [
    { item_name: '监控服务', code: 'empty_file', message: '1 个 PDF 文件为空，请重新导出后补交。' },
    { item_name: '巡检服务', code: 'missing_directory', message: '未找到目录，请按模板补充对应目录和材料。' },
  ]
  const material_preflight = { scope: 'full', issues }
  const task = { id: 72, status: 'queued', task_type: 'new_full', requested_system_name: '数据采集平台',
    source_file_name: '数据采集平台交维材料.zip', requested_review_domain: 'B', material_preflight }
  const finished = { ...task, id: 71, system_id: 1, system_display_name: systems[0].display_name,
    source_file_name: '工单服务平台交维材料.zip', status: 'succeeded', review_status: 'failed',
    average_score: 68, review_run_id: 101, run_no: 3, finished_at: '2026-12-28T01:10:00Z' }
  const failed = { ...task, id: 70, status: 'failed', material_preflight: null, task_type: 'existing_full',
    system_display_name: '业务管理平台', source_file_name: '业务管理平台.zip', finished_at: '2026-12-28T00:35:00Z',
    error_code: 'TARGET_ASSET_VALIDATION_FAILED', error_message: '目标域必需清单未通过校验，原域已保留。',
    final_findings: [{ item_name: '资产配置管理', sheet: '中间件清单', cell: 'B4', message: '请核对主机名和 IP，并在本域清单中登记。' }] }
  let queued = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, prefix, async intercept(route, { path, method, params }) {
    if (path === '/api/systems/name-conflicts') await json(route, { items: [] })
    else if (path === '/api/review-uploads' && method === 'POST') await json(route, { upload: { id: 'notice', status: 'created' } }, 201)
    else if (path === '/api/review-uploads/notice/content') {
      queued = true
      await json(route, { upload: { id: 'notice', status: 'review_queued', review_task_id: 72 }, task }, 202)
    } else if (path === '/api/review-tasks/72') await json(route, { task })
    else if (path === '/api/review-tasks') await json(route, { items: params.has('recent') ? [finished, failed] : queued ? [task] : [] })
    else if (path === '/api/review-runs/101') {
      const items = [...issues, { item_name: '资产配置管理' }].map(({ item_name }, i) => ({
        item_name, review_item_id: 111 + i, review_status: i === 0 ? 'passed' : 'failed', pass: i === 0,
        score: [92, 0, 72][i], reason: ['其他监控材料已提供部署证据。', '缺少该检查项对应的材料目录。', '中间件清单第 4 行引用的主机未登记。'][i],
      }))
      await json(route, { run: { id: 101, system_id: 1, run_no: 3, review_domain: 'B', review_type: 'full', status: 'failed' },
        system: systems[0], items, report: { material_preflight, check_results: items, summary: { total: 3, passed: 1, failed: 2, average_score: 54.7 } } })
    } else return false
    return true
  } })
  await submitNewUpload(page, calls)
  await page.getByText(/发现 2 条材料提醒/).first().waitFor()
  assert.equal(calls.filter(c => c.path.endsWith('/confirm')).length, 0)
  await saveScreen(page, output, 'material-toast')
  const dialog = page.getByRole('dialog', { name: '提交时的材料提醒' })
  await button(page, '查看明细').click()
  await dialog.getByText(issues[0].message).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /中间件清单/)
  await saveScreen(page, output, 'material-upload')
  await button(dialog, '查看审核任务').click()
  const active = page.locator('[data-task-id="72"]').filter({ hasText: '提交时的材料提醒' })
  await button(active, '查看明细').waitFor()
  assert.equal(await active.getByText(issues[1].message).count(), 0)
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 960 })
    const widths = await page.locator('[data-task-id] [role="group"]').evaluateAll(nodes => nodes.map(node => {
      const row = node.closest('[data-task-id]')
      const style = getComputedStyle(row)
      return row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - node.getBoundingClientRect().width
    }))
    assert.equal(widths.length, 4)
    assert.ok(widths.every(delta => Math.abs(delta) < 2), JSON.stringify(widths))
  }
  await saveScreen(page, output, 'material-tasks')
  await button(active, '查看明细').focus()
  await page.keyboard.press('Enter')
  await dialog.getByText(issues[0].message).waitFor()
  await page.setViewportSize({ width: 375, height: 812 })
  await dialog.getByText(issues[1].message).waitFor()
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'material-mobile')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await button(active, '查看明细').evaluate(el => el === document.activeElement))
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page.locator('[data-task-id="70"]'), '查看明细').click()
  const final = page.getByRole('dialog', { name: '目标域清单核对' })
  await final.getByText(/中间件清单.*B4/).waitFor()
  await saveScreen(page, output, 'material-switch')
  await button(final, '知道了').click()
  await openSystem(page, systems[0].display_name)
  await button(page, 'B 域').click()
  await button(page.getByRole('group', { name: '提交时的材料提醒' }), '查看明细').click()
  await dialog.getByText(issues[1].message).waitFor()
  await saveScreen(page, output, 'material-report-dialog')
  await button(page, '定位检查项 巡检服务').click()
  await page.getByText('缺少该检查项对应的材料目录。').first().waitFor()
  await page.getByRole('group', { name: '提交时的材料提醒' }).evaluate(el => el.scrollIntoView({ block: 'center' }))
  const reportNotice = page.getByRole('group', { name: '提交时的材料提醒' })
  assert.ok(await reportNotice.evaluate(el => Math.abs(el.clientWidth + 2 - el.parentElement.clientWidth) < 2))
  await saveScreen(page, output, 'material-report')
  assert.deepEqual(unexpected, [])
}
