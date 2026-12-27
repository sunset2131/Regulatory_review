import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'
import { submitNewUpload } from './upload-fixture.mjs'

export default async function uploadCancelRace(page) {
  for (const status of [200, 503]) {
    const scenario = await page.context().newPage()
    const errors = []
    scenario.on('pageerror', error => errors.push(error.message))
    scenario.setDefaultTimeout(12000)
    try {
      await cancelDuringRecovery(scenario, status)
      assert.deepEqual(errors, [])
    } finally {
      await scenario.close()
    }
  }
}

async function cancelDuringRecovery(page, lateStatus) {
  const session = '/api/review-uploads'
  let resolveLookup
  const lookup = new Promise(resolve => { resolveLookup = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path, method }) {
    if (path === '/api/systems/name-conflicts') await json(route, { items: [] })
    else if (path === session && method === 'POST') await json(route, { upload: { id: 'cancelled', status: 'created' } }, 201)
    else if (path === session + '/cancelled/content') await route.abort('connectionreset')
    else if (path === session + '/cancelled' && method === 'GET') resolveLookup(route)
    else if (path === session + '/cancelled' && method === 'DELETE') await json(route, { upload: { id: 'cancelled', status: 'cancelled' } })
    else return false
    return true
  } })
  const { upload } = await submitNewUpload(page, calls)
  const late = await lookup
  await button(upload, '取消上传').click()
  await upload.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => sessionStorage.getItem('handover.pendingUpload.v2.admin')), null)
  void json(late, { upload: {
    id: 'cancelled', status: 'awaiting_confirmation', legacy_office_files: ['旧.doc'],
    can_continue: true, file_name: '断线.zip', task_type: 'new_full', requested_review_domain: 'B',
  } }, lateStatus).catch(() => {})
  await button(page, '查看上传').waitFor({ state: 'detached' })
  assert.equal(await upload.count(), 0)
  await button(page, /投递纳管材料/).click()
  await upload.waitFor()
  assert.equal(await button(upload, '继续预审').count(), 0)
  assert.equal(await page.getByText(/上传失败或状态未确认/).count(), 0)
  assert.equal(await button(upload, '核对上次状态').count(), 0)
  assert.equal(await upload.getByText('断线.zip', { exact: true }).count(), 0)
  assert.deepEqual(calls.filter(c => c.path.startsWith(session)).map(c => c.method), ['POST', 'PUT', 'GET', 'DELETE'])
  assert.deepEqual(unexpected, [])
}
