import assert from 'node:assert/strict'
import { button, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function moduleLoading(page, prefix, output) {
  const requested = []
  let fail = true
  const assets = prefix + '/assets/'
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.includes('/assets/')) requested.push(path)
  })
  await page.route('**/WorkloadView-*.js', async route => {
    if (!fail) return route.fallback()
    fail = false
    return route.fulfill({ status: 404, contentType: 'text/plain', body: '旧版本组件' })
  })
  const { unexpected } = await mockWorkspace(page, { prefix, async intercept(route, { path }) {
    if (path === '/api/settings') {
      await route.fulfill({ status: 503, json: { detail: '演示配置服务维护中' } })
      return true
    }
  } })
  await page.getByText('暂无审核任务').waitFor()
  const count = name => requested.filter(url => url.startsWith(assets + name + '-') && url.endsWith('.js')).length
  for (const name of ['ExtractedView', 'SettingsView', 'vxe-table', 'WorkloadView', 'MonitorCommandsView', 'TasksView']) {
    assert.equal(count(name), 0, name + ' 不应在工作台预加载')
  }
  await button(page, '纳管工作量').click()
  const failed = page.getByRole('alert').filter({ hasText: '页面组件未能加载' })
  await failed.waitFor()
  assert.equal(count('WorkloadView'), 1)
  assert.ok(await button(page, /系统登记簿/).isVisible())
  await saveScreen(page, output, 'module-load-error' + (prefix ? '-prefix' : ''))
  await Promise.all([page.waitForEvent('load'), button(failed, '重新加载页面').click()])
  await button(page, /系统登记簿/).waitFor()
  await button(page, '纳管工作量').click()
  const tabs = page.getByRole('tablist', { name: '纳管工作量分类' })
  await tabs.waitFor()
  await button(page, /系统登记簿/).click()
  const matrix = page.getByRole('tab', { name: '材料域审核' })
  await matrix.waitFor()
  assert.equal(count('DomainReviewMatrix'), 0, '列表不预载矩阵')
  await matrix.click()
  await page.getByRole('combobox', { name: '任务处理状态' }).waitFor()
  await button(page, /审核任务/).click()
  await page.getByRole('heading', { name: '审核任务', exact: true }).first().waitFor()
  await button(page, /负责人列表/).click()
  await page.getByText('甲测试', { exact: true }).filter({ visible: true }).first().waitFor()
  await button(page, '系统设置').click()
  await page.getByText(/演示配置服务维护中/).first().waitFor()
  await button(page, '纳管工作量').click()
  await tabs.waitFor()
  assert.equal(count('WorkloadView'), 2)
  for (const name of ['DomainReviewMatrix', 'TasksView', 'AddressBookView', 'SettingsView']) assert.equal(count(name), 1, name)
  assert.equal(count('vxe-table'), 0)
  assert.deepEqual(requested.filter(path => !path.startsWith(assets)), [])
  assert.deepEqual(unexpected, [])
}
