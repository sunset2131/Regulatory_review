import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

const history = '/api/systems/1/milestones'
const event = (root, id) => root.locator('[data-event="' + id + '"]')
const created = '2026-12-12T09:30:00Z'

export default async function milestoneHistory(page, prefix, output) {
  const systems = buildSystems(2)
  systems[0].previous = [{ id: 91, system_id: 1, run_no: 2, domain_run_no: 2, status: 'passed', review_domain: 'B', review_type: 'force_pass', failed: 1 }]
  systems[0].domain_summaries = {
    B: { run_id: 101, review_domain: 'B', status: 'passed', failed: 2, total: 5, review_type: 'force_pass', average_score: 0,
      run_no: 3, domain_run_no: 3, created_at: created },
  }
  systems[0].latest_task = { id: 501, review_domain: 'M', status: 'failed', material_domain_action: 'add_domain', updated_at: created }
  const latest = {
    event_id: 'run:101', system: { id: 1 }, review_run_id: 101, review_domain: 'B', run_no: 3, domain_run_no: 3,
    review_status: 'passed', processing_status: 'succeeded', summary_status: 'failed', event_at: created,
    has_details: true, source_file_name: '业务资料.zip', error: { message: '暂未生成进度说明' },
  }
  const old = {
    ...latest, event_id: 'run:91', review_run_id: 91, run_no: 2, domain_run_no: 2, review_status: 'passed',
    summary_status: 'ready', summary_text: '上一轮预警和未通过项', source_file_name: '归档材料'.repeat(20) + '.zip', error: null,
  }
  const failedTask = {
    event_id: 'task:501', task_id: 501, system: { id: 1 }, review_domain: 'M', processing_status: 'failed',
    error: { message: '目标域材料不符' }, event_at: created,
  }
  let fail = true
  let expired = true
  let nextFail = true
  let retryCount = 0
  let detailCount = 0
  let unblock
  let release
  let hold = false
  let delayed = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params, method }) {
    if (path === history) {
      assert.equal(params.get('view'), 'feed')
      if (fail) {
        fail = false
        await json(route, { detail: '读取历史暂时失败' }, 503)
      } else if (params.has('cursor')) {
        assert.equal(params.get('cursor'), 'second-page')
        if (expired) {
          expired = false
          await json(route, { detail: '进度分页已失效，请重新加载。' }, 400)
        } else if (nextFail) {
          nextFail = false
          await json(route, { detail: '加载下一页失败' }, 503)
        } else await json(route, { items: [old], total: 3, has_more: false })
      } else if (params.has('event_id')) {
        assert.deepEqual(params.getAll('event_id'), ['run:101'])
        await json(route, { items: [{ ...latest, summary_status: 'ready', summary_text: '重新生成的当前轮次说明', error: null }] })
      } else if (params.get('review_domain') === 'M' && hold) {
        delayed = true
        await new Promise(resolve => { unblock = resolve })
        await json(route, { items: [failedTask], total: 1 }).catch(() => {})
      } else if (params.get('review_domain') === 'B') {
        await json(route, { items: [old], total: 1, has_more: false })
      } else if (params.get('review_domain') === 'S') {
        await json(route, { items: [], total: 0 })
      } else {
        await json(route, {
          items: [failedTask, latest], total: 3, next_cursor: 'second-page', has_more: true,
          current: failedTask, current_by_domain: { B: old, M: failedTask }, summary_text: '旧说明不能替代当前结论',
        })
      }
      return true
    }
    if (decodeURIComponent(path) === '/api/milestones/events/run:91') {
      detailCount++
      assert.equal(params.get('system_id'), '1')
      const warning = { item_name: '预警检查项', review_status: 'warning' }
      if (detailCount === 1) await json(route, { ...old, system: { id: 2 }, failed_items: [{ item_name: '异系统检查项' }] })
      else await json(route, { ...old, failed_items: [{ item_name: '网络访问控制', reason: '检查策略缺失。' }],
        warning_items: [warning], passed_items: [warning, { item_name: '已通过检查项' }] })
      return true
    }
    if (path === '/api/review-runs/101/milestone-summary/retry') {
      assert.equal(method, 'POST')
      retryCount++
      if (retryCount === 1) await json(route, { detail: '说明服务繁忙' }, 503)
      else {
        await new Promise(resolve => { release = resolve })
        await json(route, { review_run_id: 101, summary_status: 'pending' }, 202)
      }
      return true
    }
    return false
  } })
  await button(page, /材料域审核/).click()
  await page.setViewportSize({ width: 375, height: 900 })
  const main = page.locator('#workspace')
  await button(main.locator('[data-progress-row="1"]'), '查看历程').click()
  const panel = main.getByRole('region', { name: '系统交维历程' })
  const latestCard = event(panel, 'run:101')
  const oldCard = event(panel, 'run:91')
  const selector = panel.getByRole('combobox', { name: '交维历程材料域' })
  await panel.getByRole('alert').filter({ hasText: '读取历史暂时失败' }).waitFor()
  await main.getByRole('tab', { name: '交维历程', selected: true }).waitFor()
  await page.waitForFunction(() => {
    const tab = document.querySelector('#workspace [role="tab"][aria-selected="true"]')
    if (!tab) return false
    const visible = tab.parentElement.parentElement.getBoundingClientRect()
    const rect = tab.getBoundingClientRect()
    return rect.left >= visible.left - 1 && rect.right <= visible.right + 1 && rect.right <= innerWidth
  })
  await button(panel, '重试').click()
  await latestCard.waitFor()
  assert.equal(await latestCard.getAttribute('data-slot'), 'card')
  assert.equal(await selector.inputValue(), 'all')
  await panel.getByText('原始未通过 2', { exact: true }).first().waitFor()
  await panel.getByText('人工确认', { exact: true }).first().waitFor()
  await event(panel, 'task:501').getByText('目标域材料不符').waitFor()
  assert.equal(await event(panel, 'task:501').getByRole('button').count(), 0)
  assert.equal(await panel.getByText('旧说明不能替代当前结论').count(), 0)
  assert.equal(calls.some(call => call.path.includes('/milestones/events/')), false)
  await button(panel, '加载更多').scrollIntoViewIfNeeded()
  await button(panel, '加载更多').press('End')
  await panel.getByText(/分页已更新/).waitFor()
  assert.equal(calls.filter(call => call.path === history && call.params.has('cursor')).length, 1)
  await button(panel, '加载更多').click()
  await panel.getByText('加载下一页失败').waitFor()
  await button(panel, '重试加载更多').click()
  await oldCard.waitFor()
  await oldCard.getByText('人工确认', { exact: true }).waitFor()
  await oldCard.getByText('原始未通过 1', { exact: true }).waitFor()
  const modal = page.getByRole('dialog', { name: '检查项明细' })
  await button(oldCard, '查看检查项').press('Enter')
  await modal.getByText(/检查项与所选系统或轮次不一致/).waitFor()
  assert.equal(await modal.getByText('异系统检查项').count(), 0)
  await button(modal, '重试检查项').click()
  await modal.getByText('预警（1）').waitFor()
  assert.equal(await modal.getByText('预警检查项').count(), 1)
  assert.equal(await modal.getByText('通过（1）', { exact: true }).count(), 1)
  await button(modal, '关闭').press('Space')
  await button(oldCard, '查看检查项').click()
  await modal.getByText('预警（1）').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(detailCount, 2)

  const retry = button(latestCard, '重试 AI 说明')
  await retry.click()
  await latestCard.getByRole('alert').filter({ hasText: '说明服务繁忙' }).waitFor()
  const request = page.waitForRequest(request => request.url().endsWith('/milestone-summary/retry'))
  await retry.click()
  await request
  assert.ok(await button(latestCard, '正在重试…').isDisabled())
  release()
  await latestCard.getByText('重新生成的当前轮次说明').waitFor()
  await button(oldCard, '查看检查项').waitFor()
  assert.equal(retryCount, 2)
  assert.equal(calls.filter(call => call.path === history && !call.params.has('cursor') && !call.params.has('event_id')).length, 3)
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 })
    await latestCard.scrollIntoViewIfNeeded()
    await saveScreen(page, output, 'milestone-history-' + width)
    assert.ok(await panel.evaluate(root => [root, ...root.querySelectorAll('article, li, [data-slot="card-header"]')]
      .every(element => element.scrollWidth <= element.clientWidth + 1)), '审核历史溢出 ' + width)
  }

  hold = true
  const slow = page.waitForRequest(request => request.url().includes('/milestones?') && request.url().includes('review_domain=M'))
  await selector.selectOption('M')
  await slow
  await panel.getByText('正在加载审核历史…').waitFor()
  assert.equal(await latestCard.count(), 0)
  await selector.selectOption('S')
  await panel.getByText('暂无审核历史').waitFor()
  assert.ok(delayed)
  unblock()
  await selector.selectOption('B')
  await oldCard.getByText('上一轮预警和未通过项').waitFor()
  assert.equal(await event(panel, 'task:501').count(), 0)
  await button(oldCard, '查看检查项').press('Space')
  await button(modal, '网络访问控制').click()
  await main.getByRole('tab', { name: '审核报告', selected: true }).waitFor()
  await main.getByText('网络访问控制', { exact: true }).first().waitFor()
  assert.ok(calls.some(call => call.path === '/api/review-runs/91'))
  assert.deepEqual(unexpected, [])
}
