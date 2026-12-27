import assert from 'node:assert/strict'
import { button } from './review-fixture.mjs'

export async function submitNewUpload(page, calls) {
  const session = '/api/review-uploads'
  await button(page, /投递纳管材料/).click()
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const upload = dialog('投递新系统材料')
  await upload.getByRole('textbox', { name: '系统名称', exact: true }).fill('中断恢复')
  await upload.getByRole('radio', { name: /^B 域/ }).click()
  await upload.locator('input[type=file]').setInputFiles({ name: '断线.zip', mimeType: 'application/zip', buffer: Buffer.from('test') })
  await button(upload, '从负责人列表选择').click()
  const picker = dialog('从负责人列表选择')
  await picker.getByRole('checkbox', { name: /选择甲测试/ }).check()
  await button(picker, /导入选中的负责人/).click()
  const start = button(upload, '开始完整审核')
  await start.click()
  const checklist = dialog('投递前确认材料')
  await button(checklist, '再检查一下').click()
  assert.equal(calls.some(call => call.path === session), false)
  await upload.getByText('甲测试', { exact: true }).waitFor()
  await upload.getByText('断线.zip', { exact: true }).waitFor()
  await start.click()
  await button(checklist, /确认无误/).evaluate(element => { element.click(); element.click() })
  return { start, upload }
}
