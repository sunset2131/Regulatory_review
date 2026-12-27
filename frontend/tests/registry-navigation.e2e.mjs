import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

const name = id => '巡检系统' + String(id).padStart(3, '0')
const row = (page, id) => page.locator('[data-system-id="' + id + '"]:visible')
const detail = (page, id) => page.getByRole('heading', { level: 1, name: name(id), exact: true })
const focused = async (page, id) => {
  await row(page, id).waitFor()
  await page.waitForFunction(id => document.activeElement.closest('[data-system-id]')?.dataset.systemId === String(id), id)
  assert.ok(await row(page, id).evaluate(node => {
    const rect = node.getBoundingClientRect()
    return rect.bottom > 0 && rect.top < innerHeight
  }))
}

export default async function navigation(page, prefix, output) {
  const systems = buildSystems(105)
  await page.setContent('<h1>Network access review</h1><p>System 020</p>')
  const pdf = await page.pdf()
  const evidencePath = '/api/review-runs/120/items/320/evidence'
  const meta = { run_id: 120, run_no: 3, item_id: 320, evidence_run_id: 120, evidence_run_no: 3 }
  let slow = null
  let failRuns = false
  let failReport = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, call) {
    if (call.path === evidencePath) {
      await json(route, { ...meta, item_name: '网络访问控制', evidences: [{
        ...meta, id: 'ev20', field_name: '策略', value: '复核', source_file_name: '网络核验.docx',
        evidence: '系统020的策略正文', markdown_status: 'available', status: 'ready',
      }] })
      return true
    }
    if (call.path === evidencePath + '/ev20/preview.pdf') {
      await route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'x-evidence-preview-status': 'ready' }, body: pdf })
      return true
    }
    if (call.path === evidencePath + '/ev20/markdown') {
      await json(route, { ...meta, evidence_id: 'ev20', file_name: '网络核验.docx', format: 'docx', markdown: '## 系统020的策略正文\n\n访问策略已归档。', warnings: [] })
      return true
    }
    if (slow && call.path === '/api/systems/2/runs') {
      const done = slow
      slow = null
      await new Promise(resolve => { done(resolve) })
      await json(route, { detail: '旧请求不应生效' }, 503).catch(() => {})
      return true
    }
    if (failRuns && call.path.endsWith('/runs')) {
      failRuns = false
      await json(route, { detail: '历史暂不可用' }, 503)
      return true
    }
    if (failReport && call.path === '/api/review-runs/105') {
      failReport = false
      await json(route, { detail: '报告暂不可用' }, 503)
      return true
    }
  } })
  const next = button(page, '下一系统')
  const previous = button(page, '上一系统')
  const back = button(page, '返回系统登记簿')
  const systemPager = page.getByRole('navigation', { name: '系统分页' })
  const open = async id => {
    await row(page, id).locator('.system-name').click()
    await detail(page, id).waitFor()
  }
  const ready = async id => {
    await detail(page, id).waitFor()
    await page.locator('[data-check-item-id="' + (300 + id) + '"]').waitFor()
  }

  await button(page, /系统登记簿/).click()
  await open(20)
  await ready(20)
  assert.equal(calls.filter(c => c.path === '/api/review-runs/120').length, 1, 'single-domain entry must not duplicate compact reads')
  await saveScreen(page, output, 'single-review-20')
  await button(page, '检查结果').click()
  await page.getByRole('dialog', { name: '检查结果' }).waitFor()
  await page.keyboard.press('Escape')
  const source = button(page, '源文件')
  await source.click()
  const reader = page.getByRole('dialog', { name: /源文件$/ })
  await reader.locator('iframe').waitFor()
  await button(reader.locator('header'), '渲染 Markdown').click()
  await reader.getByRole('region', { name: 'Markdown 阅读区' }).getByText('访问策略已归档。').waitFor()
  await button(reader.locator('header'), '预览原文件').click()
  await reader.locator('iframe').waitFor()
  await button(reader, '关闭').click()
  await reader.waitFor({ state: 'detached' })
  assert.ok(await source.evaluate(el => el === document.activeElement))
  assert.equal(calls.filter(c => c.path === evidencePath).length, 1)
  await next.click()
  await ready(21)
  await page.getByRole('navigation', { name: '连续查看系统' }).getByText('21 / 105').waitFor()
  await back.click()
  await focused(page, 21)
  assert.match(await systemPager.innerText(), /第 2 \/ 6 页/)
  await page.goForward()
  await ready(21)
  await previous.click()
  await ready(20)
  await page.goBack()
  await focused(page, 20)
  assert.match(await systemPager.innerText(), /第 1 \/ 6 页/)
  await saveScreen(page, output, 'restored-20')

  await open(1)
  await ready(1)
  assert.ok(await previous.isDisabled())
  let release
  const waiting = new Promise(resolve => { slow = resolve })
  await next.click()
  release = await waiting
  await detail(page, 2).waitFor()
  await previous.click()
  await ready(1)
  release()
  await next.click()
  await ready(2)
  assert.ok(!(await page.getByText('旧请求不应生效').isVisible()))
  await back.click()
  await focused(page, 2)

  // 已存在筛选时快览的顺序要穿过分页边界，返回详情也必须保留完整来源。
  await systemPager.getByRole('combobox').selectOption('10')
  const search = page.getByRole('textbox', { name: '筛选系统名称' })
  await search.fill('巡检系统0')
  const grid = page.getByRole('table', { name: '系统登记簿' })
  await button(grid, '整体均分').click()
  await button(row(page, 10), '快览').click()
  const quick = page.getByRole('dialog', { name: /快速预览/ })
  await quick.getByText('10/99').waitFor()
  await button(quick, '下一个系统').click()
  await quick.getByText('11/99').waitFor()
  await button(quick, '进入完整详情').click()
  await ready(11)
  await next.click()
  await ready(12)
  const stored = await page.evaluate(() => JSON.stringify([history.state, location.href, sessionStorage]))
  assert.doesNotMatch(stored, /巡检系统|example\.org/)
  await page.goBack()
  await focused(page, 12)
  assert.equal(await search.inputValue(), '巡检系统0')
  assert.equal(await systemPager.getByRole('combobox').inputValue(), '10')
  assert.equal(await grid.getByRole('columnheader', { name: '整体均分' }).getAttribute('aria-sort'), 'ascending')
  await button(systemPager, '下一页').press('End')
  await open(99)
  await ready(99)
  assert.ok(await next.isDisabled())
  await back.click()
  await focused(page, 99)

  await search.clear()
  failRuns = true
  await open(5)
  await page.getByText('历史暂不可用').waitFor()
  await back.click()
  await focused(page, 5)
  failReport = true
  await open(5)
  await page.getByText('报告暂不可用').waitFor()
  await button(page, '重新加载报告').click()
  await ready(5)
  // 新增不插队，跳过删除条目。删除当前项后，明确跳到下一名。
  systems.splice(systems.findIndex(s => s.id === 6), 1)
  systems.unshift({ ...systems[0], id: 200, display_name: '临时新增系统', latest_run_id: 500, overall_score: 88 })
  await button(page, '刷新').click()
  await page.getByRole('navigation', { name: '连续查看系统' }).getByText(/\/ 104$/).waitFor()
  await next.click()
  await ready(7)
  systems.splice(systems.findIndex(s => s.id === 7), 1)
  await button(page, '刷新').click()
  await ready(8)
  await page.getByText(/原系统已移除/).first().waitFor()
  await back.click()
  await focused(page, 8)

  await page.setViewportSize({ width: 390, height: 844 })
  await open(8)
  await ready(8)
  await saveScreen(page, output, 'single-review-mobile')
  await next.click()
  await ready(10)
  await page.goBack()
  await focused(page, 10)
  assert.deepEqual(unexpected, [])
}
