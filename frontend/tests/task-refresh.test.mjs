import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import axios from 'axios'
import { effectScope } from 'vue'

// 只推进任务模块的时钟，HTTP 响应仍由真实的客户端和拦截器处理。
let serve
axios.defaults.adapter = async config => {
  const data = await serve(config.url, config.params)
  return { data, config, headers: {}, status: 200, statusText: 'OK' }
}
const { useReviewTasks } = await import('../src/composables/useReviewTasks.js')

function harness(t, respond, onTerminal) {
  const scope = effectScope()
  let now = 1000
  let timer = 0
  const timers = new Map()
  const notifications = []
  const calls = []
  const originalNow = Date.now
  Date.now = () => now
  globalThis.window = {
    setTimeout(callback, delay) {
      timers.set(++timer, { at: now + delay, callback })
      return timer
    },
    clearTimeout(id) { timers.delete(id) },
  }
  t.after(() => {
    scope.stop()
    Date.now = originalNow
    delete globalThis.window
    assert.equal(timers.size, 0)
  })
  serve = (path, params) => {
    const type = params?.active ? 'active' : params?.recent ? 'recent' : path
    calls.push(type)
    return respond(type)
  }
  const tasks = scope.run(() => useReviewTasks({ onTaskTerminal(task) {
    notifications.push(task.id)
    return onTerminal?.(task)
  } }))
  async function tick(ms) {
    const target = now + ms
    let remaining = 100
    while (timers.size) {
      const [id, entry] = [...timers].sort(([, a], [, b]) => a.at - b.at)[0]
      if (entry.at > target) break
      assert.ok(--remaining > 0, '任务轮询不能空转')
      now = entry.at
      timers.delete(id)
      entry.callback()
      await settle()
    }
    now = target
  }
  return { tasks, tick, calls, notifications }
}

const running = { id: 42, status: 'running', created_at: '2026-12-25T12:00:00Z' }
const result = { ...running, status: 'succeeded', review_status: 'failed', average_score: 0 }
function failed(status, seconds = 0) {
  throw Object.assign(new Error('模拟服务错误'), {
    response: { status, headers: { 'retry-after': seconds }, data: { detail: '暂时不可用' } },
  })
}

test('合并自动触发和手动并发，两个列表各自遵守 Retry-After', async t => {
  let blocked = true
  const { tasks, tick, calls } = harness(t, type => {
    if (blocked) failed(429, type === 'active' ? 8 : 6)
    return { items: [] }
  })
  await tasks.start()
  assert.equal(calls.length, 2)
  blocked = false
  tasks.pauseTaskRefresh()
  tasks.resumeTaskRefresh()
  await tasks.refreshTaskLists({ automatic: true })
  await tasks.refreshTaskLists()
  await tick(5999)
  assert.equal(calls.length, 2)
  await tick(1)
  assert.equal(calls.at(-1), 'recent')
  assert.equal(tasks.recentError.value, '')
  assert.match(tasks.activeError.value, /暂时不可用/)
  await tick(2000)
  assert.equal(calls.length, 4)
  assert.equal(tasks.activeError.value, '')
  for (let i = 0; i < 6; i++) tasks.refreshTaskLists({ automatic: true })
  await tick(500)
  assert.equal(calls.length, 6)
  await Promise.all([tasks.refreshTaskLists(), tasks.refreshTaskLists(), tasks.refreshTaskLists()])
  assert.equal(calls.length, 8)
  await tick(60000)
  assert.equal(calls.length, 8, '空队列无需持续轮询')
})

test('队列清空后独立重试结果，隐藏期间保留退避，迟到的活动记录不触发二次通知', async t => {
  let active = true
  let attempts = 0
  const { tasks, tick, notifications } = harness(t, type => {
    if (type === 'active' || type === 'recent') return { items: active ? [running] : [] }
    assert.equal(type, '/review-tasks/42')
    if (++attempts === 1) failed(429, 12)
    return { task: result }
  })
  await tasks.start()
  active = false
  await tick(3000)
  assert.match(tasks.terminalError.value, /暂时不可用/)
  await tasks.refreshTaskLists()
  tasks.pauseTaskRefresh()
  await tick(10000)
  tasks.resumeTaskRefresh()
  await tick(1999)
  assert.equal(attempts, 1)
  await tick(1)
  assert.equal(attempts, 2)
  assert.deepEqual(notifications, [42])
  assert.equal(tasks.terminalError.value, '')
  active = true
  await tasks.refreshTaskLists()
  assert.deepEqual(tasks.activeTasks.value, [])
  assert.equal(tasks.recentTasks.value[0].review_status, 'failed')
  assert.equal(tasks.recentTasks.value[0].average_score, 0)
  await tick(30000)
  assert.deepEqual(notifications, [42])
})

test('终态查询达到上限后仅手动重试，停止后迟到结果无效', async t => {
  let attempts = 0
  let release
  const delayed = new Promise(resolve => { release = resolve })
  let active = true
  const { tasks, tick, notifications } = harness(t, type => {
    if (type === 'active' || type === 'recent') return { items: active ? [running] : [] }
    if (++attempts <= 3) failed(503)
    return delayed
  })
  await tasks.start()
  active = false
  await tick(60000)
  tasks.refreshTaskLists({ automatic: true })
  await tick(30000)
  assert.equal(attempts, 3)
  assert.match(tasks.terminalError.value, /暂时不可用/)
  const retry = tasks.refreshTaskLists()
  await settle()
  assert.equal(attempts, 4)
  tasks.stop()
  release({ task: result })
  await retry
  assert.deepEqual(notifications, [])
  assert.equal(tasks.latestAnnouncement.value, '')
})

test('已删除的任务清理旧记录，列表迟到和手动刷新都不再触发详情重试', async t => {
  const history = { ...result, id: 30 }
  let release
  const stale = new Promise(resolve => { release = resolve })
  let stage = 'start'
  const { tasks, tick, calls, notifications } = harness(t, type => {
    if (type === 'active') return { items: stage === 'gone' ? [] : [running] }
    if (type === 'recent') return stage === 'gone' ? stale : { items: [running, history] }
    failed(404)
  })
  await tasks.start()
  stage = 'gone'
  const refresh = tasks.refreshTaskLists()
  await settle()
  assert.equal(tasks.terminalError.value, '')
  assert.deepEqual(tasks.recentTasks.value.map(item => item.id), [30])
  release({ items: [running, history] })
  await refresh
  await tick(60000)
  stage = 'stale'
  await tasks.refreshTaskLists()
  await tick(30000)
  assert.deepEqual(tasks.activeTasks.value, [])
  assert.deepEqual(tasks.recentTasks.value.map(item => item.id), [30])
  assert.equal(calls.filter(type => type === '/review-tasks/42').length, 1)
  assert.deepEqual(notifications, [])
})

for (const late of ['503', '404', 'failed']) {
  test('近期列表确认终态后只通知一次，忽略更晚的详情 ' + late, async t => {
    let release
    const delayed = new Promise(resolve => { release = resolve })
    const history = { ...result, id: 41 }
    const confirmed = { ...result, system_id: 1, review_run_id: 107 }
    let active = true
    const { tasks, tick, calls, notifications } = harness(t, async type => {
      if (type === 'active') return { items: active ? [running] : [] }
      if (type === 'recent') return { items: [active ? running : confirmed, history] }
      await delayed
      if (late === 'failed') return { task: { ...running, status: 'failed' } }
      failed(Number(late))
    })
    await tasks.start()
    assert.deepEqual(notifications, [])
    active = false
    const inFlight = tasks.refreshActive()
    await settle()
    assert.equal(calls.at(-1), '/review-tasks/42')
    await tasks.refreshRecent()
    assert.deepEqual(notifications, [42])
    release()
    await inFlight
    assert.equal(tasks.terminalError.value, '')
    assert.deepEqual(tasks.recentTasks.value, [confirmed, history])
    await tasks.refreshTaskLists()
    await tick(30000)
    assert.deepEqual(notifications, [42])
    assert.equal(calls.filter(type => type === '/review-tasks/42').length, 1)
  })
}

test('近期列表接手退避中的任务结果，另一任务仍按原计划重试', async t => {
  const other = { ...running, id: 43 }
  let active = true
  let retry = false
  const { tasks, tick, notifications, calls } = harness(t, type => {
    if (type === 'active') return { items: active ? [running, other] : [] }
    if (type === 'recent') return { items: active ? [] : [result] }
    if (retry && type === '/review-tasks/43') return { task: { ...result, id: 43 } }
    failed(429, 12)
  })
  await tasks.start()
  active = false
  await tick(3000)
  assert.match(tasks.terminalError.value, /暂时不可用/)
  await tasks.refreshRecent()
  assert.deepEqual(notifications, [42])
  assert.match(tasks.terminalError.value, /暂时不可用/)
  retry = true
  await tick(12000)
  assert.deepEqual(notifications, [42, 43])
  assert.equal(tasks.terminalError.value, '')
  assert.equal(calls.filter(type => type === '/review-tasks/42').length, 1)
  assert.equal(calls.filter(type => type === '/review-tasks/43').length, 2)
})

test('近期终态先于活动列表返回时，迟到的活动快照不再复活任务', async t => {
  let release
  const delayed = new Promise(resolve => { release = resolve })
  let active = true
  const { tasks, tick, notifications, calls } = harness(t, type => {
    if (type === 'active' && !active) return delayed
    return { items: active ? [running] : [result] }
  })
  await tasks.start()
  active = false
  const refresh = tasks.refreshTaskLists()
  await settle()
  assert.deepEqual(notifications, [42])
  release({ items: [running] })
  await refresh
  await tick(30000)
  assert.deepEqual(tasks.activeTasks.value, [])
  assert.deepEqual(notifications, [42])
  assert.equal(calls.filter(type => type === 'active').length, 2)
})

test('同批多个任务先全部确认再逐一通知，首个系统刷新期间其余结果不会被迟到的 404 删除', async t => {
  let releaseDetail, releaseRefresh
  const detail = new Promise(resolve => { releaseDetail = resolve })
  const refresh = new Promise(resolve => { releaseRefresh = resolve })
  let active = true
  const { tasks, notifications } = harness(t, async type => {
    if (active) return { items: [running, { ...running, id: 43 }] }
    if (type === 'active') return { items: [] }
    if (type === 'recent') return { items: [result, { ...result, id: 43 }] }
    await detail
    failed(404)
  }, task => task.id === 43 ? refresh : undefined)
  await tasks.start()
  active = false
  const oldDetail = tasks.refreshActive()
  await settle()
  const list = tasks.refreshRecent()
  await settle()
  releaseDetail()
  await settle()
  assert.deepEqual(notifications, [43])
  assert.deepEqual(tasks.recentTasks.value.map(task => task.id), [43, 42])
  tasks.pauseTaskRefresh()
  releaseRefresh()
  await Promise.all([list, oldDetail])
  assert.deepEqual(notifications, [43], '获焦校验身份前暂缓第二个任务通知')
  tasks.resumeTaskRefresh()
  await settle()
  assert.deepEqual(notifications, [43, 42])
})
