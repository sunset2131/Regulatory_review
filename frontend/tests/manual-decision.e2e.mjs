import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

export default async function manualDecision(page) {
  const systems = buildSystems()
  systems[0].previous = [{ id: 81, run_no: 2, review_domain: 'B', status: 'failed', review_type: 'full' }]
  let releaseTimeout
  let posts = 0
  let releaseRefresh
  let releaseReload
  let firstReload = true
  let failedRead = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, call) {
    if (call.path.endsWith('/force-pass')) {
      posts++
      if (posts === 1) await route.abort()
      else if (posts === 2) {
        await new Promise(resolve => { releaseTimeout = resolve })
        await json(route, {}, 504)
      }
      else {
        Object.assign(systems[0], {
          latest_run_id: 201, latest_runs_by_domain: { B: 201 }, run_count: 4, latest_status: 'passed', latest_review_type: 'force_pass',
          previous: [{ id: 101, run_no: 3, review_domain: 'B', status: 'failed' }],
        })
        await json(route, { run: { id: 201, status: 'passed', review_domain: 'B', run_no: 4 } })
      }
      return true
    }
    if (posts === 1 && firstReload && call.path === '/api/systems') {
      firstReload = false
      await new Promise(resolve => { releaseReload = resolve })
    }
    if (posts === 3 && !failedRead && call.path === '/api/systems') {
      failedRead = true
      await new Promise(resolve => { releaseRefresh = resolve })
      await json(route, { detail: '模拟网络中断' }, 503)
      return true
    }
  } })
  await openSystem(page, '巡检系统001')
  const open = button(page, '人工确认通过')
  const approve = button(page, '确认通过并通知负责人')
  const reload = button(page, '刷新审核结果')
  for (let attempt = 1; attempt <= 2; attempt++) {
    await open.click()
    await page.getByLabel('确认说明').fill('已现场核对备案材料')
    await approve.click()
    if (attempt === 2) {
      const timedOut = page.waitForResponse(r => r.url().includes('force-pass') && r.status() === 504)
      await button(page, /第 2 轮/).click()
      releaseTimeout()
      await timedOut
      await button(page, /第 3 轮/).click()
      await open.click()
    }
    await page.getByText(/确认结果未知/).waitFor()
    assert.equal(await approve.isVisible(), false)
    assert.ok(await open.isDisabled())
    if (attempt === 1) {
      await button(page, '取消').click()
      await open.click()
      assert.equal(await approve.isVisible(), false)
    }
    const loaded = page.waitForResponse(r => r.url().includes('/systems/1/runs'))
    const request = page.waitForRequest(r => r.url().endsWith('/api/systems'))
    await reload.click()
    await request
    if (attempt === 1) {
      assert.ok(await open.isDisabled())
      assert.ok(await reload.isDisabled())
      releaseReload()
    }
    await loaded
    assert.equal(posts, attempt)
  }
  await open.click()
  await page.getByLabel('确认说明').fill('已现场核对备案材料')
  await approve.click()
  await page.getByText(/人工确认已生效，正在刷新审核结果/).waitFor()
  assert.equal(await open.isDisabled(), true)
  releaseRefresh()
  await page.getByText(/最新结果尚未加载/).waitFor()
  assert.equal(await open.isDisabled(), true)
  assert.equal(calls.filter(call => call.path === '/api/review-runs/201').length, 0)
  const report = page.waitForResponse(r => r.url().includes('/review-runs/201'))
  await reload.click()
  await report
  await page.getByText(/最新结果尚未加载/).waitFor({ state: 'hidden' })
  assert.equal(posts, 3, 'refresh only repeats GET')
  assert.equal(await open.isVisible(), false)
  await page.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.deepEqual(unexpected, [])
}
