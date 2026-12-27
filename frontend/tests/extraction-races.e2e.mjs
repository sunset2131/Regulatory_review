import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

const extraction = '/api/systems/1/extractions/'
const historyPath = '/api/asset-ledger/history'

function gate() {
  let release
  const ready = new Promise(resolve => { release = resolve })
  return { ready, release }
}

const sheet = (name, row_count = 205) => ({ name, headers: ['数据项'], row_count })

async function prepare(page, prefix) {
  const probe = gate()
  const slowHistory = gate()
  const oldRows = gate()
  const snapshot = {
    review_domain: 'B', summary: { status: 'pending' },
    workbooks: {
      interfaces: { status: 'ready', sheets: [sheet('接口明细'), sheet('样例表', 1)] },
      assets: { status: 'ready', sheets: [sheet('计算节点'), sheet('系统拓扑图', 0)] },
    },
  }
  let polls = 0
  let first = true
  const { calls, unexpected } = await mockWorkspace(page, {
    prefix,
    systems: buildSystems(1),
    async intercept(route, { path, params }) {
      if (path === extraction + 'metadata') await json(route, snapshot)
      else if (path === extraction + 'assets-summary') {
        if (++polls === 1) await json(route, { detail: '读取概述暂不可用' }, 503)
        else await json(route, { summary: { status: 'ready', text: '概述刷新成功' } })
      } else if (path === extraction + 'rows') {
        const name = params.get('sheet_name')
        const query = params.get('q')
        if (name === '样例表') {
          await probe.ready
          await json(route, { rows: [{ values: ['【示例】填写说明'] }], total: 1 })
        } else if (first) {
          first = false
          await json(route, { detail: '工作表暂不可用' }, 503)
        } else {
          if (query === '过期') await oldRows.ready
          const text = name + '-' + (query || params.get('offset'))
          await json(route, { rows: [{ values: [text] }], total: query ? 1 : 205 }).catch(() => {})
        }
      } else if (path === '/api/asset-ledger/table-catalog') await json(route, { tables: [] })
      else if (path === historyPath) {
        const operator = params.get('operator') || '原操作者'
        if (operator === '慢请求') await slowHistory.ready
        const n = Number(params.get('offset')) + 1
        await json(route, {
          total: 205,
          items: [{
            id: n, request_id: 'req-' + n, record_id: n, version: 1, created_at: '2026-12-11T16:00:00Z',
            table_code: 'assets', table_name: '资产清单', review_domain: 'B', source_type: 'api',
            operation: 'api_update', field_label: '字段', old_value: false, new_value: 0, operator,
          }],
        }).catch(() => {})
      } else return false
      return true
    },
  })
  await openSystem(page, '巡检系统001')
  await page.getByRole('tablist', { name: '系统工作区' }).getByRole('tab', { name: '信息提取' }).click()
  return { calls, unexpected, probe, oldRows, slowHistory }
}

async function checkSheets(page, state) {
  const card = page.locator('section[data-slot="card"]').filter({ has: page.getByRole('heading', { name: '材料提取信息台账' }) }).last()
  const rowError = card.getByRole('alert').filter({ hasText: '工作表暂不可用' })
  const summaryError = page.getByRole('alert').filter({ hasText: '读取概述暂不可用' })
  await rowError.first().waitFor()
  await summaryError.first().waitFor()
  assert.ok(await rowError.first().isVisible(), '概述轮询失败不能替换工作表错误')
  await button(summaryError, '重试读取概述').click()
  await page.getByText('概述刷新成功').waitFor()
  assert.ok(await rowError.first().isVisible(), '概述刷新成功不能清除工作表错误')
  await button(rowError, '重试').click()
  await card.getByText('接口明细-0', { exact: true }).first().waitFor()

  const tabs = card.getByRole('tablist', { name: '提取工作表' })
  await tabs.getByRole('tab', { name: /计算节点/ }).click()
  await button(card, '放大表格').click()
  const expanded = page.getByRole('dialog', { name: /放大表格/ })
  const expandedTabs = expanded.getByRole('tablist', { name: '放大工作表' })
  const pager = expanded.getByRole('navigation', { name: '放大工作表分页' })
  await expanded.getByText('计算节点-0', { exact: true }).first().waitFor()
  await button(pager, '下一页').press('Enter')
  await expanded.getByText('计算节点-100', { exact: true }).first().waitFor()
  await expandedTabs.getByRole('tab', { name: /样例表/ }).waitFor()
  state.probe.release()
  await expandedTabs.getByRole('tab', { name: /样例表/ }).waitFor({ state: 'hidden' })
  assert.ok(await expanded.isVisible(), '前置样例表隐藏后不能跳到下一张拓扑图')
  const selected = expandedTabs.getByRole('tab', { name: /计算节点/, selected: true })
  assert.ok(await selected.isVisible())
  assert.ok(await selected.evaluate(tab => {
    const panel = document.getElementById(tab.getAttribute('aria-controls'))
    return panel?.getAttribute('aria-labelledby') === tab.id
  }), '隐藏相邻页签后，选中页签仍需指向自己的内容面板')
  assert.ok(await expanded.getByText('计算节点-100', { exact: true }).first().isVisible())

  const search = expanded.getByRole('searchbox', { name: '搜索放大工作表' })
  const previous = page.waitForRequest(r => new URL(r.url()).searchParams.get('q') === '过期')
  await search.fill('过期')
  await previous
  const from = state.calls.length
  await search.fill('新关键词')
  await expandedTabs.getByRole('tab', { name: /接口明细/ }).press('Enter')
  state.oldRows.release()
  await expanded.getByText('接口明细-新关键词', { exact: true }).first().waitFor()
  const requested = state.calls.slice(from).filter(c => c.path.endsWith('/rows') && c.params.get('sheet_name') === '接口明细')
  assert.deepEqual(requested.map(c => [c.params.get('q'), c.params.get('offset')]), [['新关键词', '0']])
  await page.keyboard.press('Escape')
  await card.getByText('接口明细-新关键词', { exact: true }).first().waitFor()
  assert.equal(await card.getByRole('searchbox').inputValue(), '新关键词')
  await button(card, '修改历史').click()
}

async function checkHistory(page, state) {
  const ledger = page.getByRole('dialog', { name: '正式台账修改历史' })
  const pager = ledger.getByRole('navigation', { name: '修改历史分页' })
  const next = button(pager, '下一页')
  const rows = ledger.getByRole('article')
  const histories = () => state.calls.filter(c => c.path === historyPath)
  await rows.getByText('2026-12-12 00:00:00', { exact: true }).waitFor()
  assert.ok(await rows.getByText('0', { exact: true }).isVisible())
  assert.ok(await rows.getByText('false', { exact: true }).isVisible())
  await button(ledger, '更多筛选').click()
  const operator = ledger.getByRole('textbox', { name: '操作者' })
  await next.click()
  await rows.getByText('记录 #101').waitFor()
  const count = histories().length
  await operator.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    el.value = '拼音'
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: el.value, isComposing: true }))
  })
  await page.waitForTimeout(400)
  assert.equal(histories().length, count, '组合输入尚未结束时不能发送请求')
  const old = page.waitForRequest(r => new URL(r.url()).searchParams.get('operator') === '慢请求')
  await operator.evaluate(el => {
    el.value = '慢请求'
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.value }))
  })
  assert.equal(await rows.count(), 0)
  assert.ok(await next.isDisabled(), '防抖期间不能按旧页数跳页')
  await next.evaluate(el => el.click())
  await old
  await operator.fill('新操作者')
  state.slowHistory.release()
  await rows.filter({ hasText: '新操作者' }).getByText('记录 #1', { exact: true }).waitFor()
  assert.deepEqual(histories().slice(count).map(c => [c.params.get('operator'), c.params.get('offset')]), [
    ['慢请求', '0'], ['新操作者', '0'],
  ])
  const start = ledger.getByLabel('开始日期')
  const end = ledger.getByLabel('结束日期')
  await end.fill('2026-12-12')
  await start.fill('2026-12-13')
  await ledger.getByRole('alert').filter({ hasText: '开始日期不能晚于结束日期' }).waitFor()
  assert.ok(!histories().some(c => c.params.get('from')?.startsWith('2026-12-13')))
  await start.fill('2026-12-12')
  await rows.first().waitFor()
  assert.equal(histories().at(-1).params.get('from'), '2026-12-12T00:00:00.000000+08:00')
  assert.equal(histories().at(-1).params.get('to'), '2026-12-12T23:59:59.999999+08:00')
}

export default async function extractionRaces(page, prefix = '') {
  const state = await prepare(page, prefix)
  await checkSheets(page, state)
  await checkHistory(page, state)
  assert.deepEqual(state.unexpected, [])
}
