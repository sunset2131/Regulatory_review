import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { effectScope, ref } from 'vue'
import axios from 'axios'

let intercept
axios.defaults.adapter = async config => {
  const data = await intercept(config.url, config.data && JSON.parse(config.data))
  return { data, config, status: 200, statusText: 'OK', headers: {} }
}
const {
  useSettings, settingsFieldValue, settingsPending, settingsFieldSelectConfig, DOCUMENT_SERVICE_PROBE,
} = await import('../src/composables/useSettings.js')

const live = (key, value, extra) => ({ key, value, source: 'web', apply_action: 'live', type: 'string', ...extra })
const group = (key, fields) => ({ key, fields, version: 2, effective_version: 'online-2', file_version: 'env-3' })
const fixture = () => ({
  groups: [
    group('review_ai', [
      live('AI_MODEL', 'active'), live('AI_API_KEY', undefined, { secret: true, secret_configured: true }),
      live('AI_THINKING_TYPE', 'enabled'), live('AI_REASONING_EFFORT', 'low'),
    ]),
    group('mail', [
      live('SMTP_HOST', 'smtp.example.org'),
      live('SMTP_SSL', true, { type: 'boolean', source: 'process' }),
    ]),
    group('document_tools', [
      live('DOCUMENT_SERVICE_URL', 'https://example.org'), live('DOCUMENT_SERVICE_TOKEN', undefined, { secret: true }),
    ]),
  ],
})

async function setup(t, key, api) {
  const scope = effectScope()
  t.after(() => scope.stop())
  intercept = (url, payload) => url === '/settings' ? fixture() : api(url, payload)
  const selected = ref(key)
  const settings = scope.run(() => useSettings(selected))
  await settings.load()
  return { ...settings, selected }
}

test('测试响应只属于提交时的组和草稿，迟到响应不能复活旧结果', async t => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const state = await setup(t, 'review_ai', () => pending)
  state.setDraft('AI_MODEL', { action: 'set', value: 'first' })
  const testing = state.test('draft', '')
  await settle()
  state.setDraft('AI_MODEL', { action: 'set', value: 'newer' })
  release({ status: 'ok' })
  await testing
  assert.equal(state.testOutcome.value, null)
  let finish
  intercept = () => new Promise(resolve => { finish = resolve })
  const saved = state.test('saved', '')
  await settle()
  state.selected.value = 'mail'
  finish({ status: 'ok' })
  await saved
  assert.equal(state.testOutcome.value, null)
  assert.equal(state.busy.value, '')
})

test('协议参数支持既有预设与自定义值，空密钥不提交，保存不覆盖随后编辑', async t => {
  const writes = []
  let release
  const state = await setup(t, 'review_ai', (path, body) => {
    writes.push(body)
    if (path.endsWith('/test')) return { status: 'ok' }
    return new Promise(resolve => { release = resolve })
  })
  for (const key of ['AI_THINKING_TYPE', 'AI_REASONING_EFFORT']) {
    const config = settingsFieldSelectConfig({ key })
    assert.ok(config.allowCustom && config.options.length > 1)
    state.setDraft(key, { action: 'set', value: 'provider-custom' })
  }
  state.setDraft('AI_API_KEY', { action: 'set', value: '   ' })
  await state.test('draft', '')
  assert.deepEqual(Object.keys(writes[0].changes), ['AI_THINKING_TYPE', 'AI_REASONING_EFFORT'])
  assert.equal(state.testOutcome.value.group, 'review_ai')
  assert.equal(state.testOutcome.value.mode, 'draft')
  const save = state.save('live')
  await settle()
  state.setDraft('AI_THINKING_TYPE', { action: 'set', value: 'auto' })
  release(fixture())
  await save
  assert.equal(state.drafts.value.AI_THINKING_TYPE.value, 'auto')
  assert.equal(state.drafts.value.AI_REASONING_EFFORT, undefined)
  assert.equal(state.testOutcome.value, null)
  assert.deepEqual(writes[0].changes, writes[1].changes)
})

test('文件备用值保留 false、0 和未设置三种语义，当前进程值仍可独立读取', async t => {
  const writes = []
  const state = await setup(t, 'mail', (path, payload) => {
    writes.push(payload)
    return fixture()
  })
  const checkbox = state.group.value.fields[1]
  assert.equal(settingsFieldValue(checkbox), null)
  state.setDraft('SMTP_SSL', { action: 'set', value: false })
  await state.save('standby')
  assert.deepEqual(writes[0].changes, { SMTP_SSL: { action: 'set', value: false } })
  assert.equal(settingsFieldValue({ ...checkbox, file_value: false }), false)
  const port = live('BACKEND_PORT', 8000, { apply_action: 'restart', source: 'process', type: 'integer', file_value: 0 })
  assert.equal(settingsFieldValue(port), '8000')
  assert.equal(settingsFieldValue(port, { editing: true }), '0')
  assert.equal(settingsPending({ ...port, pending: false, next_value: 1234 }), false)
})

test('文档服务草稿测试 409 后先重读，不能自动重试或丢失令牌', async t => {
  let requests = 0
  const state = await setup(t, 'document_tools', () => {
    requests++
    throw Object.assign(new Error(), { response: { status: 409, data: { detail: { message: '版本已变更' } } } })
  })
  state.setDraft('DOCUMENT_SERVICE_TOKEN', { action: 'set', value: 'mock-only' })
  await state.test('draft', '', { probe: DOCUMENT_SERVICE_PROBE })
  assert.equal(state.saveError.value.conflict, true)
  await state.save('live')
  await state.test('saved', '', { probe: DOCUMENT_SERVICE_PROBE })
  await state.load()
  assert.equal(requests, 1)
  assert.equal(state.drafts.value.DOCUMENT_SERVICE_TOKEN.value, 'mock-only')
  assert.equal(state.testOutcome.value, null)
})

test('测试邮件缺少版本时阻止请求，重读后保留草稿并使用当前三版本', async t => {
  const attempts = []
  const state = await setup(t, 'mail', (path, body) => {
    attempts.push(body)
    return { status: 'ok' }
  })
  const host = { action: 'set', value: 'changed.example.org' }
  state.setDraft('SMTP_HOST', host)
  delete state.group.value.file_version
  await state.test('draft', 'test@example.org')
  assert.equal(state.saveError.value.conflict, true)
  assert.equal(attempts.length, 0)
  await state.load()
  assert.deepEqual(state.drafts.value.SMTP_HOST, host)
  assert.equal(attempts.length, 0)
  await state.test('draft', 'test@example.org')
  assert.deepEqual(attempts, [{
    mode: 'draft', changes: { SMTP_HOST: host }, recipient: 'test@example.org',
    group_version: 2, effective_version: 'online-2', file_version: 'env-3',
  }])
})
