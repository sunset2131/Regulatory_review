import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'
import { submitNewUpload } from './upload-fixture.mjs'

export default async function uploadDisconnect(page) {
  const session = '/api/review-uploads'
  let reads = 0
  const task = { id: 72, status: 'queued', task_type: 'new_full', requested_system_name: '中断恢复', requested_review_domain: 'B' }
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path, method }) {
    if (path === '/api/systems/name-conflicts') await json(route, { items: [] })
    else if (path === session && method === 'POST') await json(route, { upload: { id: 'interrupted', status: 'created' } }, 201)
    else if (path === session + '/interrupted/content' && method === 'PUT') await route.abort('connectionreset')
    else if (path === session + '/interrupted' && method === 'GET') {
      reads += 1
      if (reads === 1) await json(route, { detail: '连接中断' }, 503)
      else await json(route, { upload: {
        id: 'interrupted', status: reads === 2 ? 'validating' : 'review_queued', review_task_id: reads === 2 ? null : task.id,
        file_name: '断线.zip', task_type: 'new_full', requested_review_domain: 'B', requested_system_name: '中断恢复',
      } })
    } else if (path === '/api/review-tasks/72') await json(route, { task })
    else if (path === '/api/review-tasks' && reads >= 3) await json(route, { items: [task] })
    else return false
    return true
  } })

  const { upload, start } = await submitNewUpload(page, calls)
  await upload.getByText(/上传状态尚未确认/).first().waitFor()
  assert.ok(await start.isDisabled())
  assert.ok(await button(upload, '更换文件').isDisabled())
  assert.equal(await button(upload, '取消上次上传').count(), 0)
  const check = button(upload, '核对上次状态')
  await check.evaluate(element => { element.click(); element.click() })
  await button(upload, '取消上次上传').waitFor()
  assert.equal(reads, 2)
  await check.click()
  await page.getByText('已恢复上次上传', { exact: true }).waitFor()
  assert.equal(await button(upload, '取消上次上传').count(), 0)
  await upload.waitFor({ state: 'detached' })
  await button(page, /投递纳管材料/).click()
  await upload.waitFor()
  assert.equal(await upload.getByText('断线.zip', { exact: true }).count(), 0)
  assert.ok(await start.isDisabled())
  assert.equal(await page.evaluate(() => sessionStorage.getItem('handover.pendingUpload.v2.admin')), null)
  assert.deepEqual(calls.filter(c => c.path.startsWith(session)).map(c => c.method), ['POST', 'PUT', 'GET', 'GET', 'GET'])
  assert.deepEqual(unexpected, [])
}
