import assert from 'node:assert/strict'
import { button, mockWorkspace, openSystem, json, saveScreen } from './review-fixture.mjs'
import { checkText } from './contrast.mjs'

const sample = (title, id) => ({
  item_id: String(id), title, readiness: 'ready', target: { host: 'fixture-' + id },
  source: { sheet: '测试表', source_run_id: 101 },
  commands: {
    bash: { readiness: 'ready', command: 'printf "fixture-' + id + '"' },
    powershell: { readiness: 'ready', command: 'Write-Output "fixture-' + id + '"' },
  },
})

export default async function systemTabs(page, prefix, output) {
  let monitorCalls = 0
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path }) {
    if (path.endsWith('/monitor-commands')) {
      if (++monitorCalls === 1) await json(route, { detail: '暂时无法读取监控项' }, 503)
      else await json(route, { run_no: 3, categories: [
        { key: 'disk', name: '磁盘用量', items: [sample('磁盘检查', 1)] },
        { key: 'host', name: '主机信息', items: [sample('主机检查', 2)] },
      ] })
      return true
    }
    if (path === '/api/review-runs/101') {
      const checks = ['访问控制', '配置核对'].map((name, index) => ({
        item_name: name, review_status: 'failed', pass: false, score: index === 0 ? 20 : 70,
        reason: name + '说明', suggestions: ['补充说明'], review_item_id: 302 + index,
        missing_fields: ['测试字段'], fields: { 核对: true },
      }))
      await json(route, { run: { id: 101, system_id: 1, review_domain: 'B', run_no: 3 }, report: {
        check_results: checks, summary: { passed: 0, failed: 2, total: 2, average_score: 45 },
        coverage: { 材料一: true, 材料二: false },
      } })
      return true
    }
    return false
  } })
  await openSystem(page, '巡检系统001')
  const tabs = page.getByRole('tablist', { name: '系统工作区' })
  const tab = name => tabs.getByRole('tab', { name })
  const panel = page.locator('#workspace [data-slot="tabs-content"]').first()
  const verifyTab = async name => {
    assert.equal(await tab(name).getAttribute('aria-selected'), 'true')
    assert.equal(await panel.getAttribute('aria-labelledby'), await tab(name).getAttribute('id'))
    assert.equal(await tab(name).getAttribute('aria-controls'), await panel.getAttribute('id'))
  }
  await panel.getByRole('progressbar', { name: '材料覆盖' }).waitFor()
  await verifyTab('审核报告')
  await tab('监控命令参考').press('Enter')
  await panel.getByRole('alert').filter({ hasText: '暂时无法读取监控项' }).waitFor()
  await verifyTab('监控命令参考')
  await button(panel, '重试').click()
  await panel.getByRole('heading', { name: '磁盘检查' }).waitFor()
  assert.equal(monitorCalls, 2)
  assert.equal(await panel.locator('article[data-slot="card"]').count(), 2)
  assert.equal(await panel.getByRole('group', { name: '监控类别' }).getAttribute('data-slot'), 'toggle-group')
  await button(panel, /^主机信息/).click()
  assert.equal(await panel.locator('article').count(), 1)
  await button(panel, 'PowerShell').click()
  await panel.getByText('Write-Output "fixture-2"', { exact: true }).waitFor()
  await checkText(page, '[data-slot="toggle-group-item"]')
  const search = panel.getByRole('searchbox', { name: '搜索监控项' })
  await search.fill('无此项')
  await panel.locator('[data-slot="empty"]').getByText('未找到匹配的监控项').waitFor()
  await search.fill('fixture-2')
  await panel.getByRole('heading', { name: '主机检查' }).waitFor()
  await saveScreen(page, output, 'monitor-commands')
  await tab('整改清单').press('Space')
  await panel.getByRole('heading', { name: '配置核对' }).waitFor()
  await verifyTab('整改清单')
  await button(panel, '高优先级').click()
  await panel.getByRole('heading', { name: '访问控制' }).waitFor()
  assert.equal(await panel.getByRole('heading', { name: '配置核对' }).count(), 0)
  await button(panel, '低优先级').click()
  await button(panel, '查看全部优先级').click()
  await panel.getByRole('heading', { name: '配置核对' }).waitFor()
  await saveScreen(page, output, 'rectification')
  assert.ok(calls.filter(call => call.path.endsWith('/monitor-commands')).every(call =>
    call.method === 'GET' && call.params.get('run_id') === '101' && !call.params.has('review_domain')))
  assert.deepEqual(unexpected, [])
}
