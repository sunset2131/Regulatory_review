import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'

export default async function correctness(page, prefix, output) {
  const systems = buildSystems()
  let denySave = true
  let releaseSave
  let failLoad = false
  let forceCalls = 0
  let submitted
  let account = 'ownerA'
  const fixture = await mockWorkspace(page, { systems, async intercept(route, call) {
    if (call.path === '/api/auth/session') {
      await json(route, { state: 'authenticated', username: account })
      return true
    }
    if (call.path.endsWith('/contacts') && call.method === 'PUT') {
      if (!denySave) return false
      await new Promise(resolve => { releaseSave = resolve })
      await json(route, { detail: '模拟保存失败' }, 500)
      return true
    }
    if (call.path === '/api/systems/2/contacts' && failLoad) {
      await json(route, { detail: '列表暂时不可用' }, 503)
      return true
    }
    if (call.path.endsWith('/force-pass')) {
      forceCalls++
      submitted = call
      systems[0].previous = [{ id: 101, run_no: 3, review_domain: 'B', status: 'failed' }]
      systems[0].latest_run_id = 201
      systems[0].latest_runs_by_domain.B = 201
      systems[0].run_count = 4
      await json(route, { detail: '该材料域最新轮次已变化，请刷新后重新确认。' }, 409)
      return true
    }
  } })
  await button(page, /平均分/).getByText(/^85(\.0+)?$/).waitFor()
  await saveScreen(page, output, 'overview')
  await openSystem(page, '巡检系统001')
  await button(page, '人工确认通过').click()
  const confirmation = page.getByText(/确认将.*人工确认为通过/)
  await confirmation.waitFor()
  assert.match(await confirmation.innerText(), /巡检系统001.*第 3 轮/)
  await page.getByLabel('确认说明').fill('   ')
  assert.ok(await button(page, '确认通过并通知负责人').isDisabled())
  await page.getByLabel('确认说明').fill('  已查阅现场记录  ')
  await button(page, '确认通过并通知负责人').click()
  await page.getByText(/最新轮次已变化/).waitFor()
  assert.equal(forceCalls, 1)
  assert.equal(submitted.method, 'POST')
  assert.equal(submitted.path, '/api/systems/1/force-pass')
  assert.equal(submitted.params.get('review_domain'), 'B')
  assert.equal(submitted.params.get('base_run_id'), '101')
  assert.deepEqual(submitted.data, { reason: '已查阅现场记录' })
  assert.ok(!await button(page, '确认通过并通知负责人').isVisible() || await button(page, '确认通过并通知负责人').isDisabled())
  await button(page, '刷新审核结果').click()
  await confirmation.waitFor({ state: 'hidden' })
  await button(page, '人工确认通过').click()
  await page.getByText(/确认将.*第 4 轮.*人工确认为通过/).waitFor()
  assert.equal(forceCalls, 1, 'reloading must not repeat a manual decision')
  await button(page, '取消').click()
  const contacts = () => page.getByRole('tab', { name: '负责人', exact: true }).click()
  const tab = () => page.getByRole('tab', { name: '审核报告', exact: true }).click()
  await contacts()
  await selectPair(page)
  const firstToggle = page.getByRole('checkbox', { name: '甲测试接收邮件' })
  await firstToggle.uncheck()
  await tab()
  await contacts()
  await expectPair(page)
  assert.equal(await firstToggle.isChecked(), false, 'checkbox state must survive a remount')
  await firstToggle.check()
  const pending = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/contacts'))
  await button(page, '保存负责人').click()
  await pending
  await tab()
  await contacts()
  await expectPair(page)
  assert.ok(await button(page, '保存负责人').isDisabled())
  releaseSave()
  await page.getByText(/模拟保存失败/).waitFor()
  await expectPair(page)
  failLoad = true
  await openSystem(page, '巡检系统002')
  await contacts()
  await page.getByText(/列表暂时不可用/).waitFor()
  assert.ok(await button(page, '保存负责人').isDisabled())
  failLoad = false
  await button(page, '重新加载').click()
  await button(page, '保存负责人').waitFor()
  await page.getByText('暂未选择负责人').waitFor()
  assert.equal(await page.locator('[data-owner-name]').count(), 0)
  await openSystem(page, '巡检系统001')
  await contacts()
  await expectPair(page)
  await page.getByText(/模拟保存失败/).waitFor()
  denySave = false
  await button(page, '保存负责人').click()
  await page.getByText('负责人已保存。').waitFor()
  const saved = fixture.calls.filter(c => c.method === 'PUT' && c.path === '/api/systems/1/contacts').at(-1)
  assert.deepEqual(saved.data, { version: 0, contacts: [
    { address_book_contact_id: 1, address_book_version: 'person-1', enabled: true },
    { address_book_contact_id: 2, address_book_version: 'person-2', enabled: true },
  ] })
  assert.deepEqual(fixture.contacts.get(1).map(c => c.email), ['person1@example.org', 'person2@example.org'])
  assert.equal(fixture.contacts.has(2), false)
  await tab()
  await contacts()
  await expectPair(page)
  assert.equal(await button(page, '放弃修改').count(), 0)
  await firstToggle.uncheck()
  await button(page, '放弃修改').click()
  assert.equal(await firstToggle.isChecked(), true)
  await firstToggle.uncheck()
  await button(page, '放弃修改').waitFor()
  account = 'ownerB'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('ownerB', { exact: true }).first().waitFor()
  await openSystem(page, '巡检系统001')
  await contacts()
  await page.locator('[data-owner-name]').filter({ hasText: '甲测试' }).waitFor()
  assert.equal(await firstToggle.isChecked(), true, 'a different administrator must see the saved data')
  assert.equal(await button(page, '放弃修改').count(), 0)
  assert.deepEqual(fixture.unexpected, [])
}

export async function selectPair(page) {
  await button(page, '从负责人列表选择').click()
  const search = page.getByRole('searchbox', { name: '搜索可选负责人' })
  for (const name of ['甲测试', '乙测试']) {
    await search.fill(name)
    await page.getByRole('checkbox', { name: '选择' + name }).check()
  }
  await button(page, /导入选中的负责人\s*\(2\)/).click()
  await expectPair(page)
}

export async function expectPair(page) {
  const names = page.locator('[data-owner-name]:visible')
  await names.first().waitFor()
  assert.deepEqual(await names.allTextContents(), ['甲测试', '乙测试'])
}
