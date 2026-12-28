import assert from 'node:assert/strict'
import { button, buildSystems, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function taskContacts(page, prefix, output) {
  const systems = buildSystems(2)
  const message = '名单已变化，审核结果已保留。请重新指定负责人，本轮未发送邮件。'
  const tasks = [{
    id: 31, task_type: 'new_full', status: 'succeeded', review_status: 'passed',
    system_display_name: systems[1].display_name, system_id: 2, review_run_id: 102,
    contact_notice: message, requested_review_domain: 'B', created_at: '2026-12-24T12:00:00Z',
  }]
  let resume
  const report = new Promise(resolve => { resume = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/review-runs/102') await report
    if (path !== '/api/review-tasks') return false
    await json(route, { items: params.get('active') === 'true' ? [] : tasks })
    return true
  } })
  await page.getByRole('navigation').getByRole('button', { name: /^审核任务/ }).first().click()
  const main = page.locator('#workspace')
  const row = main.locator('[data-task-id="31"]')
  await row.getByText(message, { exact: true }).waitFor()
  const notice = row.locator('[data-slot="alert"]').filter({ hasText: message })
  assert.ok(await notice.evaluate(el => {
    const task = el.closest('[data-task-id]')
    const style = getComputedStyle(task)
    return Math.abs(task.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - el.getBoundingClientRect().width) < 2
  }))
  await saveScreen(page, output, 'task-contacts')
  await page.setViewportSize({ width: 375, height: 812 })
  const action = button(row, '核对负责人')
  await action.click()
  try {
    await main.getByRole('heading', { name: /系统负责人/ }).waitFor({ timeout: 3000 })
    const selected = main.getByRole('tab', { name: /负责人/, selected: true })
    await selected.waitFor()
    await main.getByText('暂未选择负责人').waitFor()
    const bounds = await selected.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 375)
    assert.ok(calls.some(call => call.path === '/api/systems/2/contacts'))
    assert.ok(!calls.some(call => call.path === '/api/systems/1/contacts'))
    await saveScreen(page, output, 'task-contacts-mobile')
  } finally {
    resume()
  }
  await page.goBack()
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-task-action') === 'contacts')
  assert.ok(await action.isVisible())
  assert.deepEqual(unexpected, [])
}
