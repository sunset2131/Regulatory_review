import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace } from './review-fixture.mjs'

export default async function recovery(page) {
  const systems = buildSystems(105)
  const current = systems[0]
  const initial = { system_id: 1, id: 301, review_domain: 'B', run_no: 2, status: 'failed', review_type: 'full' }
  const latest = { ...initial, id: 101, run_no: 3 }
  const other = { ...initial, id: 401, run_no: 4, review_domain: 'M' }
  Object.assign(current, { latest_run_id: 401, latest_runs_by_domain: { M: 401, B: 101 }, review_domains: ['M', 'B'] })
  let scenario = ''
  let waitForRuns
  let invalid = false
  let removed = false
  const { unexpected, calls } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/review-tasks') {
      const task = { id: 1, status: 'succeeded', task_type: 'existing_full', system_display_name: current.display_name,
        system_id: 1, run_no: 2, review_run_id: invalid ? 999 : 301, requested_domain: 'B', review_status: 'failed' }
      await json(route, { items: params.get('active') === 'true' ? [] : [task] })
    } else if (path === '/api/systems/1/runs') {
      if (scenario === 'slow') {
        scenario = ''
        await new Promise(resolve => { waitForRuns(resolve) })
      }
      if (scenario === 'error') {
        scenario = ''
        await json(route, { detail: '轮次读取中断' }, 503)
      } else {
        await json(route, { system: current, runs: removed ? [other, latest] : [other, latest, initial] }).catch(() => {})
      }
    } else if (path.startsWith('/api/review-runs/')) {
      const run = [other, latest, initial].find(item => item.id === Number(path.split('/').pop()))
      if (!run) return false
      await json(route, { run, system: current, report: { check_results: [
        { item_name: '已打开轮次 ' + run.id, pass: false, score: 0, review_item_id: run.id + 500, run_id: run.id },
      ] } })
    } else if (path === '/api/settings') {
      const groups = [['review_ai', '审核 AI'], ['mail', '邮件通道']].map(([key, label]) => ({
        key, label, version: 1, effective_version: 'effective', file_version: 'file', fields: [],
      }))
      await json(route, { groups })
    } else if (path === '/api/settings/history') {
      await json(route, { items: [], total: 0 })
    } else return false
    return true
  } })
  const task = button(page, '查看报告')
  const report = id => page.getByText('已打开轮次 ' + id, { exact: true })
  for (const action of ['back-forward', 'refresh']) {
    if (action === 'refresh') await page.reload()
    scenario = 'slow'
    const started = new Promise(resolve => { waitForRuns = resolve })
    await task.click()
    const release = await started
    if (action === 'back-forward') {
      await page.goBack()
      await task.waitFor()
      release()
      await page.goForward()
    } else {
      await button(page, '刷新').click()
    }
    await report(301).waitFor()
    if (action === 'refresh') release()
    assert.equal(await button(page, 'B 域').getAttribute('aria-pressed'), 'true')
    assert.equal(await button(page, '人工确认通过').isVisible(), false)
  }

  await page.reload()
  scenario = 'error'
  await task.click()
  await page.getByText('轮次读取中断').waitFor()
  await button(page, '重新加载系统').click()
  await report(301).waitFor()
  assert.deepEqual([...new Set(calls.filter(c => c.path.startsWith('/api/review-runs/')).map(c => c.path))], ['/api/review-runs/301'])
  removed = true
  await button(page, '刷新').click()
  await report(101).waitFor()
  assert.equal(await button(page, 'B 域').getAttribute('aria-pressed'), 'true')
  assert.equal(calls.filter(c => c.path === '/api/review-runs/401').length, 0)
  await page.getByText(/第 2 轮已移除/).waitFor()

  invalid = true
  await page.reload()
  await task.click()
  await page.getByText(/指定轮次不在本系统/).waitFor()
  await page.goBack()
  await button(page, /系统登记簿/).click()
  const search = page.getByRole('textbox', { name: '筛选系统名称' })
  await search.fill('系统00')
  await page.locator('[data-system-id="1"]:visible .system-name').click()
  await page.getByText('全部域最新结果').waitFor()
  assert.equal(await page.getByText(/指定轮次不在本系统/).count(), 0)
  const position = page.getByRole('navigation', { name: '连续查看系统' })
  await position.getByText('1 / 9').waitFor()
  await page.getByRole('tab', { name: '负责人', exact: true }).click()
  await button(page, '保存负责人').waitFor()
  await button(page, '系统设置').click()
  await button(page, /邮件通道/).click()
  await page.waitForURL('**/settings?group=mail')
  await button(page, '返回上一页').click()
  await position.getByText('1 / 9').waitFor()
  await button(page, '保存负责人').waitFor()
  await button(page, '返回系统登记簿').click()
  await search.waitFor()
  assert.equal(await search.inputValue(), '系统00')

  // 后退不能让弹层后面的页面变动，也不能丢失编辑中的记录。
  await button(page, '投递纳管材料').click()
  const uploader = page.getByRole('dialog', { name: '投递新系统材料' })
  await uploader.waitFor()
  await page.goBack()
  await uploader.waitFor()
  await page.keyboard.press('Escape')
  await search.waitFor()
  await button(page, /负责人列表/).click()
  await button(page, '新增负责人').click()
  const name = page.locator('#address-book-name')
  await name.fill('尚未保存')
  await page.goBack()
  await page.getByRole('dialog', { name: '放弃本次修改？' }).waitFor()
  assert.equal(await name.inputValue(), '尚未保存')
  await button(page, '继续编辑').click()
  assert.equal(await name.inputValue(), '尚未保存')
  assert.deepEqual(unexpected, [])
}
