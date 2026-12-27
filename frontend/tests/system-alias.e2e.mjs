import assert from 'node:assert/strict'
import { button, buildSystems, json, mockWorkspace, openSystem } from './review-fixture.mjs'
import { compose, finish } from './composition.mjs'

export default async function alias(page) {
  const requests = []
  let release, sent
  const latch = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { sent = resolve })
  const systems = buildSystems()
  const { unexpected } = await mockWorkspace(page, { systems, async intercept(route, call) {
    if (call.method !== 'PUT' || !call.path.endsWith('/alias')) return false
    requests.push(call)
    sent()
    await latch
    await json(route, { id: 1, system_alias: call.data.alias, display_name: call.data.alias || systems[0].system_name })
    return true
  } })
  await openSystem(page, systems[0].display_name)
  await button(page, '编辑展示别名').click()
  const name = page.getByLabel('系统显示别名')
  await compose(name, '中文别名')
  await name.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
  await finish(name)
  await name.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })
  assert.ok(await name.isEnabled())
  assert.equal(requests.length, 0)
  const save = button(page, '保存别名')
  await save.evaluate(el => { el.click(); el.click() })
  await started
  assert.ok(await save.isDisabled())
  assert.ok(await button(page, '取消').isDisabled())
  release()
  await page.getByRole('heading', { name: '中文别名', exact: true }).waitFor()
  assert.deepEqual(requests.map(r => [r.path, r.data]), [['/api/systems/1/alias', { alias: '中文别名' }]])
  await button(page, '编辑展示别名').click()
  await name.fill('')
  await name.press('Enter')
  await page.getByRole('heading', { name: systems[0].display_name, exact: true }).waitFor()
  assert.deepEqual(requests.map(r => r.data), [{ alias: '中文别名' }, { alias: null }])
  assert.deepEqual(unexpected, [])
}
