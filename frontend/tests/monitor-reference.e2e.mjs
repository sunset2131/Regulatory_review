import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

function sample(domain, id, title) {
  const mount = { name: 'mount_point', reason: 'platform_mismatch', placeholder: '__FILL_WINDOWS_MOUNT_POINT__' }
  return {
    item_id: String(id), title, readiness: 'template', review_domain: domain,
    missing_parameters: [mount], check_type: 'disk_free_bytes',
    target: { host: 'test-' + id }, source: { workbook: 'assets', row_number: id, source_run_id: 101 },
    commands: {
      bash: { readiness: 'ready', command: 'Bash fixture ' + id, missing_parameters: [], execution: 'local' },
      powershell: { readiness: 'template', command: 'PowerShell fixture ' + mount.placeholder, missing_parameters: [mount] },
    },
  }
}

export default async function monitorReference(page, prefix, output) {
  const systems = buildSystems(2)
  systems[0].review_domains = ['B', 'S']
  systems[0].latest_runs_by_domain = { B: 101, S: 90 }
  systems[0].previous = [{ id: 90, run_no: 2, system_id: 1, review_domain: 'S', status: 'passed' }]
  const filename = 'scope.xlsx'
  const downloads = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  let release
  const delayed = new Promise(resolve => { release = resolve })
  let slowDownload = false
  let unavailable = false
  const xlsx = '/api/systems/1/monitor-commands.xlsx'
  const { calls, unexpected } = await mockWorkspace(page, { prefix, systems, async intercept(route, { path, params }) {
    if (path === xlsx) {
      if (slowDownload) {
        await delayed
        await json(route, { detail: '过期的导出失败' }, 503)
      } else if (unavailable) {
        await json(route, { detail: '监控表生成失败' }, 503)
      } else {
        await route.fulfill({ body: 'synthetic export', headers: { 'content-disposition': 'attachment; filename=' + filename } })
      }
      return true
    }
    if (path === '/api/systems/2/monitor-commands') {
      await json(route, { categories: [] })
      return true
    }
    if (path !== '/api/systems/1/monitor-commands') return false
    const aggregated = params.get('review_domain') === 'all'
    const noCommand = sample('S', 4, '无脚本示例')
    delete noCommand.commands.powershell
    await json(route, {
      review_domain: aggregated ? 'all' : 'S',
      run_no: aggregated ? null : 2,
      source_runs: aggregated ? [
        { review_domain: 'B', review_run_id: 101, domain_run_no: 2 },
        { review_domain: 'S', review_run_id: 90, domain_run_no: 1 },
      ] : [],
      workbook_states: { assets: { status: 'ready', source_run_id: 101 } },
      categories: [
        { key: 'disk', name: '磁盘', items: aggregated
          ? [sample('B', 1, '磁盘参考'), sample('S', 2, 'S 域磁盘'), noCommand]
          : [sample('S', 2, '第二轮磁盘')] },
        { key: 'host', name: '主机', items: aggregated ? [sample('B', 3, '主机参考')] : [] },
      ],
    })
    return true
  } })
  const main = page.locator('#workspace')
  const panel = main.getByRole('tabpanel')
  const shell = name => button(panel.getByRole('group', { name: '命令环境' }), name)
  const download = button(panel, '导出当前范围全部')
  const row = title => panel.locator('article').filter({ hasText: title })
  const disk = row('S 域磁盘')
  const exportWithName = async () => {
    const [result] = await Promise.all([page.waitForEvent('download'), download.click()])
    assert.equal(result.suggestedFilename(), filename)
  }

  await openSystem(page, '巡检系统001')
  await main.getByRole('tab', { name: '监控命令参考' }).click()
  await panel.getByText(/巡检系统001 · 全部域 · 各域最新轮次/).waitFor()
  await panel.getByText(/共 4 项，包含 Bash 和 PowerShell/).waitFor()
  await disk.getByText('参数完整', { exact: true }).waitFor()
  assert.equal(await disk.getByText('待填参数', { exact: true }).count(), 0)
  await page.evaluate(() => {
    window.copied = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: text => new Promise(resolve => {
        window.copied.push(text)
        window.finishCopy = resolve
      }),
    } })
  })
  await button(disk, '复制命令').click()
  await shell('PowerShell').click()
  await page.evaluate(() => window.finishCopy())
  await disk.getByText(/挂载点.*平台不匹配/).waitFor()
  assert.equal(await disk.getByText('已复制').count(), 0)
  assert.equal(await row('无脚本示例').getByRole('button', { name: /复制/ }).count(), 0)
  await page.evaluate(() => { navigator.clipboard.writeText = async text => window.copied.push(text) })
  await button(disk, '复制模板').click()
  await disk.getByText('已复制').waitFor()
  assert.deepEqual(await page.evaluate(() => window.copied), ['Bash fixture 2', 'PowerShell fixture __FILL_WINDOWS_MOUNT_POINT__'])
  await button(panel.getByRole('group', { name: '监控类别' }), /^磁盘/).click()
  await button(panel.getByRole('group', { name: '来源域' }), 'S 域').click()
  await panel.getByRole('searchbox').fill('test-2')
  assert.equal(await panel.locator('article').count(), 1)
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied') } })
  await button(disk, '复制模板').press('Enter')
  await disk.getByRole('alert').filter({ hasText: '手动复制' }).waitFor()
  assert.equal(await disk.locator('pre').textContent(), 'PowerShell fixture __FILL_WINDOWS_MOUNT_POINT__')
  await exportWithName()
  await page.setViewportSize({ width: 375, height: 820 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await disk.evaluate(el => el.scrollIntoView({ block: 'center' }))
  assert.ok(await main.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  await saveScreen(page, output, 'monitor-template-375')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  slowDownload = true
  try {
    await Promise.all([page.waitForRequest(req => new URL(req.url()).pathname === xlsx), download.click()])
    await main.locator('.round-card').filter({ hasText: '第 2 轮' }).click()
    await panel.getByText(/巡检系统001 · S 域 · 第 2 轮/).waitFor()
    assert.ok(await download.isEnabled())
    assert.equal(await disk.count(), 0)
  } finally {
    slowDownload = false
    release()
  }
  await exportWithName()
  assert.equal(await main.getByText(/过期的导出失败/).count(), 0)
  assert.deepEqual(downloads, [filename, filename])
  unavailable = true
  await download.click()
  await panel.getByRole('alert').filter({ hasText: '监控表生成失败' }).waitFor()
  await button(main, '下一系统').click()
  await main.getByRole('heading', { name: '巡检系统002', level: 1 }).waitFor()
  await main.getByRole('tab', { name: '监控命令参考' }).click()
  await panel.getByText('本轮暂无可生成的监控命令').waitFor()
  assert.equal(await panel.getByRole('alert').count(), 0)
  assert.equal(await panel.locator('article').count(), 0)
  assert.ok(await download.isDisabled())
  assert.deepEqual(calls.filter(call => call.path === xlsx).map(call => call.params.toString()),
    ['review_domain=all', 'review_domain=all', 'run_id=90', 'run_id=90'])
  assert.deepEqual(unexpected, [])
}
