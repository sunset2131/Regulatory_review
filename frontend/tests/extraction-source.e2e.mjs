import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

const sourceRuns = [
  { review_domain: 'B', review_run_id: 101, run_no: 8, domain_run_no: 5 },
  { review_domain: 'S', review_run_id: 103, run_no: 7, domain_run_no: 3 },
]
const rowSources = {
  B: {
    review_run_id: 101, status: 'ready', source_run_id: 101, source_run_no: 8, source_domain_run_no: 5,
    source_file: 'B-清单.xlsx', columns: ['D', 'A', 'C', 'E', 'F'],
  },
  S: {
    review_run_id: 103, status: 'inherited', source_run_id: 90, source_run_no: 2, source_domain_run_no: 1,
    source_file: '历史清单.xlsx', columns: ['C', 'A', 'F', null, 'E'],
  },
}
const sheet = { name: '云主机清单', headers: ['主机名', '序号', '业务编号', '端口', '启用', '备注', '公式'], headers_projected: true, row_count: 104 }
const scope = { system_id: 1, review_domain: 'all', review_run_id: null, source_runs: sourceRuns }
const sources = sourceRuns.map(run => ({ ...run, ...rowSources[run.review_domain] }))
const snapshot = {
  ...scope,
  summary: { status: 'pending' },
  workbooks: { assets: { status: 'ready', sources, sheets: [sheet] } },
}
const secondRun = { system_id: 2, review_domain: 'B', review_run_id: 102, run_no: 3 }

function gate() {
  let release
  const ready = new Promise(resolve => { release = resolve })
  return { release, ready }
}

function sheetPage(params) {
  const offset = Number(params.get('offset'))
  const search = params.get('q')?.toLowerCase()
  const hideSequence = params.get('exclude_sequence_from_search') === 'true'
  const rows = Array.from({ length: 102 }, (_, index) => ({
    source_review_domain: index < 100 ? 'B' : 'S',
    source_run_id: index < 100 ? 101 : 90,
    row_number: index < 100 ? index + 5 : index === 100 ? 18 : null,
    values: [index === 101 ? '无行号主机' : '同名主机', 5230, '设备-178', 0, false, null, { formula: index === 100 ? '=A18+1' : '=A1' }],
  })).filter(row => !search || row.values.some((value, index) =>
    !(hideSequence && sheet.headers[index] === '序号')
    && String(value?.formula ?? value ?? '').toLowerCase().includes(search)))
  return {
    ...scope, workbook_type: 'assets', sheet_name: sheet.name, headers: sheet.headers,
    row_sources: rowSources, total: rows.length, sample_count: 2, row_count: 104,
    rows: rows.slice(offset, offset + 100),
  }
}

async function openExtraction(page, name) {
  await openSystem(page, name)
  await page.getByRole('tablist', { name: '系统工作区' }).getByRole('tab', { name: '信息提取' }).click()
}

export default async function extractionSource(page, prefix = '', output) {
  const systems = buildSystems(2)
  Object.assign(systems[0], {
    review_domains: ['B', 'S'], latest_runs_by_domain: { B: 101, S: 103 },
    previous: [{ id: 103, review_domain: 'S', run_no: 7 }],
  })
  const oldRequests = gate()
  const downloadStarted = gate()
  const summaryStarted = gate()
  const sourceStarted = gate()
  const downloads = []
  const vxe = []
  let stale = true
  let staleSummary = true
  page.on('download', file => downloads.push(file.suggestedFilename()))
  page.on('request', request => {
    if (/\/assets\/vxe-.*\.js$/.test(request.url())) vxe.push(new URL(request.url()).pathname)
  })
  const { calls, unexpected } = await mockWorkspace(page, {
    prefix, systems,
    async intercept(route, { path, params }) {
      if (path === '/api/systems/1/extractions/metadata') await json(route, snapshot)
      else if (path === '/api/systems/1/extractions/rows') {
        const result = sheetPage(params)
        if (stale) {
          stale = false
          result.source_runs = [{ ...sourceRuns[0], review_run_id: 108 }, sourceRuns[1]]
          result.rows = [{ values: ['版本错配'] }]
        }
        await json(route, result)
      } else if (path === '/api/systems/2/extractions/metadata') {
        await json(route, {
          ...secondRun, summary: { status: 'ready', text: '新系统概述' },
          workbooks: { assets: { status: 'ready', sheets: [{ ...sheet, row_count: 1 }] } },
        })
      } else if (path === '/api/systems/2/extractions/rows') {
        // 老接口没有来源映射，不应将正文次序和查看轮次当作原件位置。
        await json(route, { ...secondRun, rows: [{ values: ['旧格式主机'] }], total: 1 })
      } else if (path === '/api/systems/1/extractions/assets-summary') {
        if (staleSummary) {
          staleSummary = false
          await json(route, { ...scope, source_runs: sourceRuns.slice(1), summary: { status: 'ready', text: '错配轮次概述' } })
        } else {
          summaryStarted.release()
          await oldRequests.ready
          await json(route, { ...scope, summary: { status: 'ready', text: '旧系统概述' } }).catch(() => {})
        }
      } else if (path === '/api/systems/1/extractions.xlsx') {
        downloadStarted.release()
        await oldRequests.ready
        await route.fulfill({ contentType: 'application/octet-stream', body: 'old export' }).catch(() => {})
      } else if (path === '/api/systems/1/runs/103/extractions/source/assets.xlsx') {
        sourceStarted.release()
        await oldRequests.ready
        await json(route, { detail: '旧系统源文件错误' }, 503).catch(() => {})
      } else if (path === '/api/systems/2/extractions.xlsx') await json(route, { detail: '新系统导出失败' }, 503)
      else return false
      return true
    },
  })
  assert.deepEqual(vxe, [], '首屏不请求 VXE')
  await openExtraction(page, '巡检系统001')
  const conflict = page.getByRole('alert').filter({ hasText: '工作表版本已变化' })
  await conflict.waitFor()
  assert.equal(await page.getByText('版本错配').count(), 0)
  await button(conflict, '重试').click()
  const panel = page.getByRole('dialog', { name: '核对原表位置' })
  const host = page.getByText('同名主机', { exact: true }).first()
  await host.click()
  assert.equal(await panel.count(), 0)
  const grid = page.locator('.extract-grid-wrap')
  assert.equal(await grid.getByText(/原表行号|来源域|5230/).count(), 0)
  assert.equal(await host.evaluate(el => el.closest('tr').innerText.replace(/\s+/g, ' ')), '1 同名主机 设备-178 0 否 — =A1')
  assert.ok(vxe.length && vxe.every(path => path.startsWith(prefix + '/assets/')))
  assert.equal(calls.filter(call => call.path.endsWith('/metadata')).length, 2)
  await page.getByRole('tab', { name: /云主机清单\s*102/ }).waitFor()
  const pager = page.getByRole('navigation', { name: '工作表分页' })
  await button(pager, '下一页').click()
  const formula = grid.getByText('=A18+1', { exact: true }).first()
  await formula.waitFor()
  const rowText = () => formula.evaluate(el => el.closest('tr').innerText.replace(/\s+/g, ' '))
  assert.equal(await rowText(), '101 同名主机 设备-178 0 否 — =A18+1')
  await formula.click()
  assert.equal(await panel.count(), 0)
  await saveScreen(page, output, 'extraction-source')
  await button(page, '放大表格').click()
  const expanded = page.getByRole('dialog', { name: /放大表格/ })
  await expanded.getByText('=A18+1', { exact: true }).first().click()
  assert.equal(await panel.count(), 0)
  assert.equal(await expanded.locator('table').getByText(/原表行号|来源域|5230/).count(), 0)
  await page.setViewportSize({ width: 375, height: 812 })
  await expanded.getByText('无行号主机', { exact: true }).first().click()
  assert.equal(await panel.count(), 0)
  assert.equal(await expanded.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await saveScreen(page, output, 'extraction-source-mobile')
  const location = await page.evaluate(() => history.state.workspaceNavigation.index)
  await page.goBack()
  await expanded.waitFor({ state: 'hidden' })
  await page.waitForFunction(index => history.state?.workspaceNavigation?.index === index, location)
  assert.ok(await button(page, '放大表格').evaluate(el => el === document.activeElement))
  await page.setViewportSize({ width: 1440, height: 900 })

  const summaryConflict = page.getByRole('alert').filter({ hasText: '概述轮次已变化' })
  await summaryConflict.waitFor()
  assert.equal(await page.getByText('错配轮次概述').count(), 0)
  assert.equal(await formula.isVisible(), true, '概述失败不影响表格')
  const renewed = page.waitForResponse(response => response.url().includes('/extractions/rows'))
  await button(summaryConflict, '更新台账').click()
  await renewed
  await formula.waitFor()
  const search = page.getByRole('searchbox', { name: '搜索工作表' })
  await search.fill('5230')
  await grid.locator('[data-slot="empty"]:visible').getByText('未找到匹配记录').waitFor()
  assert.equal(calls.findLast(call => call.path.endsWith('/rows')).params.get('exclude_sequence_from_search'), 'true')
  assert.equal(await grid.getByText('同名主机', { exact: true }).count(), 0)
  await search.fill('设备-178')
  await host.waitFor()
  assert.equal(await host.evaluate(el => el.closest('tr').innerText.replace(/\s+/g, ' ')), '1 同名主机 设备-178 0 否 — =A1')
  await search.fill('A18+1')
  await grid.getByText('无行号主机', { exact: true }).first().waitFor({ state: 'detached' })
  await formula.waitFor()
  assert.equal(await rowText(), '1 同名主机 设备-178 0 否 — =A18+1')
  assert.equal(calls.findLast(call => call.path.endsWith('/rows')).params.get('offset'), '0')

  try {
    await button(page, '下载提取表').click()
    await button(page, '下载源工作簿').click()
    await button(page, /下载 .*历史清单.xlsx/).click()
    await Promise.race([
      Promise.all([summaryStarted.ready, sourceStarted.ready, downloadStarted.ready]),
      page.waitForTimeout(7000).then(() => { throw new Error('未同时请求概述、提取表和源文件') }),
    ])
    await openExtraction(page, '巡检系统002')
    await page.getByText('新系统概述', { exact: true }).waitFor()
  } finally {
    oldRequests.release()
  }
  await button(page, '查看数据来源').focus()
  await page.getByRole('tooltip').getByText('源文件未记录').waitFor()
  assert.equal(await page.getByRole('tooltip').getByText('本轮解析').count(), 0)
  await button(page, '下载提取表').click()
  await page.getByText('新系统导出失败', { exact: true }).waitFor()
  await page.getByText('旧格式主机', { exact: true }).first().click()
  assert.equal(await panel.count(), 0)
  assert.equal(await page.getByText(/旧系统概述|旧系统源文件错误/).count(), 0)
  assert.deepEqual(downloads, [])
  assert.deepEqual(unexpected, [])
}
