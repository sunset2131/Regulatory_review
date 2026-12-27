import assert from 'node:assert/strict'
import { buildBook, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function contactPickerFlow(page, prefix, output) {
  const book = buildBook()
  let release
  const delayed = new Promise(resolve => { release = resolve })
  let delay = false
  const list = '/api/address-book/contacts'
  const check = list + '/validate'
  const { calls, unexpected } = await mockWorkspace(page, { book, async intercept(route, { method, path, data }) {
    if (path === '/api/systems/name-conflicts') {
      await json(route, { items: [] })
    } else if (path === list && method === 'POST') {
      book.push({ ...data, id: 106, version: 'created', impact_version: 'empty', selectable: true,
        warnings: ['该号码也用于其他负责人，请核对是否共用。'], systems: [], issues: [] })
      await json(route, book.at(-1), 201)
    } else {
      if (delay && path === check) await delayed
      return false
    }
    return true
  } })
  const sent = path => calls.filter(call => call.path === path && call.method === 'POST').map(call => call.data)
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const focused = async locator => assert.ok(await locator.evaluate(node => node === document.activeElement))
  await button(page, /系统登记簿/).click()
  await button(page, /投递纳管材料/).click()
  const upload = dialog('投递新系统材料')
  const openPicker = button(upload, '从负责人列表选择')
  const name = upload.getByRole('textbox', { name: '系统名称', exact: true })
  await name.fill('跨页核对系统')
  await upload.getByRole('radio', { name: /^B 域/ }).click()
  const zone = upload.getByRole('group', { name: '材料压缩包' })
  await zone.locator('input[type=file]').setInputFiles({ name: '保留原材料.zip', mimeType: 'application/zip', buffer: Buffer.from('test') })
  await zone.getByText('保留原材料.zip').waitFor()
  await openPicker.click()
  const picker = dialog('从负责人列表选择')
  const keyword = picker.getByRole('searchbox', { name: '搜索可选负责人' })
  const create = button(picker, '新增负责人')
  const form = dialog('新增负责人')
  await picker.getByRole('checkbox', { name: /选择甲测试/ }).check()
  await button(picker, '下一页').click()
  await picker.getByRole('checkbox', { name: /选择名单一零五/ }).check()
  await keyword.fill('没有匹配的记录')
  await picker.getByText('没有匹配的负责人').waitFor()
  await create.click()
  await focused(form.getByLabel('姓名'))
  await page.keyboard.press('Escape')
  await focused(create)
  await create.click()
  const historyIndex = await page.evaluate(() => history.state.workspaceNavigation.index)
  await page.goBack()
  await form.waitFor({ state: 'detached' })
  await page.waitForFunction(index => history.state?.workspaceNavigation?.index === index, historyIndex)
  await focused(create)
  await create.click()
  const person = form.getByLabel('姓名')
  await person.fill('陈测试')
  await page.keyboard.press('Escape')
  const discard = dialog('放弃本次修改？')
  const keep = button(discard, '继续编辑')
  await focused(keep)
  assert.equal(await page.locator('[role=dialog][inert]').count(), 3)
  await page.keyboard.press('Shift+Tab')
  await focused(button(discard, '关闭'))
  await page.keyboard.press('Shift+Tab')
  await focused(button(discard, '放弃修改'))
  await page.keyboard.press('Escape')
  await focused(person)
  assert.equal(await person.inputValue(), '陈测试')
  await form.getByLabel('邮箱').fill('NewOwner@example.org')
  assert.equal(await form.getByLabel('联系电话').evaluate(field => field.required), false)
  await saveScreen(page, output, 'nested-contact-form')
  await button(form, '确认保存').click()
  await form.waitFor({ state: 'detached' })
  await picker.getByText(/已新增并勾选/).waitFor()
  await focused(button(picker, '移除陈测试'))
  assert.equal(await keyword.inputValue(), '没有匹配的记录')
  assert.equal(sent(list).length, 1)
  assert.equal(sent(list)[0].email, 'newowner@example.org')
  assert.equal(sent(list)[0].phone, '')
  assert.equal(await picker.getByText(/核对是否共用/).count(), 0)
  const confirm = button(picker, /导入选中的负责人/)
  assert.match(await confirm.innerText(), /3/)
  book[0].enabled = false
  book[0].selectable = false
  await confirm.click()
  await picker.getByText(/存在失效选择/).waitFor()
  assert.equal(await picker.getByText('已失效').count(), 1)
  assert.ok(await confirm.isDisabled())
  assert.deepEqual(sent(check)[0].contacts.map(row => row.address_book_contact_id), [1, 105, 106])
  await page.setViewportSize({ width: 375, height: 812 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  assert.ok(await picker.locator('.modal-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.ok((await keyword.boundingBox()).width >= 90)
  await saveScreen(page, output, 'picked-owner-expired')
  await button(picker, '移除甲测试').click()
  delay = true
  try {
    await Promise.all([page.waitForRequest('**' + check), confirm.click()])
    const pending = button(picker, /正在核对/)
    assert.ok(await pending.isDisabled())
    await page.keyboard.press('Escape')
    await pending.evaluate(el => el.click())
    assert.equal(sent(check).length, 2)
  } finally {
    delay = false
    release()
  }
  await picker.waitFor({ state: 'detached' })
  await focused(openPicker)
  assert.deepEqual(await upload.locator('[data-owner-name]').allTextContents(), ['名单一零五', '陈测试'])
  assert.equal(await name.inputValue(), '跨页核对系统')
  assert.equal(await zone.getByText('保留原材料.zip').count(), 1)
  await openPicker.click()
  await page.goBack()
  await picker.waitFor({ state: 'detached' })
  await focused(openPicker)
  assert.equal(await upload.locator('[data-owner-name]').count(), 2)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  book.at(-1).version = 'newer'
  await button(upload, '开始完整审核').click()
  await upload.getByText(/存在失效选择/).waitFor()
  assert.equal(await upload.getByText('已失效').count(), 1)
  assert.equal(sent('/api/review-uploads').length, 0)
  assert.deepEqual(sent(check).at(-1).contacts, [
    { address_book_contact_id: 105, address_book_version: 'person-105', enabled: true },
    { address_book_contact_id: 106, address_book_version: 'created', enabled: true },
  ])
  assert.deepEqual(unexpected, [])
}
