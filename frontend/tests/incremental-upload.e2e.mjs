import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

export default async function incrementalUpload(page, prefix, output) {
  const systems = buildSystems(1)
  const system = systems[0]
  const session = '/api/review-uploads'
  const creates = []
  const intent = { task_type: 'existing_full', system_id: 1, material_domain_action: 'update_domain', requested_review_domain: 'B', incremental: true }
  const upload = { ...intent, id: 'update', status: 'awaiting_confirmation', file_name: '材料.zip',
    can_continue: true, legacy_office_files: ['材料/交接单.doc'], base_run_id: 109 }
  const task = { ...intent, id: 43, system_display_name: system.display_name, status: 'queued' }
  let queued = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, prefix, async intercept(route, { path, method, data }) {
    if (path === session && method === 'POST') {
      creates.push(data)
      if (creates.length === 1) await json(route, { detail: '请重新选择材料' }, 400)
      else if (creates.length === 2) {
        system.previous = [{ id: 101, system_id: 1, review_domain: 'B', run_no: 3, status: 'failed' }]
        system.latest_runs_by_domain.B = system.latest_run_id = 109
        system.run_count += 1
        await json(route, { detail: { code: 'REVIEW_BASE_RUN_STALE', message: '审核基准已过期' } }, 409)
      } else await json(route, { upload: { id: 'update', status: 'created' } }, 201)
    } else if (path === session + '/update/content' || path === session + '/update') await json(route, { upload })
    else if (path === session + '/update/confirm') {
      queued = true
      await json(route, { task }, 202)
    } else if (path === '/api/review-tasks/43') await json(route, { task })
    else if (path === '/api/review-tasks' && queued) await json(route, { items: [task] })
    else return false
    return true
  } })
  await openSystem(page, system.display_name)
  await button(page, '复审未通过项').click()
  const recheck = page.getByRole('dialog', { name: '提交整改材料复审' })
  await recheck.waitFor()
  const option = page.getByRole('checkbox', { name: '智能增量复审', exact: true })
  assert.equal(await option.count(), 0)
  await button(recheck, '取消').click()
  await button(page, '重新完整审核/新增域').click()
  const form = page.getByRole('dialog', { name: '重新完整审核/新增域', exact: true })
  assert.equal(await option.isChecked(), false)
  await option.press('Space')
  await form.getByText(/仍需上传本域完整 ZIP/).waitFor()
  const domains = form.getByRole('radiogroup', { name: '材料审核类别' })
  await domains.getByRole('radio', { name: /^M 域/ }).click()
  await button(form, '新增 M 域 材料').waitFor()
  assert.equal(await option.count(), 0)
  await form.getByRole('radio', { name: /^切换域/ }).click()
  assert.equal(await option.count(), 0)
  await domains.getByRole('radio', { name: /^B 域/ }).click()
  assert.equal(await option.isChecked(), false)
  await form.locator('input[type=file]').setInputFiles({ name: '材料.zip', mimeType: 'application/zip', buffer: Buffer.from('test') })
  await button(form, /更新 B 域.*重新完整审核/).click()
  await form.getByText('请重新选择材料').waitFor()
  const expected = { file_name: '材料.zip', file_size: 4, task_type: 'existing_full', system_id: 1,
    domain: 'B', material_domain_action: 'update_domain', base_run_id: 101, contacts: [] }
  assert.deepEqual(creates, [expected])
  await option.press('Space')
  const submit = button(form, /更新 B 域.*智能增量复审/)
  await submit.click()
  await form.getByText(/当前为第 4 轮/).waitFor()
  assert.equal(await option.isChecked(), false)
  assert.deepEqual(creates, [expected, { ...expected, incremental: true }])
  await option.check()
  assert.ok(await submit.isDisabled())
  await form.getByRole('checkbox', { name: /确认以新轮次/ }).check()
  await page.setViewportSize({ width: 375, height: 812 })
  await option.scrollIntoViewIfNeeded()
  assert.ok(await form.locator('.modal-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'incremental-upload')
  await submit.click()
  await form.getByText(/本次已申请智能增量复审/).waitFor()
  assert.deepEqual(creates[2], { ...expected, incremental: true, base_run_id: 109 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await form.getByText(/本次已申请智能增量复审/).waitFor()
  assert.equal(await option.count(), 0)
  await button(form, '继续预审').click()
  await form.waitFor({ state: 'hidden' })
  const active = page.locator('#workspace [data-task-id="43"]')
  await active.getByText(/已申请智能增量复审/).waitFor()
  await page.getByRole('navigation').getByRole('button', { name: /^审核任务/ }).first().click()
  await active.getByText(/已申请智能增量复审.*任务 #43/).waitFor()
  assert.deepEqual(calls.filter(call => call.path.startsWith(session)).map(call => call.method), ['POST', 'POST', 'POST', 'PUT', 'GET', 'POST'])
  assert.deepEqual(unexpected, [])
}
