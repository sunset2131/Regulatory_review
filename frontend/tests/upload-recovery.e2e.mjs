import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'

export default async function uploadRecovery(page) {
  const first = 'handover.pendingUpload.v2.first'
  const second = 'handover.pendingUpload.v2.second'
  await page.addInitScript(({ first, second }) => {
    if (sessionStorage.initialized) return
    sessionStorage.initialized = 'yes'
    sessionStorage[first] = 'awaiting'
    sessionStorage[second] = 'active'
    sessionStorage['handover.pendingUpload.v1'] = '{"id":"old","fileName":"旧材料.zip"}'
  }, { first, second })

  let owner = 'first'
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const state = key => page.evaluate(item => sessionStorage.getItem(item), key)
  let stage = 'waiting'
  let release
  const old = new Promise(resolve => { release = resolve })
  const task = {
    id: 54, status: 'queued', task_type: 'existing_full', system_id: 1, system_display_name: '巡检系统001',
    source_file_name: '已完成投递.zip', requested_review_domain: 'B', created_at: '2026-12-26T10:15:00',
  }
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path, method }) {
    if (path === '/api/auth/session') {
      await json(route, { username: owner, state: 'authenticated' })
    } else if (path === '/api/review-uploads/awaiting' && method === 'GET') {
      if (stage === 'waiting') await old
      await json(route, { upload: {
        id: 'awaiting', status: 'awaiting_confirmation', task_type: 'new_full', requested_system_name: '旧文档系统',
        requested_review_domain: 'S-OS', file_name: '等待确认.zip', file_size: 4096, can_continue: true,
        legacy_office_files: ['材料/旧文档.doc'],
      } }).catch(() => {})
    } else if (path === '/api/review-uploads/active' && method === 'GET') {
      await json(route, { upload: {
        id: 'active', task_type: 'existing_full', system_id: 1, requested_review_domain: 'B', file_name: '已完成投递.zip',
        status: stage === 'queued' ? 'review_queued' : 'validating', review_task_id: stage === 'queued' ? task.id : null,
      } })
    } else if (path === '/api/review-uploads/active' && method === 'DELETE') {
      stage = 'queued'
      await json(route, { detail: '已入队' }, 409)
    } else if (path === '/api/review-tasks/54') {
      await json(route, { task })
    } else if (path === '/api/review-tasks' && stage === 'queued') {
      await json(route, { items: [task] })
    } else if (path === '/api/review-uploads/expired') {
      await json(route, { detail: '会话已过期' }, 404)
    } else return false
    return true
  } })

  const uploadCalls = () => calls.filter(call => call.path.startsWith('/api/review-uploads/'))
  const mutations = () => uploadCalls().filter(call => call.method !== 'GET')
  await page.waitForFunction(() => !sessionStorage.getItem('handover.pendingUpload.v1'))
  await page.getByText('暂无审核任务').waitFor()
  assert.equal(uploadCalls().some(c => c.path.endsWith('/awaiting')), true)
  owner = 'second'
  await focus()
  await button(page, '取消上次上传').waitFor()
  release()
  assert.equal(await state(first), 'awaiting')
  assert.equal(await state(second), 'active')
  assert.equal(mutations().length, 0)
  await button(page, '取消上次上传').click()
  await page.getByText('已恢复上次上传', { exact: true }).waitFor()
  assert.equal(await state(second), null)
  assert.equal(await state(first), 'awaiting')
  assert.equal(mutations().length, 1)
  assert.equal(mutations()[0].method, 'DELETE')
  assert.equal(mutations()[0].path, '/api/review-uploads/active')
  assert.equal(await page.getByText('材料/旧文档.doc').count(), 0)

  owner = 'first'
  await focus()
  await page.getByText('材料/旧文档.doc').waitFor()
  await button(page, '继续预审').waitFor()
  await page.reload()
  await button(page, '继续预审').waitFor()
  assert.equal(mutations().length, 1, '恢复旧 Office 清单不得重新发送确认、上传或取消请求')
  await page.evaluate(key => { sessionStorage[key] = 'expired' }, first)
  await page.reload()
  await page.getByText('上次上传会话已过期', { exact: true }).waitFor()
  assert.equal(await state(first), null)
  assert.equal(mutations().length, 1)
  assert.deepEqual(unexpected, [])
}
