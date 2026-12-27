import assert from 'node:assert/strict'
import { button, json, mockWorkspace } from './review-fixture.mjs'

export default async function settingsProbeVersion(page, prefix = '') {
  let version = 0
  const snapshot = () => ({
    groups: [{
      key: 'review_ai', label: '审核 AI', version,
      effective_version: 'effective-' + version, file_version: 'file-' + version,
      fields: [
        { key: 'AI_BASE_URL', label: '服务地址', value: 'https://test-' + version + '.example.org/v1' },
        { key: 'AI_MODEL', label: '模型', value: 'fixture-model' },
        { key: 'AI_API_KEY', label: 'API Key', secret: true, secret_configured: true },
      ].map(field => ({ type: 'string', status: 'available', source: 'web', apply_action: 'live', ...field })),
    }],
  })
  const { calls, unexpected } = await mockWorkspace(page, {
    prefix,
    async intercept(route, { path, method }) {
      if (path === '/api/settings') await json(route, snapshot())
      else if (path === '/api/settings/history') await json(route, { total: 0, items: [] })
      else if (path === '/api/settings/groups/review_ai/test' && method === 'POST') {
        if (!version) {
          version++
          await json(route, { detail: { code: 'settings_conflict', message: '该组设置已更新，请重新加载后再测试。' } }, 409)
        } else await json(route, { status: 'ok', message: '仅测试替身' })
      } else return false
      return true
    },
  })
  const writes = () => calls.filter(call => call.method !== 'GET')
  const secret = page.locator('#setting-AI_API_KEY')
  const test = button(page, '测试 AI 连接')
  const attempts = version => ({
    mode: 'draft', changes: { AI_API_KEY: { action: 'set', value: 'fixture-only' } },
    group_version: version, effective_version: 'effective-' + version, file_version: 'file-' + version,
  })
  await button(page, '系统设置').click()
  await secret.fill('fixture-only')
  await page.locator('#settings-test-mode').click()
  await page.getByRole('option', { name: '当前运行时草稿' }).click()
  await test.click()
  const alert = page.getByRole('alert').filter({ hasText: '该组设置已更新' })
  await alert.waitFor()
  assert.equal(await alert.evaluate(el => el.closest('[tabindex="-1"]') === document.activeElement), true)
  assert.equal(await secret.inputValue(), 'fixture-only')
  assert.equal(await secret.getAttribute('type'), 'password')
  assert.equal(await test.isDisabled(), true)
  assert.equal(await button(page, '保存').isDisabled(), true)
  assert.equal(await page.locator('[data-settings-test-summary] time').count(), 0)
  assert.deepEqual(writes().map(call => call.data), [attempts(0)])
  await button(alert, '重新读取并保留草稿').click()
  await alert.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#setting-AI_BASE_URL').inputValue(), 'https://test-1.example.org/v1')
  assert.equal(await secret.inputValue(), 'fixture-only')
  assert.equal(writes().length, 1, '冲突恢复不能重放测试和保存')
  await test.click()
  await page.getByText('仅测试替身').waitFor()
  assert.deepEqual(writes().map(call => call.data), [attempts(0), attempts(1)])
  assert.deepEqual(unexpected, [])
}
