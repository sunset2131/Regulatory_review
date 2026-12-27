import assert from 'node:assert/strict'
import { buildBook, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

export default async function restoreConflict(page) {
  const book = buildBook()
  const snapshot = (index, version, can_restore) => {
    const contact = book[index]
    return { version, can_restore, items: [{
      id: index + 10, name: contact.name, phone: contact.phone, email: contact.email, enabled: true,
      address_book_contact_id: contact.id, address_book_version: contact.version, selectable: true, legacy_status: null,
    }] }
  }
  const stale = '系统负责人已更新，请刷新后重新核对。'
  const unavailable = '负责人已更新或无可恢复的历史记录，请刷新后核对。'
  const reads = new Map()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { calls, unexpected } = await mockWorkspace(page, { book, async intercept(route, { path, method }) {
    const hit = path.match(/^\/api\/systems\/([12])\/contacts(\/restore-legacy)?$/)
    if (!hit) return false
    const id = Number(hit[1])
    if (method === 'GET') {
      const n = (reads.get(id) || 0) + 1
      reads.set(id, n)
      if (n === 1) await json(route, snapshot(0, 2, true))
      else if (id === 2 && n === 2) await json(route, { detail: '重载暂不可用。' }, 503)
      else {
        await gate
        await json(route, snapshot(1, 3, false))
      }
    } else if (method === 'POST' && hit[2]) {
      const detail = id === 1 ? { code: 'CONTACTS_VERSION_STALE', message: stale }
        : { code: 'CONTACT_RESTORE_UNAVAILABLE', message: unavailable }
      await json(route, { detail }, 409)
    } else return false
    return true
  } })
  const main = page.locator('#workspace')
  const tab = main.getByRole('tab', { name: '负责人', exact: true })
  const modal = page.getByRole('dialog', { name: '撤回历史核对？' })
  const open = button(main, '撤回历史核对')
  const confirm = button(modal, '确认撤回')
  const guarded = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  const writes = () => calls.filter(call => call.path.endsWith('/restore-legacy')).map(call => call.data)

  await openSystem(page, '巡检系统001')
  await tab.click()
  await open.click()
  const reload = page.waitForRequest(r => r.url().endsWith('/systems/1/contacts') && r.method() === 'GET')
  await confirm.click()
  await reload
  try {
    assert.ok(await confirm.isDisabled())
    await confirm.evaluate(node => node.click())
    assert.deepEqual(writes(), [{ version: 2 }])
  } finally {
    release()
  }
  await modal.waitFor({ state: 'detached' })
  await main.getByText(stale).waitFor()
  await main.getByRole('checkbox', { name: '乙测试接收邮件' }).waitFor()
  assert.equal(await open.count(), 0)
  assert.equal(await guarded(), false)
  await main.getByRole('checkbox', { name: '乙测试接收邮件' }).uncheck()
  assert.ok(await guarded())
  await main.getByRole('tab', { name: '审核报告' }).click()
  assert.ok(await guarded(), '在其他页签中仍保护该系统草稿')
  await tab.click()
  await button(main, '放弃修改').click()
  assert.equal(await guarded(), false)

  await openSystem(page, '巡检系统002')
  await tab.click()
  await open.click()
  await confirm.click()
  await modal.waitFor({ state: 'detached' })
  await main.getByText(/重载暂不可用/).waitFor()
  assert.equal(await open.count(), 0, '失败后旧版本不再允许撤回')
  await button(main, '重新加载').click()
  await main.getByRole('checkbox', { name: '乙测试接收邮件' }).waitFor()
  assert.deepEqual(writes(), [{ version: 2 }, { version: 2 }])
  assert.deepEqual(unexpected, [])
}
