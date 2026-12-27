import assert from 'node:assert/strict'
import { join } from 'node:path'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

export default async function scoreTrend(page, prefix, output) {
  const systems = buildSystems(1)
  const system = systems[0]
  const runs = []
  const latest = []
  function load(scores) {
    runs.length = latest.length = 0
    for (const [domain, values] of Object.entries(scores)) {
      values.forEach((average_score, i) => runs.unshift({
        id: runs.length + 1, run_no: runs.length + 1, system_id: 1,
        review_domain: domain, domain_run_no: i + 1, average_score,
        total: 1, passed: 1, failed: 0, coverage_rate: 1, status: 'passed', review_type: 'full',
        created_at: '2026-12-12T10:02:00Z',
      }))
      latest.push(runs[0])
    }
    Object.assign(system, {
      display_name: '应用管理平台', review_domains: Object.keys(scores), business_domains: Object.keys(scores),
      latest_runs_by_domain: Object.fromEntries(latest.map(run => [run.review_domain, run.id])),
      latest_run_id: runs[0].id, run_count: runs.length,
    })
  }
  load({ B: [94.2, 95.8, 96.1, 96.5, 94.7], M: [55.7, 55.7, 73.7], S: [96.3, 97.5] })
  const { unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/systems/1/runs') await json(route, { runs })
    else if (path === '/api/systems/1/review-summary') {
      await json(route, {
        system_id: 1, domains: latest, status: 'passed', total: latest.length, passed: latest.length,
        failed: 0, coverage_rate: 1, average_score: 88.6,
      })
    } else if (path === '/api/systems/1/review-items') {
      const items = latest.map(run => ({
        ...run, run_id: run.id, review_item_id: run.id, item_name: '巡检记录', pass: true, review_status: 'passed',
        score: run.average_score, reason: '已记录巡检时间、检查范围和处理结论。',
      }))
      await json(route, { items, total: items.length, offset: 0, limit: Number(params.get('limit')), run_ids: latest.map(run => run.id) })
    } else if (path.startsWith('/api/review-runs/')) {
      const run = runs.find(r => r.id === Number(path.split('/').pop()))
      if (!run) return false
      await json(route, { run, system, report: { summary: run, check_results: [] } })
    } else return false
    return true
  } })
  await page.setViewportSize({ width: 1600, height: 960 })
  await openSystem(page, system.display_name)
  const cards = page.locator('.score-trend')
  const [b, m, s] = ['B', 'M', 'S'].map(domain => page.locator('.score-trend[data-domain=' + domain + ']'))
  await m.getByText('+18.0 分').waitFor()
  await m.getByText('最近得分 · 域内第 3 轮').waitFor()
  await b.getByText('-1.8 分').waitFor()
  await s.getByText('+1.2 分').waitFor()
  assert.deepEqual(await b.locator('.axis span').allTextContents(), ['100', '95', '90'])
  assert.equal(new Set(await cards.locator('linearGradient').evaluateAll(els => els.map(el => el.id))).size, 3)
  await page.mouse.move(0, 0)
  await b.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'trend-page')
  if (output) for (const [card, name] of [[b, 'b'], [m, 'm'], [s, 's']]) {
    await card.screenshot({ path: join(output, 'trend-' + name + '.png') })
  }
  const point = b.getByRole('button', { name: /第 2 轮，12\/12 .*分数 95.8/ })
  await point.hover()
  const hint = b.locator('.trend-plot > span')
  await hint.getByText(/95\.8/).waitFor()
  if (output) await b.screenshot({ path: join(output, 'trend-hover.png') })
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'hidden' })
  await point.click()
  await point.press('ArrowRight')
  assert.match(await hint.innerText(), /第 3 轮.*96.1/)
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'hidden' })
  await button(page, 'M 域').click()
  await b.waitFor({ state: 'detached' })
  await m.getByText('较第 2 轮').waitFor()
  assert.equal(await cards.count(), 1)

  load({ B: Array(106).fill(100), M: [0, null], S: [null] })
  await page.reload()
  await openSystem(page, system.display_name)
  await b.getByText('持平').waitFor()
  await m.getByText('仅 1 轮有分数').waitFor()
  assert.equal(await m.locator('strong').innerText(), '0.0')
  assert.equal(await s.count(), 0)
  assert.equal(await b.locator('button[tabindex="0"]').count(), 1)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  const viewport = b.locator('.viewport')
  const points = b.getByRole('button')
  const inside = async target => {
    const box = await viewport.boundingBox()
    const hit = await target.boundingBox()
    assert.ok(hit.x >= box.x - 1 && hit.x + hit.width <= box.x + box.width + 1)
    assert.ok(hit.width >= 44)
  }
  await inside(points.last())
  await points.last().press('Home')
  await inside(points.first())
  assert.match(await hint.innerText(), /第 1 轮/)
  await page.keyboard.press('End')
  await inside(points.last())
  assert.match(await hint.innerText(), /第 106 轮/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(unexpected, [])
}
