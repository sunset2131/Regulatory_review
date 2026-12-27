import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

export default async function uploadBasis(page) {
  const systems = buildSystems(1)
  const session = '/api/review-uploads'
  const creates = []
  const stale = { code: 'REVIEW_RECHECK_BASIS_STALE', message: '复审基准已变化' }
  let received
  const pendingContent = new Promise(resolve => { received = resolve })
  const advance = id => {
    systems[0].latest_run_id = id
    systems[0].latest_runs_by_domain.B = id
    systems[0].run_count += 1
  }
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, method, data }) {
    if (path === session && method === 'POST') {
      creates.push(data.base_run_id)
      if (creates.length === 1) {
        advance(107)
        await json(route, { detail: stale }, 409)
      } else await json(route, { upload: { id: creates.length === 2 ? 'old' : 'race', status: 'created' } }, 201)
    } else if (path === session + '/old/content' && method === 'PUT') {
      advance(111)
      await json(route, { detail: stale }, 409)
    } else if (path === session + '/old') {
      await json(route, { upload: { id: 'old', status: 'failed', error_code: stale.code, error_message: stale.message } })
    } else if (path === session + '/race/content' && method === 'PUT') received(route)
    else if (path === session + '/race' && method === 'DELETE') await json(route, { detail: '已经入队' }, 409)
    else if (path === session + '/race' && method === 'GET') {
      await json(route, { upload: { id: 'race', status: 'review_queued', review_task_id: 71 } })
    } else if (path === '/api/review-tasks/71') await json(route, { detail: '任务已不可用' }, 404)
    else return false
    return true
  } })
  await openSystem(page, systems[0].display_name)
  const recheck = button(page, '复审未通过项')
  await recheck.click()
  const dialog = page.getByRole('dialog', { name: '提交整改材料复审' })
  await dialog.locator('input[type=file]').setInputFiles({ name: '复审.zip', mimeType: 'application/zip', buffer: Buffer.from('test') })
  const start = button(dialog, /开始复审/)
  const accepted = dialog.getByRole('checkbox', { name: /确认只复审新轮次/ })
  for (const round of [4, 5]) {
    await start.click()
    await dialog.getByText(new RegExp('当前为第 ' + round + ' 轮')).waitFor()
    assert.equal(creates.length, round - 3)
    assert.equal(await accepted.isChecked(), false)
    assert.ok(await start.isDisabled())
    await accepted.check()
  }
  await start.click()
  const pending = await pendingContent
  await button(dialog, '取消上传').click()
  await page.getByText('任务记录已变化', { exact: true }).waitFor()
  // 浏览器已取消内容请求，迟到的拦截器结束动作不参与任务状态判定。
  void pending.abort().catch(() => {})
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(creates, [101, 107, 111])
  assert.deepEqual(calls.filter(c => c.path.startsWith(session)).map(c => c.method), ['POST', 'POST', 'PUT', 'GET', 'POST', 'PUT', 'DELETE', 'GET'])
  assert.equal(await page.evaluate(() => sessionStorage.getItem('handover.pendingUpload.v2.admin')), null)
  assert.equal(await page.getByText(/上传会话已不存在/).count(), 0)
  await recheck.click()
  await dialog.waitFor()
  assert.ok(await start.isDisabled())
  assert.equal(await accepted.count(), 0)
  assert.deepEqual(unexpected, [])
}
