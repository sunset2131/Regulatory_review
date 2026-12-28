import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'

export default async function uploadSwitchRecovery(page) {
  const session = '/api/review-uploads/restored'
  const key = 'handover.pendingUpload.v2.admin'
  const upload = {
    id: 'restored', file_name: '替换.zip', status: 'awaiting_confirmation', legacy_office_files: ['旧.doc'],
    can_continue: true, task_type: 'existing_full', system_id: 1, material_domain_action: 'switch_domain',
    requested_review_domain: 'S-OS', source_review_domain: 'B', source_base_run_id: 88,
  }
  const stale = { detail: { code: 'REVIEW_SOURCE_BASE_RUN_STALE', message: '源域已更新' } }
  let attempts = 0
  let previews = 0
  let stage = 'confirm'
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path, method }) {
    if (path === session && method === 'GET') await json(route, { upload })
    else if (path === session + '/confirm') {
      attempts++
      if (stage === 'file') await json(route, { detail: { code: 'REVIEW_UPLOAD_FILE_MISSING', message: '文件已失效' } }, 409)
      else await json(route, stale, 409)
    } else if (path.endsWith('/domain-replacement/preview')) {
      previews++
      if (stage === 'preview') await json(route, stale, 409)
      else await json(route, {
        system_id: 1, source_review_domain: 'B', target_review_domain: 'S-OS', source_run_no: 2,
        source_base_run_id: 88, pending_mail: false, counts: {
          runs: 2, checks: 12, confirmations: 0, extractions: 1, milestones: 2, tasks: 2, uploads: 2, profiles: 1,
          notifications: 0, drafts: 0, deliveries: 0, mail_details: 0, ledger_rows: previews === 1 ? 12 : 15,
          ledger_workbooks: 2, ledger_jobs: 1,
        },
      })
    } else if (path === session && method === 'DELETE') await json(route, { upload: { ...upload, status: 'cancelled' } })
    else return false
    return true
  } })
  await page.evaluate(key => { sessionStorage[key] = 'restored' }, key)
  const dialog = page.getByRole('dialog', { name: '重新完整审核/新增域', exact: true })
  const checklist = page.getByRole('dialog', { name: '继续预审前核对替换范围' })
  const next = button(dialog, '继续预审')
  const confirmed = button(checklist, '确认切换并继续预审')
  for (stage of ['confirm', 'preview', 'missing']) {
    if (stage === 'missing') delete upload.source_base_run_id
    await page.reload({ waitUntil: 'domcontentloaded' })
    if (stage !== 'missing') await next.click()
    if (stage === 'confirm') {
      await checklist.getByText(/截至第 2 轮/).waitFor()
      assert.equal(attempts, 0)
      await confirmed.click()
      await checklist.getByText(/影响范围已变化/).waitFor()
      assert.equal(attempts, 0)
      await confirmed.click()
    }
    await dialog.getByText('需要重新核对审核范围').waitFor()
    assert.equal(await next.count(), 0)
    assert.equal(attempts, 1)
    assert.equal(previews, stage === 'confirm' ? 3 : 4)
    assert.equal(await page.evaluate(k => sessionStorage.getItem(k), key), 'restored')
  }
  stage = 'file'
  upload.source_base_run_id = 88
  await page.reload({ waitUntil: 'domcontentloaded' })
  await next.click()
  await confirmed.click()
  await dialog.getByText('暂存的压缩包已不可用').waitFor()
  assert.equal(attempts, 2)
  assert.equal(await next.count(), 0)
  await button(dialog, '修改后重新上传').click()
  await page.waitForFunction(k => !sessionStorage.getItem(k), key)
  assert.ok(calls.filter(c => c.path.endsWith('/domain-replacement/preview')).every(c => c.params.get('source_base_run_id') === '88'))
  assert.deepEqual(calls.filter(c => c.path.startsWith('/api/review-uploads') && c.method !== 'GET').map(c => c.method), ['POST', 'POST', 'DELETE'])
  assert.deepEqual(unexpected, [])
}
