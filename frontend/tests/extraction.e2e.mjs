import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

const metadataPath = '/api/systems/1/extractions/metadata'
const rowsPath = '/api/systems/1/extractions/rows'
const historyPath = '/api/asset-ledger/history'

function workbookSnapshot() {
  const sources = ['B', 'M'].map((review_domain, index) => ({
    review_domain, review_run_id: 101 + index, domain_run_no: 1, run_no: 3 - index,
    source_file: review_domain + '-接口清单.xlsx', status: 'ready',
  }))
  return {
    review_domain: 'all', source_runs: sources, summary: { status: 'ready', text: '系统包含两域的材料。' },
    workbooks: {
      interfaces: { status: 'ready', sources, sheets: [
        { name: '填写说明', headers: [], row_count: 0 },
        { name: '接口明细', headers: ['服务名', '次数', '已验证', '备注', '公式'], row_count: 205 },
        { name: '调用清单', headers: ['服务名'], row_count: 0 },
      ] },
      assets: { status: 'ready', sources: [{ ...sources[0], source_file: '资产.xlsx' }], sheets: [
        { name: '计算节点', headers: ['主机名', 'IP'], row_count: 1 },
        { name: '系统拓扑图', headers: [], row_count: 0, images: [
          { id: 'diagram', source_run_id: 101, source_review_domain: 'B' },
          { id: 'unavailable', source_run_id: 101, source_review_domain: 'B' },
        ] },
      ] },
    },
  }
}

function sheetRows(params) {
  const offset = Number(params.get('offset'))
  const sheet = params.get('sheet_name')
  const domain = params.get('source_review_domain')
  const query = params.get('q')
  if (sheet === '计算节点') return { rows: [{ values: ['主机甲', '192.0.2.5'] }], total: 1 }
  if (sheet !== '接口明细') return { rows: [], total: 0 }
  const matching = Array.from({ length: 205 }, (_, i) => ({
    source_review_domain: i % 2 ? 'M' : 'B', source_run_id: i % 2 ? 102 : 101, row_number: i + 2,
    values: ['服务-' + String(i + 1).padStart(3, '0'), i, i % 2 === 1, null, { formula: '=A1' }],
  })).filter(row => (!query || row.values[0].includes(query)) && (!domain || domain === 'all' || row.source_review_domain === domain))
  return { rows: matching.slice(offset, offset + Number(params.get('limit'))), total: matching.length }
}

function ledgerPage(params) {
  const offset = Number(params.get('offset'))
  const fields = [['节点地址', '192.0.2.1', '192.0.2.5'], ['备注', null, '新的文字'.repeat(50)], ['端口', 0, 80]]
  return {
    total: 905,
    items: fields.map(([field_label, old_value, new_value], index) => ({
      id: offset + index + 1, request_id: 'request-' + offset, record_id: offset + 1, version: 3,
      created_at: '2026-12-11T12:00:00Z', table_name: '资产清单', table_code: 'hosts',
      operation: 'api_update', source_type: 'api', review_domain: 'B', operator: '测试人员',
      field_label, field_code: 'field-' + index, old_value, new_value, reason: '更新设备信息',
    })),
  }
}

function loadingGate() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function setupExtraction(page, prefix) {
  const metadata = loadingGate()
  const rows = loadingGate()
  const history = loadingGate()
  const systems = buildSystems(2)
  Object.assign(systems[0], {
    review_domains: ['B', 'M'], latest_runs_by_domain: { B: 101, M: 102 },
    previous: [{ id: 102, review_domain: 'M', run_no: 2 }],
  })
  let metadataRequests = 0
  let firstSheetRequests = 0
  let historyRequests = 0
  let catalogRequests = 0
  const ctx = await mockWorkspace(page, { prefix, systems, async intercept(route, { path, params }) {
    if (path === metadataPath) {
      if (++metadataRequests === 1) {
        await metadata.promise
        await json(route, { detail: '工作簿元信息读取失败' }, 503)
      } else await json(route, workbookSnapshot())
    } else if (path === rowsPath) {
      if (params.get('sheet_name') === '接口明细' && ++firstSheetRequests === 1) {
        await rows.promise
        await json(route, { detail: '工作表内容读取失败' }, 503)
      } else await json(route, sheetRows(params))
    } else if (path === '/api/systems/2/extractions/metadata') {
      await json(route, { review_domain: 'B', workbooks: {} })
    } else if (path === '/api/systems/1/runs/101/extractions/topology/diagram') {
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="300" height="120" fill="#dbeafe"/></svg>' })
    } else if (path === '/api/systems/1/runs/101/extractions/topology/unavailable') {
      await json(route, { detail: '拓扑图不可用' }, 404)
    } else if (path === '/api/systems/1/extractions.xlsx' || path.endsWith('/extractions/source/interfaces.xlsx')) {
      await json(route, { detail: '文件下载失败' }, 503)
    } else if (path === '/api/asset-ledger/table-catalog') {
      if (++catalogRequests === 1) await json(route, { detail: '清单目录不可用' }, 503)
      else await json(route, { tables: [{ table_code: 'hosts', table_name: '资产清单' }] })
    } else if (path === historyPath) {
      historyRequests++
      if (historyRequests === 1) {
        await history.promise
        await json(route, { detail: '台账不可用' }, 503)
      } else if (historyRequests === 2) await json(route, { items: [], total: 0 })
      else await json(route, ledgerPage(params))
    } else return false
    return true
  } })
  await openSystem(page, '巡检系统001')
  await page.getByRole('tablist', { name: '系统工作区' }).getByRole('tab', { name: '信息提取' }).click()
  return { ...ctx, metadata, rows, history }
}

export default async function extraction(page, prefix = '', output) {
  const { calls, unexpected, metadata, rows, history } = await setupExtraction(page, prefix)
  await page.getByRole('status', { name: '正在读取材料提取信息' }).locator('[data-slot="skeleton"]').first().waitFor()
  metadata.resolve()
  const metadataError = page.getByRole('alert').filter({ hasText: '工作簿元信息读取失败' })
  assert.equal(await metadataError.getAttribute('data-slot'), 'alert')
  await button(metadataError, '重试').click()
  const card = page.locator('section[data-slot="card"]').filter({ has: page.getByRole('heading', { name: '材料提取信息台账' }) }).last()
  const tabs = card.getByRole('tablist', { name: '提取工作表' })
  const category = card.getByRole('group', { name: '工作簿分类' })
  const source = card.getByRole('group', { name: '来源域' })
  const pager = card.getByRole('navigation', { name: '工作表分页' })
  const search = card.getByRole('searchbox', { name: '搜索工作表' })
  const lastRows = () => calls.findLast(call => call.path === rowsPath && call.params.has('source_review_domain')).params
  const service = (scope, text) => scope.getByText(text, { exact: true }).first()
  await card.getByRole('status').filter({ hasText: '正在读取工作表数据' }).locator('[data-slot="skeleton"]:visible').first().waitFor()
  const count = calls.filter(c => c.path === rowsPath && c.params.has('source_review_domain')).length
  await button(pager, '下一页').press('End')
  assert.equal(calls.filter(c => c.path === rowsPath && c.params.has('source_review_domain')).length, count)
  rows.resolve()
  await button(card.getByRole('alert').filter({ hasText: '工作表内容读取失败' }), '重试').click()
  const first = service(card, '服务-001')
  await first.waitFor()
  assert.equal(await first.evaluate(el => el.closest('tr').innerText.replace(/\s+/g, ' ')), '1 服务-001 0 否 — =A1')
  assert.equal(await tabs.locator('[data-slot="tabs-trigger"]').count(), 4)
  assert.equal(await category.getAttribute('data-slot'), 'toggle-group')
  assert.equal(await search.getAttribute('data-slot'), 'input-group-control')
  assert.equal(await pager.getAttribute('data-slot'), 'pagination')
  assert.equal(await pager.getByRole('combobox').count(), 0)
  assert.equal(lastRows().get('limit'), '100')
  assert.equal(lastRows().get('exclude_samples'), 'true')
  assert.equal(lastRows().get('include_source'), 'true')
  assert.equal(lastRows().get('review_domain'), 'all')
  await card.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'extraction-desktop')
  await page.setViewportSize({ width: 2280, height: 1440 })
  await page.waitForFunction(() => {
    const grid = document.querySelector('.extract-grid-wrap .extract-grid')
    return grid && grid.clientWidth > 1680 && grid.clientHeight > 800
      && Math.abs(grid.parentElement.clientHeight - grid.clientHeight) <= 2
  })
  await page.setViewportSize({ width: 1440, height: 900 })

  await button(pager, '下一页').click()
  await service(card, '服务-101').waitFor()
  assert.equal(lastRows().get('offset'), '100')
  await search.fill('服务-005')
  await service(card, '服务-005').waitFor()
  assert.equal(lastRows().get('offset'), '0')
  assert.equal(lastRows().get('q'), '服务-005')
  assert.equal(await button(pager, '下一页').getAttribute('aria-disabled'), 'true')
  await search.fill('没有结果')
  await card.locator('[data-slot="empty"]:visible').getByText('未找到匹配记录').waitFor()
  await search.fill('')
  await first.waitFor()
  await button(pager, '下一页').press('End')
  await service(card, '服务-205').waitFor()
  assert.equal(lastRows().get('offset'), '200')
  await button(source, 'M 域').click()
  await service(card, '服务-002').waitFor()
  assert.equal(lastRows().get('offset'), '0')
  assert.equal(lastRows().get('source_review_domain'), 'M')
  await button(source, 'M 域').click()
  assert.equal(await button(source, 'M 域').getAttribute('aria-pressed'), 'true')
  await button(pager, '下一页').click()
  await service(card, '服务-202').waitFor()

  const enlarge = button(card, '放大表格')
  await enlarge.click()
  const dialog = page.getByRole('dialog', { name: /放大表格/ })
  const expandedTabs = dialog.getByRole('tablist', { name: '放大工作表' })
  await service(dialog, '服务-202').waitFor()
  await page.setViewportSize({ width: 2280, height: 1160 })
  const expanded = await dialog.locator('.modal-card').boundingBox()
  assert.ok(expanded.width >= 2238 && expanded.height >= 1118)
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await expandedTabs.getByRole('tab').count(), 3, '放大表格排除拓扑图')
  const expandedPager = dialog.getByRole('navigation', { name: '放大工作表分页' })
  assert.equal(await expandedPager.getAttribute('data-slot'), 'pagination')
  await button(expandedPager, '上一页').click()
  await service(dialog, '服务-002').waitFor()
  await button(dialog, '关闭放大表格').click()
  await dialog.waitFor({ state: 'hidden' })
  await service(card, '服务-002').waitFor()
  assert.equal(await button(pager, '上一页').getAttribute('aria-disabled'), 'true')
  await enlarge.click()
  await button(expandedPager, '下一页').click()
  await service(dialog, '服务-202').waitFor()
  const active = expandedTabs.getByRole('tab', { name: /接口明细/ })
  await active.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await active.getAttribute('aria-selected'), 'true', '键盘浏览工作表时不提前加载')
  await page.keyboard.press('Enter')
  await dialog.locator('[data-slot="empty"]:visible').getByText('暂无记录', { exact: true }).waitFor()
  assert.equal(lastRows().get('sheet_name'), '调用清单')
  assert.equal(lastRows().get('source_review_domain'), 'all')
  assert.equal(lastRows().get('offset'), '0')
  await active.click()
  await service(dialog, '服务-001').waitFor()
  await dialog.getByRole('searchbox', { name: '搜索放大工作表' }).fill('服务-123')
  await service(dialog, '服务-123').waitFor()
  await page.setViewportSize({ width: 375, height: 812 })
  await saveScreen(page, output, 'extraction-expanded-mobile')
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await service(card, '服务-123').waitFor()
  assert.equal(await search.inputValue(), '服务-123')
  assert.equal(await enlarge.evaluate(el => el === document.activeElement), true)
  await search.fill('')
  await first.waitFor()
  await card.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'extraction-mobile')
  assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), true)
  await button(category, '系统资产表').click()
  await service(card, '主机甲').waitFor()
  assert.equal(await tabs.getByRole('tab').count(), 2)
  await tabs.getByRole('tab', { name: /系统拓扑图/ }).click()
  await card.locator('figure [data-slot="alert"]').getByText('拓扑图不可用').waitFor()
  assert.equal(await search.count(), 0)
  assert.equal(await pager.count(), 0)
  await button(card, '放大系统拓扑图').click()
  const image = page.getByRole('dialog', { name: '系统拓扑图放大预览' })
  await image.getByRole('img', { name: '系统拓扑图放大预览' }).waitFor()
  await page.keyboard.press('Escape')
  await image.waitFor({ state: 'hidden' })
  await button(category, '全部表格').click()
  await first.waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(card, '查看数据来源').focus()
  await page.getByRole('tooltip').filter({ hasText: 'B-接口清单.xlsx' }).waitFor()
  await button(card, '下载提取表').click()
  await card.getByRole('alert').filter({ hasText: '文件下载失败' }).waitFor()
  await button(card, '下载源工作簿').click()
  await button(card, /下载 .*M-接口清单.xlsx/).click()
  await card.locator('section').getByRole('alert').filter({ hasText: '文件下载失败' }).waitFor()
  assert.ok(calls.some(c => c.path === '/api/systems/1/runs/102/extractions/source/interfaces.xlsx'))
  await button(card, '修改历史').click()
  await page.getByRole('status', { name: '正在读取修改历史' }).locator('[data-slot="skeleton"]').first().waitFor()
  history.resolve()
  await checkLedger(page, calls, output)
  await openSystem(page, '巡检系统002')
  await page.getByRole('tablist', { name: '系统工作区' }).getByRole('tab', { name: '信息提取' }).click()
  const empty = page.locator('[data-slot="empty"]').filter({ hasText: '暂无标准清单提取数据' })
  await button(empty, '修改历史').click()
  const fixed = page.getByRole('dialog', { name: '正式台账修改历史' }).getByRole('combobox', { name: '材料域' })
  assert.equal(await fixed.isDisabled(), true)
  assert.equal(await fixed.inputValue(), 'B')
  await page.keyboard.press('Escape')
  assert.deepEqual(unexpected, [])
}

async function checkLedger(page, calls, output) {
  const ledger = page.getByRole('dialog', { name: '正式台账修改历史' })
  const history = () => calls.findLast(c => c.path === historyPath).params
  const pager = ledger.getByRole('navigation', { name: '修改历史分页' })
  await button(ledger.getByRole('alert').filter({ hasText: '台账不可用' }), '重试').click()
  assert.deepEqual(history().getAll('source_type'), ['api', 'direct'])
  await button(ledger.locator('[data-slot="empty"]'), '查看全部来源').click()
  await ledger.getByRole('article').getByText('记录 #1').waitFor()
  assert.equal(history().has('source_type'), false)
  assert.equal(await ledger.locator('[data-slot="dialog-header"]').count(), 1)
  assert.equal(await ledger.locator('article[data-slot="card"]').count(), 1)
  assert.equal(await ledger.locator('[data-slot="pagination-ellipsis"]').count(), 1)
  await button(pager, '下一页').click()
  await ledger.getByText('记录 #101').waitFor()
  assert.equal(history().get('offset'), '100')
  const jump = pager.getByRole('spinbutton', { name: '跳转页码' })
  assert.equal(await jump.getAttribute('data-slot'), 'input')
  await jump.fill('25')
  await jump.press('Enter')
  await ledger.getByText('记录 #901').waitFor()
  assert.equal(history().get('offset'), '900')
  assert.equal(await button(pager, '下一页').isDisabled(), true)
  await button(pager, '第 1 页').click()
  await ledger.getByText('记录 #1', { exact: true }).waitFor()
  await button(ledger, '展开完整值').click()
  assert.equal(await button(ledger, '收起完整值').getAttribute('aria-expanded'), 'true')
  await button(ledger, '收起完整值').click()
  const details = button(ledger, '查看详情')
  await details.click()
  const detail = page.getByRole('dialog', { name: '修改历史详情' })
  await detail.getByText('request-0').waitFor()
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  assert.equal(await details.evaluate(el => el === document.activeElement), true)
  await button(ledger, '查看修改 3 项').click()
  const fields = page.getByRole('dialog', { name: '本页字段变更' })
  await fields.getByText('端口', { exact: true }).waitFor()
  await fields.getByText('0', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await fields.waitFor({ state: 'hidden' })
  await ledger.getByRole('combobox', { name: '材料域' }).selectOption('B')
  await button(ledger.getByRole('alert').filter({ hasText: '清单目录不可用' }), '重试').click()
  await ledger.getByRole('combobox', { name: '清单' }).selectOption('hosts')
  await button(ledger, '更多筛选').click()
  assert.equal(await ledger.locator('select[data-slot="native-select"]').count(), 4)
  await ledger.getByRole('combobox', { name: '操作类型' }).selectOption('update')
  await ledger.getByRole('combobox', { name: '来源', exact: true }).selectOption('api')
  await ledger.getByLabel('开始日期').fill('2026-12-10')
  await ledger.getByLabel('结束日期').fill('2026-12-12')
  const filtered = page.waitForResponse(response => new URL(response.url()).searchParams.get('operator') === '测试人员')
  await ledger.getByRole('textbox', { name: '操作者' }).fill(' 测试人员 ')
  await filtered
  await ledger.getByText('记录 #1', { exact: true }).waitFor()
  assert.deepEqual(Object.fromEntries(history()), {
    system_id: '1', offset: '0', limit: '100', review_domain: 'B', table_code: 'hosts', source_type: 'api',
    operation: 'api_update', operator: '测试人员', from: '2026-12-10T00:00:00.000000+08:00', to: '2026-12-12T23:59:59.999999+08:00',
  })
  await saveScreen(page, output, 'ledger-desktop')
  await page.setViewportSize({ width: 375, height: 812 })
  await pager.scrollIntoViewIfNeeded()
  assert.equal(await ledger.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await saveScreen(page, output, 'ledger-mobile')
  await button(ledger, '重置').click()
  await ledger.getByText('记录 #1', { exact: true }).waitFor()
  assert.deepEqual(history().getAll('source_type'), ['api', 'direct'])
  assert.equal(history().has('operation'), false)
  await page.keyboard.press('Escape')
  await ledger.waitFor({ state: 'hidden' })
  assert.equal(await button(page, '修改历史').evaluate(el => el === document.activeElement), true)
  await page.setViewportSize({ width: 1440, height: 900 })
}
