import assert from 'node:assert/strict'
import { buildBook, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'
import { checkListFrame } from './list-frame.mjs'

const reference = (contact, enabled = true) => ({
  address_book_contact_id: contact.id, address_book_version: contact.version, enabled,
})
const relation = (contact, enabled = true) => ({
  ...reference(contact, enabled), id: 90 + contact.id, name: contact.name,
  email: contact.email, phone: contact.phone, selectable: true, legacy_status: null,
})

export default async function contactRelations(page, prefix, output) {
  const book = buildBook().slice(0, 3)
  book[0].systems = [{ id: 2, display_name: '巡检系统002' }]
  book[0].warnings = ['有其他负责人共用此号码，请核对。']
  const legacy = ['candidate', 'missing', 'conflict', 'incomplete'].map((legacy_status, index) => ({
    id: 40 + index, name: ['甲测试', '未入册人员', '冲突人员', '资料不全人员'][index],
    email: book[index % 3].email, phone: index === 3 ? '' : book[index % 3].phone,
    selectable: false, enabled: false, legacy_status, candidate: index === 0 ? book[0] : null,
    address_book_contact_id: null, address_book_version: null,
  }))
  let first = { items: legacy, version: 1, can_restore: false }
  let second = { items: [relation(book[0])], version: 0, can_restore: false }
  const conflict = (route, code, message) => json(route, { detail: { code, message } }, 409)
  const lists = '/api/address-book/contacts'
  const one = '/api/systems/1/contacts'
  const two = '/api/systems/2/contacts'
  const { unexpected, calls } = await mockWorkspace(page, { book, async intercept(route, { path, method, data }) {
    if (path === lists + '/legacy-preview') {
      const items = legacy.map(item => ({ ...item, system_id: 1, display_name: '巡检系统001' }))
      await json(route, { items, total: items.length })
    } else if (path === lists + '/1' && method === 'PUT') {
      if (data.name) {
        book[0] = { ...book[0], phone: '138 0000 0001', version: 'changed' }
        legacy[0].candidate = book[0]
        second = { items: [relation(book[0])], version: 0, can_restore: false }
        await conflict(route, 'CONTACT_VERSION_STALE', '该记录已被他人修改。')
      } else {
        book[0].impact_version = 'different'
        await conflict(route, 'CONTACT_IMPACT_STALE', '关联系统已变化，请核对。')
      }
    } else if (path === lists + '/1' && method === 'GET') {
      await json(route, book[0])
    } else if (path === lists + '/3' && method === 'PUT') {
      const disabled = { ...book[2], enabled: false, selectable: false, version: 'disabled' }
      book[2] = disabled
      await json(route, disabled)
    } else if (path === one) {
      if (method === 'PUT') first = { items: [relation(book[0], false)], version: 2, can_restore: true }
      await json(route, first)
    } else if (path === one + '/restore-legacy') {
      first = { items: legacy, version: 3, can_restore: false }
      await json(route, first)
    } else if (path === two) {
      if (method === 'PUT' && second.version > 0) {
        await json(route, { detail: { code: 'CONTACT_SELECTION_STALE', invalid_ids: [2], message: '负责人名单记录已失效。' } }, 409)
      } else if (method === 'PUT') {
        second = { items: [relation(book[1])], version: 1, can_restore: false }
        await conflict(route, 'CONTACTS_VERSION_STALE', '负责人组已由其他管理员修改。')
      } else await json(route, second)
    } else return false
    return true
  } })
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const writes = path => calls.filter(call => call.method !== 'GET' && call.path === path).map(call => call.data)
  const row = name => page.getByRole('table', { name: '负责人' }).locator('tbody tr').filter({ hasText: name })
  const main = page.locator('#workspace')
  await button(page, /负责人列表/).click()
  const owner = row('甲测试')
  await owner.waitFor()
  assert.equal(await owner.getByText(/共用此号码/).count(), 0)
  await button(owner, '删除').click()
  const deletion = dialog('确认删除负责人')
  await deletion.getByText(/先在以下系统中解除关联/).waitFor()
  assert.equal(await button(deletion, '确认删除').count(), 0)
  await button(deletion, '取消').click()
  await button(owner, '已启用').click()
  const disable = dialog('停用负责人')
  await disable.getByText('巡检系统002').waitFor()
  await button(disable, '确认停用').click()
  await disable.getByText(/关联系统已变化/).waitFor()
  assert.deepEqual(writes(lists + '/1'), [{ enabled: false, version: 'person-1', impact_version: 'impact-1' }])
  await button(disable, '刷新名单').click()
  await button(owner, '编辑').click()
  const form = dialog('编辑负责人')
  await form.getByText(/修改将同步至 1 个关联系统/).waitFor()
  await form.getByLabel('姓名').fill('修改中')
  await button(form, '确认保存').click()
  await form.getByText('该记录已被他人修改。').waitFor()
  assert.equal(await form.getByLabel('姓名').inputValue(), '修改中')
  assert.equal(await button(form, '确认保存').isDisabled(), true)
  await button(form, '重新载入当前资料').click()
  await page.waitForFunction(() => document.querySelector('#address-book-phone')?.value === '138 0000 0001')
  await button(form, '取消').click()
  await owner.getByText('138 0000 0001').waitFor()
  assert.equal(writes(lists + '/1').length, 2)
  await button(row('名单三'), '已启用').click()
  await button(disable, '确认停用').click()
  await button(row('名单三'), '已停用').waitFor()
  assert.deepEqual(writes(lists + '/3'), [{ version: 'person-3', impact_version: 'impact-3', enabled: false }])
  await button(page, '历史待核对').click()
  const preview = dialog('历史待核对')
  for (const status of ['可核对候选', '未入册', '资料冲突', '资料待补全']) {
    await preview.getByText(status, { exact: true }).filter({ visible: true }).first().waitFor()
  }
  await checkListFrame(preview.getByRole('table', { name: '历史负责人' }))
  await saveScreen(page, output, 'legacy-preview')
  assert.deepEqual(writes(one), [])
  await button(preview, '核对巡检系统001的负责人').click()
  await main.getByRole('tab', { name: '负责人', selected: true }).waitFor()
  await main.getByText('历史待核对 · 4 条').waitFor()
  assert.equal(await main.locator('[data-owner-name]').count(), 0)
  assert.equal(await button(main, '核对负责人').isDisabled(), true)
  await button(main, '加入候选').click()
  await main.getByText(/所有邮件通知均已关闭/).waitFor()
  await button(main, '核对负责人').click()
  const confirmation = dialog('确认整组负责人')
  await confirmation.getByText(/未入册人员/).waitFor()
  await confirmation.getByText(/冲突人员/).waitFor()
  await button(confirmation, '取消').click()
  assert.deepEqual(writes(one), [])
  await button(main, '核对负责人').click()
  await saveScreen(page, output, 'legacy-confirmation')
  await button(confirmation, '确认替换').click()
  await button(main, '撤回历史核对').waitFor()
  assert.deepEqual(writes(one), [{ contacts: [reference(book[0], false)], version: 1, confirm_legacy: true }])
  await button(main, '撤回历史核对').click()
  await button(dialog('撤回历史核对？'), '确认撤回').click()
  await main.getByText('历史待核对 · 4 条').waitFor()
  assert.deepEqual(writes(one + '/restore-legacy'), [{ version: 2 }])
  assert.equal(await main.locator('[data-owner-name]').count(), 0)
  await openSystem(page, '巡检系统002')
  const tab = main.getByRole('tab', { name: '负责人', exact: true })
  await tab.click()
  const firstToggle = main.getByRole('checkbox', { name: '甲测试接收邮件' })
  await firstToggle.uncheck()
  await button(main, '保存负责人').click()
  await main.getByText(/负责人组已由其他管理员修改/).waitFor()
  await main.getByRole('tab', { name: '审核报告' }).click()
  await tab.click()
  await main.getByText('服务器当前记录').waitFor()
  assert.ok(!await firstToggle.isChecked())
  assert.ok(await button(main, '保存负责人').isDisabled())
  await button(main, '重新加载当前记录').click()
  await page.getByRole('button', { name: '放弃修改', disabled: false }).waitFor()
  await saveScreen(page, output, 'contact-conflict')
  assert.equal(writes(two).length, 1, 'refresh must never silently advance the draft version')
  await button(main, '放弃修改').click()
  await main.getByRole('checkbox', { name: '乙测试接收邮件', checked: true, disabled: false }).waitFor()
  assert.equal(await firstToggle.count(), 0)
  await main.getByRole('checkbox', { name: '乙测试接收邮件' }).uncheck()
  await button(main, '保存负责人').click()
  await main.getByText('负责人名单记录已失效。').waitFor()
  await main.getByText('已失效', { exact: true }).waitFor()
  assert.ok(await button(main, '保存负责人').isDisabled())
  assert.deepEqual(writes(two)[1], { version: 1, contacts: [reference(book[1], false)] })
  await button(main, '移除乙测试').click()
  assert.ok(await button(main, '保存负责人').isDisabled())
  await focusedPicker(main)
  assert.deepEqual(unexpected, [])
}

async function focusedPicker(main) {
  assert.ok(await button(main, '从负责人列表选择').evaluate(el => el === document.activeElement))
}
