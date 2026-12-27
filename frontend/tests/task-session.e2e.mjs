import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'

function gate() {
  let release
  const wait = new Promise(resolve => { release = resolve })
  return { wait, release }
}

export default async function taskSession(page) {
  const check = gate()
  const holding = gate()
  const stale = gate()
  let identity = 'user-A'
  let mode = 'start'
  const { calls, unexpected } = await mockWorkspace(page, {
    async intercept(route, { path, params }) {
      const current = mode
      const owner = identity
      if (path === '/api/auth/session') {
        if (current === 'checking') await check.wait
        if (current === 'offline') await json(route, { detail: '暂不可用' }, 503)
        else await json(route, { state: 'authenticated', username: owner })
        return true
      }
      if (path !== '/api/review-tasks') return false
      if (current === 'old-request' && params.has('recent')) {
        holding.release()
        await stale.wait
      }
      const task = {
        id: owner === 'user-A' ? 41 : 42, status: 'failed', task_type: 'new_full',
        system_display_name: owner + ' 的任务', error_message: '处理异常',
        created_at: '2026-12-23T14:50:00Z',
      }
      if (current === 'old-request') task.system_display_name = '迟到的旧记录'
      await json(route, { items: current === 'start' || params.has('active') ? [] : [task] })
      return true
    },
  })
  const counts = () => ['auth/session', 'review-tasks'].map(name => calls.filter(call => call.path === '/api/' + name).length)
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('暂无审核任务').waitFor()
  assert.deepEqual(counts(), [1, 2])

  // 两个事件和多次获焦只启动一次检查。身份核验回包前不能发业务请求。
  mode = 'checking'
  const requested = page.waitForRequest(req => req.url().endsWith('/auth/session'))
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
  })
  await requested
  await page.getByText('正在校验登录状态…').waitFor()
  assert.equal(await page.locator('#workspace').isVisible(), false)
  assert.deepEqual(counts(), [2, 2])
  check.release()
  await page.getByText('user-A 的任务', { exact: true }).waitFor()
  assert.deepEqual(counts(), [2, 4])

  mode = 'old-request'
  const isRecent = req => new URL(req.url()).searchParams.has('recent')
  await focus()
  const untilHeld = setTimeout(() => holding.release(false), 10000)
  const held = await holding.wait
  clearTimeout(untilHeld)
  assert.notEqual(held, false, '获焦后未读取近期任务')
  mode = 'offline'
  await focus()
  const retry = button(page, '重新检查连接')
  await retry.waitFor()
  assert.equal(await page.locator('#workspace').isVisible(), false)
  assert.deepEqual(counts(), [4, 6])
  identity = 'user-B'
  mode = 'new-account'
  await retry.click()
  await page.getByText('user-B 的任务', { exact: true }).waitFor()
  assert.deepEqual(counts(), [5, 8], '新账号只进行一次工作区首载')
  const delayed = page.waitForResponse(isRecent)
  stale.release()
  await (await delayed).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.getByText(/user-A|迟到的旧记录/).count(), 0)
  assert.equal(await page.getByText('user-B 的任务', { exact: true }).count(), 1)
  assert.ok(calls.every(call => call.method === 'GET'))
  assert.deepEqual(unexpected, [])
}
