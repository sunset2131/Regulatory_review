import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

async function focused(locator) {
  await locator.waitFor()
  assert.ok(await locator.evaluate(node => node === document.activeElement), 'expected focus on ' + locator)
}

async function expectDownload(page, action, filename) {
  const [file] = await Promise.all([page.waitForEvent('download'), action()])
  assert.equal(file.suggestedFilename(), filename)
  assert.equal(await file.failure(), null)
}

export default async function menuDialog(page, prefix, output) {
  const systems = buildSystems(2)
  systems[0].previous = [{
    id: 301, run_no: 2, review_domain: 'B', average_score: 75, status: 'failed',
    reviewed_at: '2026-12-01T09:00:00', system_id: 1,
  }]
  let templateAttempts = 0
  let spreadsheetAttempts = 0
  let releaseTemplates, releaseSubmission
  const pendingTemplates = new Promise(resolve => { releaseTemplates = resolve })
  const pendingSubmission = new Promise(resolve => { releaseSubmission = resolve })
  const attachment = (route, filename) => route.fulfill({
    status: 200,
    headers: { 'Content-Disposition': 'attachment; filename="' + filename + '"' },
    contentType: 'application/octet-stream',
    body: 'offline fixture',
  })
  const { calls, unexpected } = await mockWorkspace(page, {
    systems,
    async intercept(route, { method, path }) {
      if (path === '/api/material-templates') {
        await pendingTemplates
        await json(route, [
          { id: 'first', name: '应用系统模板', filename: 'app.zip' },
          { id: 'second', name: '主机接入模板', filename: 'host.zip' },
        ])
      } else if (path === '/api/material-templates/second/download') {
        if (++templateAttempts === 1) await json(route, { detail: '模板暂不可用' }, 503)
        else await attachment(route, 'host.zip')
      } else if (path === '/api/review-runs/101/report.pdf') {
        await attachment(route, 'round-101.pdf')
      } else if (path === '/api/review-runs/301/report.xlsx') {
        if (++spreadsheetAttempts === 1) await json(route, { detail: '电子表格暂不可用' }, 503)
        else await attachment(route, 'round-301.xlsx')
      } else if (method === 'POST' && path === '/api/address-book/contacts') {
        await pendingSubmission
        await json(route, { detail: '本次保存失败' }, 503)
      } else return false
      return true
    },
  })
  const press = key => page.keyboard.press(key)
  const menu = page.getByRole('menu')
  const menuItem = name => page.getByRole('menuitem', { name })
  const template = button(page, '下载材料模板')
  const upload = button(page, '投递纳管材料')
  const account = button(page, /账号操作/)
  const host = menuItem(/主机接入模板/)
  await template.press('Enter')
  await menu.getByText('正在加载模板…').waitFor()
  await press('Escape')
  await focused(template)
  await account.press('Enter')
  const loaded = page.waitForResponse(response => response.url().endsWith('/api/material-templates'))
  releaseTemplates()
  await loaded
  await focused(menuItem('修改密码'))
  await press('Escape')
  await focused(account)
  await template.press('ArrowUp')
  await focused(host)
  await saveScreen(page, output, 'menu-templates')
  await press('Enter')
  await page.getByText('模板下载失败', { exact: true }).waitFor()
  await focused(host)
  await expectDownload(page, () => press('Enter'), 'host.zip')
  await menu.waitFor({ state: 'hidden' })
  await focused(template)
  assert.equal(templateAttempts, 2)
  await button(page, '关闭提示').click()

  await template.press('Home')
  await focused(menuItem(/应用系统模板/))
  await press('Tab')
  await menu.waitFor({ state: 'hidden' })
  await focused(upload)
  await account.press('End')
  await focused(menuItem('退出登录'))
  await saveScreen(page, output, 'menu-account')
  await press('Shift+Tab')
  await menu.waitFor({ state: 'hidden' })
  await focused(button(page, '刷新'))

  await openSystem(page, '巡检系统001')
  const crumbs = page.getByRole('navigation', { name: '当前位置' })
  assert.equal(await button(crumbs, '系统登记簿').getAttribute('data-slot'), 'breadcrumb-link')
  const report = button(page, '下载报告')
  const pdf = menuItem('导出 PDF 报告')
  const sheet = menuItem('导出 XLSX 报告')
  await report.press('ArrowDown')
  await focused(pdf)
  await press('End')
  await focused(sheet)
  await press('Home')
  await focused(pdf)
  await saveScreen(page, output, 'menu-reports')
  await expectDownload(page, () => press('Enter'), 'round-101.pdf')
  await menu.waitFor({ state: 'hidden' })
  await focused(report)

  await report.click()
  await pdf.waitFor()
  // 直接切换轮次，验证即使没有菜单外 pointerdown，下载菜单也会关闭。
  await button(page, /第 2 轮/).dispatchEvent('click')
  await menu.waitFor({ state: 'hidden' })
  await page.locator('.round-card[aria-current="step"]').getByText('第 2 轮', { exact: true }).waitFor()
  await report.click()
  await sheet.click()
  await page.getByText('电子表格暂不可用').waitFor()
  await report.press('ArrowUp')
  await focused(sheet)
  await expectDownload(page, () => press('Enter'), 'round-301.xlsx')
  assert.deepEqual(calls.filter(c => c.path.includes('/report.')).map(c => c.path), [
    '/api/review-runs/101/report.pdf',
    '/api/review-runs/301/report.xlsx',
    '/api/review-runs/301/report.xlsx',
  ])

  await button(page, /负责人列表/).click()
  const add = button(page, '新增负责人')
  await add.click()
  const dialog = page.getByRole('dialog', { name: '新增负责人' })
  const close = button(dialog, '关闭')
  const email = dialog.locator('#address-book-email')
  await focused(dialog.locator('#address-book-name'))
  assert.equal(await dialog.getAttribute('aria-describedby'), null)
  await dialog.locator('#address-book-name').fill('赵测试')
  await dialog.locator('#address-book-phone').fill('57401')
  await email.fill('reviewer@example.org')
  await button(dialog, '确认保存').click()
  await dialog.getByText(/保存中/).waitFor()
  try {
    await close.click()
    await press('Escape')
    await page.mouse.click(2, 2)
    assert.ok(await dialog.isVisible(), 'submission guard must block all three close paths')
    assert.equal(await email.inputValue(), 'reviewer@example.org')
    assert.equal(await page.locator('#app').evaluate(app => app.inert), true)
    await saveScreen(page, output, 'dialog-saving')
  } finally {
    releaseSubmission()
  }
  await dialog.getByText('本次保存失败').waitFor()
  await close.click()
  await button(page, '放弃修改').click()
  await dialog.waitFor({ state: 'hidden' })
  await focused(add)
  assert.equal(await page.locator('#app').evaluate(app => app.inert), false)
  assert.deepEqual(unexpected, [])
}
