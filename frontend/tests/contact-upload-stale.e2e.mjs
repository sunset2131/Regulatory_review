import assert from 'node:assert/strict'
import { buildBook, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function contactUploadStale(page, prefix, output) {
  const book = buildBook().slice(0, 4)
  const session = '/api/review-uploads'
  const inbox = []
  const message = '部分负责人已变化或不可用，请重新核对并选择。'
  const pending = { id: 'old-office', status: 'awaiting_confirmation', legacy_office_files: ['附件/材料.doc'], can_continue: true }
  const stale = (route, id) => {
    const contact = book.find(row => row.id === id)
    contact.version += '-next'
    contact.enabled = contact.selectable = false
    // 三种上传请求都走 ReviewUploadError.detail，失效 ID 在 context 内。
    return json(route, { detail: { code: 'CONTACT_SELECTION_STALE', message, context: { invalid_ids: [id] } } }, 409)
  }
  const { calls, unexpected } = await mockWorkspace(page, { book, async intercept(route, { path, method, data }) {
    if (path === '/api/systems/name-conflicts') await json(route, { items: [] })
    else if (path === session && method === 'POST') {
      inbox.push(data.contacts)
      if (inbox.length === 1) await stale(route, 1)
      else await json(route, { upload: { id: inbox.length === 2 ? 'failed' : pending.id, status: 'created' } }, 201)
    } else if (path === session + '/failed/content' && method === 'PUT') await stale(route, 3)
    else if (path === session + '/failed' && method === 'GET') {
      await json(route, { upload: { id: 'failed', status: 'failed', error_code: 'CONTACT_SELECTION_STALE', error_message: message } })
    } else if (path === session + '/old-office/content' && method === 'PUT') await json(route, { upload: pending })
    else if (path === session + '/old-office/confirm' && method === 'POST') await stale(route, 4)
    else if (path === session + '/old-office' && method === 'GET') await json(route, { upload: pending })
    else if (path === session + '/old-office' && method === 'DELETE') {
      await json(route, { upload: { id: pending.id, status: 'cancelled' } })
    } else return false
    return true
  } })
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  await button(page, /投递纳管材料/).click()
  const upload = dialog('投递新系统材料')
  const picker = dialog('从负责人列表选择')
  const start = button(upload, '开始完整审核')
  const zip = '原始材料.zip'
  await upload.getByRole('textbox', { name: '系统名称', exact: true }).fill('接入测试系统')
  await upload.getByRole('radio', { name: /^B 域/ }).click()
  await upload.locator('input[type=file]').setInputFiles({ name: zip, mimeType: 'application/zip', buffer: Buffer.from('test') })
  const importOwners = async (...ids) => {
    await button(upload, '从负责人列表选择').click()
    for (const id of ids) await picker.getByRole('checkbox', { name: new RegExp('选择' + book[id - 1].name) }).check()
    await button(picker, /导入选中的负责人/).click()
    await picker.waitFor({ state: 'detached' })
  }
  const muted = upload.getByRole('checkbox', { name: '乙测试接收邮件' })
  async function checkExpired(id) {
    const name = book[id - 1].name
    await upload.getByText('已失效', { exact: true }).waitFor()
    await upload.getByRole('checkbox', { name: name + '接收邮件', disabled: true }).waitFor()
    await upload.getByText(zip, { exact: true }).waitFor()
    assert.equal(await upload.getByText('已失效', { exact: true }).count(), 1)
    assert.ok(await start.isDisabled())
    assert.ok(!await muted.isChecked())
    await button(upload, '移除' + name).click()
    assert.deepEqual(await upload.locator('[data-owner-name]').allTextContents(), ['乙测试'])
    assert.equal(await upload.getByText('已失效', { exact: true }).count(), 0)
  }

  await importOwners(1, 2)
  await muted.uncheck()
  await start.click()
  await button(page, /确认无误/).click()
  await checkExpired(1)
  await importOwners(3)
  await start.click()
  await button(page, /确认无误/).click()
  await checkExpired(3)
  await importOwners(4)
  await start.click()
  await button(page, /确认无误/).click()
  await button(upload, '继续预审').click()
  await upload.getByText('需要重新选择负责人', { exact: true }).waitFor()
  const guidance = upload.getByRole('alert').getByText(/取消本次待确认上传/)
  await guidance.waitFor()
  await page.waitForFunction(() => {
    const alert = document.querySelector('[aria-labelledby="upload-confirmation-heading"] [role="alert"]')
    if (!alert) return false
    const body = alert.closest('.modal-body').getBoundingClientRect()
    const rect = alert.getBoundingClientRect()
    return rect.top >= body.top - 1 && rect.bottom <= body.bottom + 1
  })
  assert.equal(await button(upload, '继续预审').count(), 0)
  await saveScreen(page, output, 'contact-office-stale')
  await button(upload, '修改后重新上传').click()
  await checkExpired(4)
  await upload.getByText(/已取消待确认上传/).waitFor()
  assert.equal(calls.filter(call => call.path.endsWith('/confirm')).length, 1)
  assert.equal(calls.filter(call => call.method === 'DELETE').length, 1)
  assert.deepEqual(inbox.map(refs => refs.map(row => row.address_book_contact_id)), [[1, 2], [2, 3], [2, 4]])
  for (const refs of inbox) {
    assert.deepEqual(refs.find(row => row.address_book_contact_id === 2),
      { address_book_contact_id: 2, address_book_version: 'person-2', enabled: false })
  }
  assert.deepEqual(unexpected, [])
}
