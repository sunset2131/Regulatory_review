import assert from 'node:assert/strict'
import { buildReviewSample, button, mockWorkspace, saveScreen } from './review-fixture.mjs'

async function checkDetails(row, reduced) {
  const toggle = row.locator('button[aria-expanded]')
  const detailId = 'progress-runs-' + await row.getAttribute('data-progress-row')
  const detail = row.page().locator('#' + detailId)
  await toggle.focus()
  for (const opening of [true, false]) {
    const frames = await toggle.evaluate(async (trigger, id) => {
      trigger.click()
      const samples = []
      for (let i = 0; i < 60; i++) {
        await new Promise(requestAnimationFrame)
        const el = document.getElementById(id)
        if (!el) break
        const moving = el.getAnimations({ subtree: true }).length > 0
        samples.push({ height: el.offsetHeight, opacity: Number(getComputedStyle(el).opacity), inert: el.inert, moving })
        if (i > 2 && !moving) break
      }
      return samples
    }, detailId)
    await detail.waitFor({ state: opening ? 'visible' : 'detached' })
    assert.equal(await toggle.getAttribute('aria-expanded'), String(opening))
    assert.ok(await toggle.evaluate(el => document.activeElement === el))
    if (reduced) assert.ok(frames.every(frame => !frame.moving))
    else {
      assert.ok(frames.some(frame => frame.opacity > 0 && frame.opacity < 1))
      const fullHeight = (opening ? frames.at(-1) : frames[0]).height
      assert.ok(frames.some(frame => frame.height > 0 && frame.height < fullHeight),
        (opening ? '展开' : '收起') + '时应有中间高度')
      assert.ok(frames.every(frame => frame.inert === !opening))
    }
  }
}

export default async function registerViews(page, prefix, output) {
  const systems = buildReviewSample()
  systems[0].review_domains.push('M')
  systems[0].domain_summaries.M = { review_domain: 'M', run_id: null, status: 'passed' }
  delete systems[1].domain_summaries.B.created_at
  systems[2].review_domains.push('M')
  systems[2].domain_summaries.M = { ...systems[2].domain_summaries.B, review_domain: 'M', run_id: 403 }
  systems[2].latest_runs_by_domain.M = 403
  systems[5].domain_summaries = {}
  const { calls, unexpected } = await mockWorkspace(page, { systems, prefix })
  const workspace = page.locator('#workspace')
  const nav = button(page, /系统登记簿/)
  const tabs = workspace.getByRole('tablist', { name: '登记簿视图' })
  const list = tabs.getByRole('tab', { name: '系统列表' })
  const matrix = tabs.getByRole('tab', { name: '材料域审核' })
  const grid = workspace.getByRole('table', { name: '材料域审核' })
  const domain = workspace.getByRole('combobox', { name: '适用材料域' })
  const listSearch = workspace.getByRole('textbox', { name: '筛选系统名称' })
  const row = id => grid.locator('[data-progress-row="' + id + '"]')
  const selected = async name => {
    await tabs.getByRole('tab', { name, selected: true }).waitFor()
    assert.equal(await nav.getAttribute('aria-current'), 'page')
    assert.equal(await workspace.getByRole('heading', { level: 1, name: '系统登记簿' }).count(), 1)
    assert.equal(await workspace.getByRole('tabpanel').count(), 1)
  }

  assert.equal(await page.getByText('交维总进度', { exact: true }).count(), 0)
  await nav.click()
  await selected('系统列表')
  await listSearch.fill('移动业务')
  await workspace.locator('tbody tr:visible').getByText('移动业务门户').waitFor()
  const requests = calls.filter(call => call.path === '/api/systems').length
  const historyLength = await page.evaluate(() => history.length)
  await list.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement.textContent.includes('材料域审核'))
  await selected('系统列表')
  assert.equal(await page.evaluate(() => history.length), historyLength)
  await page.keyboard.press('Enter')
  await selected('材料域审核')
  await grid.waitFor()
  assert.ok(await matrix.evaluate(el => document.activeElement === el))
  assert.equal(await workspace.locator('table').count(), 1)
  assert.equal(await row(1).locator('[data-review-domain="M"]').innerText(), '未知')
  assert.equal(await row(1).locator('[data-review-domain="M"] button, [data-review-domain="S-OS"] button').count(), 0)
  await row(2).getByText('审核时间未知').waitFor()
  assert.equal(await row(2).getByRole('button', { name: /查看报告/ }).count(), 1)
  assert.equal(await row(3).getByRole('button', { name: /查看报告/ }).count(), 4)
  await checkDetails(row(3), false)
  const toggle = row(3).locator('button[aria-expanded]')
  await toggle.press('Enter')
  await toggle.press('Space')
  await toggle.press('Enter')
  const details = grid.locator('#progress-runs-3')
  await details.getByRole('button', { name: /M 域.*查看报告/ }).waitFor()
  assert.equal(await details.getByRole('button').count(), 4)
  await toggle.press('Space')
  await details.waitFor({ state: 'detached' })
  await domain.selectOption('S')
  await workspace.getByRole('combobox', { name: '当前结论' }).selectOption('passed')
  await row(1).getByText('通过', { exact: true }).waitFor()
  assert.equal(await row(1).locator('[data-review-domain]').count(), 1)
  assert.equal(await row(5).count(), 0, '只有 OS 纳管的系统不能出现在 S 域结果中')
  await workspace.getByText('仅统计 S 域').waitFor()
  await saveScreen(page, output, 'register-domain-scope')

  await page.goBack()
  await selected('系统列表')
  assert.equal(await listSearch.inputValue(), '移动业务')
  await page.goForward()
  await selected('材料域审核')
  assert.equal(await domain.inputValue(), 'S')
  await button(workspace, '重置筛选').click()
  await list.click()
  assert.equal(await listSearch.inputValue(), '移动业务')
  await matrix.click()
  await row(2).waitFor()
  assert.equal(await domain.inputValue(), 'all')
  assert.equal(calls.filter(call => call.path === '/api/systems').length, requests)
  assert.equal(calls.filter(call => call.path.includes('milestones') || call.path.includes('review-runs')).length, 0)

  await button(row(2), /快览/).click()
  const quick = page.getByRole('dialog', { name: /快速预览/ })
  await button(quick, '进入完整详情').click()
  await workspace.getByRole('heading', { level: 1, name: '移动业务门户' }).waitFor()
  const crumbs = page.getByRole('navigation', { name: '当前位置' })
  await button(crumbs, '系统登记簿').click()
  await selected('材料域审核')
  await page.waitForFunction(() => document.activeElement.dataset.action === 'quick' && document.activeElement.dataset.progressId === '2')

  await button(page, '审核工作台').click()
  await button(page, /在管系统/).click()
  await selected('系统列表')
  assert.equal(await listSearch.inputValue(), '')
  await page.keyboard.press('Control+k')
  const command = page.getByRole('textbox', { name: '搜索系统、页面或操作' })
  await command.fill('交维总进度')
  await command.press('Enter')
  await selected('材料域审核')
  await grid.waitFor()
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([location.href, history.state])), /移动业务|交维总进度/)

  await page.setViewportSize({ width: 390, height: 844 })
  await checkDetails(row(3), false)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await list.click()
  await matrix.click()
  await grid.waitFor()
  assert.equal(await workspace.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  await checkDetails(row(3), true)
  for (const [width, height, font] of [[1920, 1080, 16], [1280, 800, 16], [1024, 768, 16],
    [812, 375, 16], [390, 844, 16], [375, 812, 20], [320, 640, 16]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    const errors = await workspace.evaluate(el => [el, ...el.querySelectorAll(
      '[role="tablist"], [role="tab"], .table-toolbar, .table-scroll, [data-progress-row], [data-review-domain], nav'
    )].filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map(n => n.className))
    assert.deepEqual(errors, [], width + 'px / ' + font + 'px ' + errors.join(', '))
    assert.equal(await row(3).locator('[data-action="cell"]:visible').count(), 4)
    if (width <= 390) {
      assert.equal(await row(1).locator('[data-review-domain]:visible').count(), 3)
      const onlyS = row(6).getByRole('cell', { name: /S 域.*未知/ })
      assert.equal(await onlyS.count(), 1, '隐藏无记录的域后，未知域仍须可辨识')
      assert.equal(await onlyS.getAttribute('headers'), 'register-domain-S')
    }
    if (width === 390 || width === 1280 || font === 20) await saveScreen(page, output, 'register-matrix-' + width)
  }
  assert.deepEqual(unexpected, [])
}
