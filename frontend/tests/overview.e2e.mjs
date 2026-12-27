import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function overview(page, prefix, output) {
  const systems = buildSystems(105).map(system => ({
    ...system, latest_status: 'passed', overall_status: 'passed', latest_score: 90, overall_score: 90,
  }))
  Object.assign(systems[3], {
    review_domains: ['B', 'M'], overall_status: 'failed', overall_score: 0,
    previous: [
      { id: 204, run_no: 2, review_domain: 'B', status: 'failed', average_score: 0, created_at: '2026-12-11T09:30:00' },
      { id: 304, run_no: 1, review_domain: 'B', status: 'failed', average_score: null },
    ],
  })
  Object.assign(systems[104], {
    run_count: 0, latest_run_id: null, latest_review_at: null, latest_status: null,
    overall_status: null, overall_score: null, latest_score: null,
  })
  const common = { task_type: 'existing_full', requested_domain: 'B', created_at: '2026-12-12T09:30:00' }
  const active = [
    { ...common, id: 8, status: 'running', system_display_name: '库存系统', source_file_name: '库存纳管材料.zip',
      phase_label: '解析材料', total_files: 10, completed_files: 3 },
    { ...common, id: 7, status: 'queued', system_display_name: '审批系统', source_file_name: '审批系统.zip' },
  ]
  const recent = [
    ...active,
    { ...common, id: 6, status: 'succeeded', system_display_name: '巡检系统004', system_id: 4, review_run_id: 204,
      review_status: 'failed', average_score: 0, run_no: 2 },
    { ...common, id: 5, status: 'failed', system_display_name: '用户系统', error_message: '文件无法读取。' },
    { ...common, id: 4, status: 'succeeded', system_display_name: '巡检系统001', review_status: 'passed', average_score: 90 },
    { ...common, id: 3, status: 'succeeded', system_display_name: '更早系统' },
  ]
  let phase = 'initial'
  let releaseSystems, releaseActive
  const systemsGate = new Promise(resolve => { releaseSystems = resolve })
  const activeGate = new Promise(resolve => { releaseActive = resolve })
  const { calls, unexpected } = await mockWorkspace(page, {
    systems,
    async intercept(route, { path, params }) {
      if (path === '/api/systems' && phase === 'initial') {
        await systemsGate
        await json(route, { detail: '登记簿暂时不可用。' }, 503)
        return true
      }
      if (path === '/api/systems' && phase === 'empty') {
        await json(route, { items: [] })
        return true
      }
      if (path !== '/api/review-tasks') return false
      const isActive = params.get('active') === 'true'
      if (phase === 'initial' && isActive) await activeGate
      if (phase === 'initial' && !isActive) await json(route, { detail: '请稍后重试。' }, 503)
      else if (phase === 'active-error' && isActive) await json(route, { detail: '获取活动任务失败。' }, 503)
      else {
        const items = phase === 'empty' || phase === 'initial' ? [] : isActive ? active : recent
        await json(route, { items, total: items.length })
      }
      return true
    },
  })
  const stats = page.getByRole('region', { name: '审核统计' })
  const metric = title => stats.getByRole('button', { name: new RegExp(title) })
  const amount = (title, value) => metric(title).getByText(String(value), { exact: true }).waitFor()
  const tasks = page.getByRole('list', { name: '任务摘要' })
  const rows = page.locator('table[aria-label="最近审核的系统"] tbody tr')

  // 列表尚未返回时不能虚构零条。先令最近任务失败，再放回成功的活动任务响应。
  await page.getByText(/最近任务加载失败/).waitFor()
  await amount('处理中', '—')
  await amount('在管系统', '—')
  assert.equal(await page.getByText('还没有系统').count(), 0)
  releaseActive()
  await amount('处理中', 0)
  await page.getByText(/最近任务加载失败/).waitFor()
  releaseSystems()
  await page.getByText(/登记簿暂时不可用/).first().waitFor()
  await amount('平均分', '—')
  assert.equal(await page.getByText('暂无审核任务').count(), 0)
  await saveScreen(page, output, 'overview-error')

  phase = 'active-error'
  await button(page, '重新加载任务').click()
  await page.getByText(/获取活动任务失败/).waitFor()
  await amount('处理中', '—')
  await tasks.getByText('处理失败').waitFor()
  assert.equal(await page.getByText(/最近任务加载失败/).count(), 0)
  await button(page, '重新加载系统').click()
  await amount('在管系统', 105)
  await amount('已通过', 103)
  await amount('待整改', 1)
  await amount('平均分', '89.1')
  assert.match(await metric('平均分').textContent(), /计入 104 个系统/)
  const cards = stats.locator('.metric')
  assert.deepEqual(await cards.locator('.metric-title').allTextContents(), ['在管系统', '已通过', '待整改', '平均分'])
  assert.match(await metric('已通过').innerText(), /98%/)
  assert.equal(await metric('待整改').locator('[data-slot="badge"]').getAttribute('data-variant'), 'bad')
  await page.mouse.move(0, 0)
  const surfaces = await cards.evaluateAll(elements => elements.map(el => [
    getComputedStyle(el).backgroundColor, getComputedStyle(el).borderColor,
    getComputedStyle(el.querySelector('.metric-number')).color,
  ]))
  assert.equal(surfaces[0][0], 'rgb(255, 255, 255)')
  for (const surface of surfaces) assert.deepEqual(surface, surfaces[0], '四张卡片的底色、外框和主数字保持一致')
  await page.getByRole('tab', { name: /最近审核/ }).click()
  await rows.first().waitFor()
  assert.equal(await rows.count(), 8)
  assert.match(await rows.nth(3).innerText(), /未通过/)
  assert.match(await rows.nth(3).innerText(), /0\.0/)

  phase = 'success'
  await button(page, '重新加载任务').click()
  await amount('处理中', 2)
  assert.match(await metric('处理中').textContent(), /项任务/)
  assert.match(await metric('待整改').textContent(), /个系统/)
  assert.equal(await tasks.getByRole('listitem').count(), 3)
  assert.match(await tasks.getByRole('listitem').first().innerText(), /3\/10 个文件/)
  const completed = tasks.getByRole('listitem').filter({ hasText: '巡检系统004' })
  assert.match(await completed.innerText(), /已完成/)
  assert.match(await completed.innerText(), /材料未通过/)
  assert.match(await completed.innerText(), /0\.0 分/)
  assert.equal(await tasks.getByRole('button', { name: '查看报告' }).count(), 1)
  assert.equal(await button(page, '重新加载任务').count(), 0)
  assert.deepEqual([...new Set(calls.map(call => call.path))].sort(), ['/api/auth/session', '/api/review-tasks', '/api/systems'])
  await saveScreen(page, output, 'overview-loaded')
  for (const [width, font, columns] of [[1440, 16, 4], [1280, 16, 4], [768, 16, 2], [320, 16, 2], [320, 20, 2], [375, 20, 2]]) {
    await page.setViewportSize({ width, height: 812 })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    const layout = await stats.evaluate(region => {
      const cards = [...region.querySelectorAll('.metric')]
      const overflow = [...region.querySelectorAll('button, .metric-heading, .metric-foot')]
        .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText)
      return { columns: new Set(cards.map(el => el.offsetLeft)).size, overflow }
    })
    assert.deepEqual(layout, { columns, overflow: [] }, width + 'px / ' + font + 'px')
    assert.ok(await metric('处理中').evaluate(button => {
      const arrow = button.querySelector('[data-icon="inline-end"]').getBoundingClientRect()
      return arrow.top < button.querySelector('span:last-of-type').getBoundingClientRect().bottom
    }), '任务入口的箭头不能单独换行')
  }
  await saveScreen(page, output, 'overview-375-large')
  assert.ok(await stats.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.ok(await rows.first().evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.equal(await rows.first().evaluate(el => getComputedStyle(el).display), 'table-row')
  await saveScreen(page, output, 'overview-1280')

  // 卡片截断不应截断快览的前后导航。
  await button(page, '快览 巡检系统008').press('Enter')
  const drawer = page.getByRole('dialog', { name: /快速预览/ })
  await drawer.getByText('8/104').waitFor()
  await button(page, '下一个系统').click()
  await drawer.getByText('9/104').waitFor()
  await drawer.getByRole('heading', { name: '巡检系统009' }).waitFor()
  await button(page, '关闭快览').click()

  const register = page.getByRole('heading', { name: '系统登记簿', exact: true })
  const registeredRows = page.locator('tbody tr:visible')
  await metric('待整改').press('Space')
  await register.waitFor()
  await registeredRows.first().waitFor()
  assert.equal(await registeredRows.count(), 1)
  assert.match(await registeredRows.first().innerText(), /巡检系统004/)
  await button(page, '审核工作台').click()
  await button(page, '查看全部系统').click()
  await register.waitFor()
  await registeredRows.nth(1).waitFor()
  assert.match(await registeredRows.first().innerText(), /巡检系统001/)
  await button(page, '审核工作台').click()
  await metric('平均分').press('Enter')
  await register.waitFor()
  await registeredRows.first().waitFor()
  assert.match(await registeredRows.first().innerText(), /巡检系统004/)
  await button(page, '审核工作台').click()
  await metric('处理中').press('Enter')
  await page.getByRole('heading', { name: '审核任务', level: 1 }).waitFor()
  await button(page, '审核工作台').click()
  await tasks.getByRole('button', { name: '查看报告' }).click()
  await page.getByText('负责人', { exact: true }).first().waitFor()
  await page.waitForFunction(() => document.body.innerText.includes('网络访问控制'))
  assert.ok(calls.some(call => call.path === '/api/review-runs/204'))
  const point = button(page, /第 2 轮.*分数 0\.0/)
  await point.focus()
  await page.getByText(/第 2 轮.*分数 0\.0/).waitFor()
  assert.equal(await page.getByRole('button', { name: /第 .*轮.*分数/ }).count(), 2)
  const box = await point.boundingBox()
  await point.hover()
  assert.deepEqual(await point.boundingBox(), box)
  assert.equal(await point.evaluate(el => el.parentElement.getAnimations({ subtree: true }).length), 0)
  await point.press('Escape')
  await page.getByText(/第 2 轮.*分数 0\.0/).waitFor({ state: 'hidden' })
  assert.deepEqual(unexpected, [])

  phase = 'empty'
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByText('还没有系统').waitFor()
  await page.getByText('暂无审核任务').waitFor()
  await amount('在管系统', 0)
  await amount('待整改', 0)
  assert.equal(await cards.locator('[data-slot="badge"]').count(), 0)
  assert.doesNotMatch(await metric('待整改').innerText(), /全部通过|需处理/)
  await amount('处理中', 0)
  await amount('平均分', '—')
  assert.equal(await rows.count(), 0)
  assert.deepEqual(unexpected, [])
}
