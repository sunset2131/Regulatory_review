import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

function gate() {
  let release
  const wait = new Promise(resolve => { release = resolve })
  return { wait, release }
}

export default async function workbenchTasks(page, prefix, output) {
  const systems = buildSystems()
  systems[3].previous = [{ id: 204, system_id: 4, review_domain: 'B', run_no: 2, status: 'failed', average_score: 0 }]
  const base = { task_type: 'existing_full', created_at: '2026-12-12T09:30:00', requested_review_domain: 'B' }
  const queued = Array.from({ length: 6 }, (_, i) => ({
    ...base, id: i + 1, system_display_name: '待审核系统' + (i + 1), status: 'queued',
  }))
  const running = {
    ...base, id: 77, status: 'running', system_display_name: '库存系统', source_file_name: '库存系统.zip',
    total_files: 7, completed_files: 3, total_items: 10, phase_label: '读取材料',
  }
  const failed = { ...base, id: 88, created_at: '2026-12-12T09:31:00', status: 'failed', system_display_name: '报表系统', error_message: '压缩包无法解析。' }
  const rejected = {
    ...base, id: 89, status: 'succeeded', system_id: 4, system_display_name: '巡检系统004', review_run_id: 204,
    review_status: 'failed', run_no: 2, average_score: 0,
  }
  const unknown = { ...base, id: 90, status: 'succeeded', system_display_name: '旧任务', review_run_id: 501 }
  const active = [...queued, running]
  const recent = [...queued, running, rejected, unknown, failed]
  const initial = gate()
  const stale = gate()
  const result = gate()
  const delayed = gate()
  const empty = gate()
  let phase = 'initial'
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    const step = phase
    if (path === '/api/review-tasks/77') {
      if (step === 'missing-result') {
        await result.wait
        await json(route, { detail: '结果暂无法读取。' }, 503)
      } else await json(route, { task: { ...rejected, id: 77, source_file_name: running.source_file_name } })
      return true
    }
    if (path !== '/api/review-tasks') return false
    const isActive = params.get('active') === 'true'
    if (step === 'initial' && !isActive) await initial.wait
    if (step === 'empty' && !isActive) await empty.wait
    if (step === 'stale' && !isActive) {
      phase = 'recent-error'
      await stale.wait
    }
    if (step === 'retry-result' && !isActive) await delayed.wait
    if ((step === 'active-error' && isActive) || (step === 'recent-error' && !isActive)) {
      await json(route, { detail: isActive ? '活动队列不可用。' : '最近记录不可用。' }, 503)
    } else {
      let items = isActive ? active : recent
      if (step === 'stale') items = isActive ? active : []
      if (step === 'one') items = [running]
      if (step === 'missing-result' || step === 'empty') items = []
      if (step === 'retry-result') items = isActive ? [] : [running, unknown]
      await json(route, { items })
    }
    return true
  } })

  const tasks = page.getByRole('list', { name: '任务摘要' })
  const count = page.getByRole('region', { name: '审核统计' }).getByRole('button', { name: /处理中/ })
  const rows = tasks.getByRole('listitem')
  const row = id => tasks.locator('[data-task-id="' + id + '"]')
  const retry = button(page, '重新加载任务')
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await row(77).waitFor()
  await page.getByText('正在加载最近任务').waitFor({ state: 'attached' })
  assert.match(await count.innerText(), /审核中 1 · 排队 6/)
  assert.equal(await rows.count(), 3)
  assert.match(await rows.first().innerText(), /3\/7 个文件/)
  assert.doesNotMatch(await rows.first().innerText(), /0\/10 个检查项/)
  initial.release()
  await row(88).getByText('处理失败').waitFor()
  assert.equal(await rows.count(), 3)
  assert.equal(await rows.last().getAttribute('data-task-id'), '88')
  assert.doesNotMatch(await tasks.innerText(), /压缩包无法解析/)
  const detail = button(row(88), '报表系统 任务详情')
  await detail.press('Space')
  assert.match(await row(88).innerText(), /压缩包无法解析/)
  await detail.press('Enter')
  assert.equal(await detail.getAttribute('aria-expanded'), 'false')
  assert.equal(await row(77).count(), 1)
  assert.equal(await tasks.getByRole('button', { name: '查看报告' }).count(), 0)
  assert.equal(calls.find(c => c.params.get('recent') === 'true').params.get('limit'), '20')
  assert.ok(!calls.some(c => c.path.includes('/review-runs/') || c.path.endsWith('/runs')))
  await saveScreen(page, output, 'workbench-tasks-queue')
  await page.setViewportSize({ width: 1280, height: 720 })
  const failedBox = await row(88).boundingBox()
  assert.ok(failedBox.y >= 0 && failedBox.y + failedBox.height <= 720, '长队列仍须在首屏显示执行失败')

  // 焦点刷新先发出的近期响应晚到，不得清掉后一轮失败。另一路保持可用。
  phase = 'stale'
  const isRecent = req => new URL(req.url()).searchParams.get('recent') === 'true'
  const requested = page.waitForRequest(isRecent)
  await refresh()
  await requested
  await refresh()
  await page.getByText(/最近记录不可用/).waitFor()
  const late = page.waitForResponse(res => isRecent(res) && res.ok())
  stale.release()
  await (await late).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.ok(await page.getByText(/最近记录不可用/).isVisible())
  assert.equal(await row(88).count(), 0)
  assert.ok(await row(77).isVisible())

  phase = 'active-error'
  await retry.click()
  await page.getByText(/活动队列不可用/).waitFor()
  await count.getByText('—', { exact: true }).waitFor()
  await row(89).waitFor()
  assert.equal(await row(77).count(), 0)
  assert.match(await row(89).innerText(), /已完成/)
  assert.match(await row(89).innerText(), /材料未通过/)
  assert.match(await row(89).innerText(), /0\.0 分/)
  assert.doesNotMatch(await row(90).innerText(), /材料通过|材料未通过|0\.0 分|查看报告/)
  assert.equal(await tasks.getByRole('button', { name: '查看报告' }).count(), 1)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await row(89).scrollIntoViewIfNeeded()
  assert.ok(await tasks.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'workbench-tasks-mobile')

  // 丢失终态的任务可重试。重试中已查到的终态不能被稍后返回的旧队列覆盖。
  phase = 'one'
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await row(77).waitFor()
  phase = 'missing-result'
  await refresh()
  await page.getByText('正在加载最近任务').waitFor({ state: 'attached' })
  assert.equal(await page.getByText('暂无审核任务').count(), 0)
  result.release()
  await page.getByText(/结果暂无法读取/).waitFor()
  assert.equal(await page.getByText('暂无审核任务').count(), 0)
  phase = 'retry-result'
  await retry.click()
  const report = row(77).locator('[data-task-report="77"]')
  await report.waitFor()
  delayed.release()
  await row(90).waitFor()
  assert.equal(await row(77).count(), 1)
  assert.match(await row(77).innerText(), /材料未通过/)
  assert.equal(await retry.count(), 0)
  await report.press('Enter')
  await page.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.deepEqual(calls.filter(c => c.path.includes('/review-runs/')).map(c => c.path), ['/api/review-runs/204'])
  await page.goBack()
  await report.waitFor()
  assert.ok(await report.evaluate(el => el === document.activeElement))
  phase = 'empty'
  await page.reload({ waitUntil: 'domcontentloaded' })
  await count.getByText('0', { exact: true }).waitFor()
  assert.equal(await page.getByText('暂无审核任务').count(), 0)
  empty.release()
  await page.getByText('暂无审核任务').waitFor()
  assert.deepEqual(unexpected, [])
}
