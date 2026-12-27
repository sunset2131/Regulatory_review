import assert from 'node:assert/strict'
import { buildReviewSample, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function workbenchLayout(page, prefix, output) {
  const systems = buildReviewSample()
  const names = systems.map(system => system.display_name)
  const base = { task_type: 'existing_full', requested_review_domain: 'B', material_domain_action: 'update_domain' }
  const tasks = [
    { ...base, id: 1, status: 'failed', system_display_name: names[3], created_at: '2026-12-18T13:15:00',
      finished_at: '2026-12-22T09:00:00', error_message: '未能读取材料，请检查文件格式。', source_file_name: '交维材料.zip' },
    { ...base, id: 2, status: 'failed', system_display_name: names[1], created_at: '2026-12-20T09:30:00',
      error_message: '解析服务未响应。' + 'DOCUMENT_'.repeat(100), source_file_name: '移动业务门户材料.zip' },
    { ...base, id: 3, status: 'succeeded', system_id: 1, system_display_name: names[0], review_run_id: 101,
      review_status: 'failed', average_score: 95.8, created_at: '2026-12-21T12:26:00', source_file_name: '工单服务平台.zip' },
  ]
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path !== '/api/review-tasks' || params.get('recent') !== 'true') return false
    await json(route, { items: tasks })
    return true
  } })
  const main = page.locator('#workspace')
  const attention = main.getByRole('table', { name: '待整改系统' })
  const recent = main.getByRole('table', { name: '最近审核的系统' })
  const rates = main.getByRole('list', { name: '材料域通过率' })
  const summaries = main.getByRole('list', { name: '任务摘要' })
  await attention.waitFor()
  await summaries.waitFor()
  assert.deepEqual(await attention.locator('[data-entry]').evaluateAll(rows => rows.map(r => r.dataset.entry)), ['4', '3', '1', '2'])
  assert.equal(await recent.count(), 0)
  assert.equal(await rates.getByRole('progressbar').count(), 3)
  for (const [label, passed, total] of [['B 域', 1, 4], ['S 域', 3, 4], ['OS纳管', 2, 2]]) {
    const bar = rates.getByRole('progressbar', { name: label + '通过率' })
    assert.equal(await bar.getAttribute('aria-valuenow'), String(passed))
    assert.equal(await bar.getAttribute('aria-valuemax'), String(total))
  }
  assert.deepEqual(await summaries.locator('li').evaluateAll(rows => rows.map(r => r.dataset.taskId)), ['3', '2', '1'])
  assert.doesNotMatch(await summaries.innerText(), /\.zip|DOCUMENT_/)
  const last = summaries.locator('li').last()
  assert.match(await last.innerText(), /12\/18 13:15/)
  await button(last, '统一标签管理 任务详情').click()
  assert.match(await last.innerText(), /完成于 12\/22 09:00/)
  const expand = button(summaries, '移动业务门户 任务详情')
  await expand.click()
  assert.match(await summaries.innerText(), /DOCUMENT_/)
  await expand.click()
  await page.mouse.move(0, 0)
  const checkLayout = async (width, height, font) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px' }, font)
    const errors = await main.evaluate(el => {
      const selectors = '.queue, .queue-header, [data-slot="table-container"], [data-entry], .actions, .review-date, [data-workbench="tasks"], .overview-content, .overview-content li, [role="tablist"]'
      return [...el.querySelectorAll(selectors)].filter(item => item.scrollWidth > item.clientWidth + 1)
        .map(item => [item.className, item.scrollWidth, item.clientWidth])
    })
    assert.deepEqual(errors, [], width + ' / ' + font + ' ' + JSON.stringify(errors))
    if (width >= 1280) assert.ok(await attention.locator('.actions').evaluateAll(cells => cells.every(cell => {
      const buttons = cell.querySelectorAll('button')
      return buttons.length === 2 && buttons[0].offsetTop === buttons[1].offsetTop
    })), '单域整改和快览应并排')
  }
  for (const [width, height, font] of [[1920, 1080, 16], [1280, 800, 16], [1536, 960, 16], [960, 768, 16], [768, 900, 16], [375, 812, 16], [320, 640, 20]]) {
    await checkLayout(width, height, font)
    if (width === 1536) await saveScreen(page, output, 'bench-desk')
    if (width === 375) {
      await main.locator('.queue').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await saveScreen(page, output, 'bench-mobile')
    }
  }
  await expand.click()
  assert.ok(await summaries.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await expand.click()
  await page.setViewportSize({ width: 1536, height: 960 })
  await main.evaluate(el => { document.documentElement.style.fontSize = ''; el.scrollTop = 0 })
  await page.evaluate(() => {
    window.queueAnimations = []
    document.addEventListener('animationstart', event => {
      if (event.target.matches('.queue-body')) window.queueAnimations.push(event.animationName)
    })
  })
  await main.getByRole('tab', { name: /待整改/ }).press('ArrowRight')
  await recent.waitFor()
  assert.equal(await recent.locator('[data-entry]').count(), 7)
  assert.equal(await attention.count(), 0)
  await page.waitForFunction(() => window.queueAnimations.some(name => name.startsWith('queue-enter')))
  await saveScreen(page, output, 'bench-recent')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await main.getByRole('tab', { name: /最近审核/ }).press('ArrowLeft')
  await attention.waitFor()
  assert.equal(await main.locator('.queue-body').evaluate(el => getComputedStyle(el).animationName), 'none')
  assert.deepEqual([...new Set(calls.map(call => call.path))].sort(), ['/api/auth/session', '/api/review-tasks', '/api/systems'])

  for (const s of systems) Object.assign(s, { overall_status: 'passed', overall_failed: 0, domain_statuses: {}, domain_summaries: {} })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await recent.waitFor()
  assert.equal(await rates.count(), 0)
  await main.getByRole('tab', { name: /待整改/ }).click()
  await main.getByText('当前没有待整改系统').waitFor()
  assert.deepEqual(unexpected, [])
}
