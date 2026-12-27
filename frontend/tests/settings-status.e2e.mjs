import assert from 'node:assert/strict'
import { button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

function field(key, label, value, extra) {
  return { key, label, value, type: 'string', status: 'available', source: 'web', apply_action: 'live', ...extra }
}

export default async function settingsStatus(page, prefix, output) {
  let version = 3
  let model = 'model-in-use'
  let offline = false
  const settings = () => ({
    deployment_mode: 'native',
    groups: [
      {
        key: 'review_ai', version, effective_version: 'live-' + version, file_version: 'env-' + version,
        fields: [
          field('AI_BASE_URL', '服务地址', 'https://example.org/v1', { source: 'file' }),
          field('AI_MODEL', '模型', model),
          field('AI_API_KEY', 'API Key', undefined, { secret: true, secret_configured: true }),
          field('AI_THINKING_TYPE', '思考模式', 'auto'),
          field('AI_REASONING_EFFORT', '推理强度', 'medium'),
          field('AI_TIMEOUT', '请求超时', 600, { type: 'integer', source: 'process', minimum: 1 }),
        ],
      },
      {
        key: 'deployment', version: 1, effective_version: 'live-deploy', file_version: 'env-deploy',
        fields: [
          field('DATABASE_POOL_SIZE', '数据库连接池', 8, {
            type: 'integer', source: 'file', apply_action: 'restart', pending: true, next_value: 12,
          }),
        ],
      },
      {
        key: 'mail', version: 1, effective_version: 'live-mail', file_version: 'env-mail',
        fields: [field('SMTP_SSL', '启用 SSL', true, { type: 'boolean', source: 'process' })],
      },
    ],
  })
  const { calls, unexpected } = await mockWorkspace(page, { async intercept(route, { path, method, data }) {
    if (path === '/api/auth/session' && offline) await json(route, { detail: '连接异常' }, 503)
    else if (path === '/api/settings') await json(route, settings())
    else if (path === '/api/settings/history') await json(route, { total: 0, items: [] })
    else if (path === '/api/settings/groups/review_ai/test') {
      await json(route, { status: 'ok', message: '模拟模型已响应' })
    } else if (path === '/api/settings/groups/review_ai' && method === 'PATCH') {
      if (version === 3) {
        version = 4
        model = 'another-admin-model'
        await json(route, { detail: { message: '设置版本已更新', code: 'settings_conflict' } }, 409)
      } else {
        model = data.changes.AI_MODEL.value
        version++
        await json(route, settings())
      }
    } else return false
    return true
  } })
  const workspace = page.locator('#workspace')
  const summary = workspace.locator('[data-settings-test-summary]')
  const modelInput = page.locator('#setting-AI_MODEL')
  const test = button(page, '测试 AI 连接')
  const save = button(page, '保存')
  const writes = () => calls.filter(call => call.method !== 'GET')
  const testRequests = () => writes().filter(call => call.path.endsWith('/test'))
  const probeVersions = { group_version: 3, effective_version: 'live-3', file_version: 'env-3' }
  await button(page, '系统设置').click()
  await modelInput.waitFor()
  assert.match(await workspace.locator('[data-settings-sources]').innerText(), /页面设置 4 项/)
  assert.match(await workspace.locator('[data-settings-sources]').innerText(), /部署环境 1 项/)
  assert.equal(await page.locator('#setting-AI_TIMEOUT').inputValue(), '', '备用值不能默认填入进程值')
  assert.match(await page.locator('#setting-AI_TIMEOUT-field').innerText(), /600/)
  assert.equal(await page.locator('#setting-AI_API_KEY').inputValue(), '')
  await button(page, '前往测试').click()
  assert.ok(await test.evaluate(el => el === document.activeElement))
  const before = await page.evaluate(() => Date.now())
  await test.press('Enter')
  await summary.getByText('审核 AI 连接 · 已存值').waitFor()
  const receipt = Date.parse(await summary.locator('time').getAttribute('datetime'))
  assert.ok(receipt >= before && receipt <= await page.evaluate(() => Date.now()))
  assert.deepEqual(testRequests()[0].data, { ...probeVersions, mode: 'saved', changes: {} })
  await modelInput.fill('model-draft')
  assert.equal(await summary.locator('time').count(), 0, '修改运行值后，不能沿用旧测试')
  await page.locator('#settings-test-mode').click()
  await page.getByRole('option', { name: '当前运行时草稿' }).click()
  await test.click()
  await summary.getByText('审核 AI 连接 · 草稿').waitFor()
  assert.deepEqual(testRequests()[1].data, { ...probeVersions, mode: 'draft', changes: { AI_MODEL: { action: 'set', value: 'model-draft' } } })
  assert.equal(await summary.locator('time').count(), 1)
  await workspace.evaluate(el => { el.scrollTop = 0 })
  await saveScreen(page, output, 'settings-test-scope')

  // 短暂断网后，同账号可继续编辑。重新验证不能发送测试或保存请求。
  await button(page, '修改历史').click()
  await page.getByText('当前筛选条件下暂无修改记录。').waitFor()
  offline = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const retry = button(page, '重新检查连接')
  await retry.waitFor()
  assert.equal(await modelInput.isVisible(), false)
  await page.keyboard.press('Escape')
  assert.ok(await retry.isVisible())
  offline = false
  await retry.click()
  await button(page, '关闭修改历史').click()
  await modelInput.waitFor()
  assert.equal(await modelInput.inputValue(), 'model-draft')
  assert.equal(writes().length, 2)
  await save.click()
  await page.getByText('设置版本已更新').waitFor()
  assert.ok(await test.isDisabled())
  assert.ok(await save.isDisabled())
  assert.equal(await summary.locator('time').count(), 0)
  await button(page, '重新读取并保留草稿').click()
  await page.getByText('当前生效值 another-admin-model').waitFor()
  assert.equal(await modelInput.inputValue(), 'model-draft')
  await page.setViewportSize({ width: 375, height: 812 })
  assert.ok(await workspace.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'settings-conflict-mobile')
  await save.click()
  await page.getByText('运行时设置已保存并生效。').waitFor()
  assert.deepEqual(writes().at(-1).data, {
    group_version: 4, effective_version: 'live-4', file_version: 'env-4',
    changes: { AI_MODEL: { action: 'set', value: 'model-draft' } },
  })
  await button(page, /部署参数/).click()
  await page.getByText('1 项待生效 · 需重启').waitFor()
  const pool = page.locator('#setting-DATABASE_POOL_SIZE-field')
  assert.equal(await pool.locator('input').inputValue(), '12')
  assert.deepEqual(await pool.locator('dd').allTextContents(), ['8', '12'])
  assert.equal(await summary.count(), 0)
  assert.ok(await workspace.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await button(page, /邮件通道/).click()
  const fallback = page.locator('#setting-SMTP_SSL')
  await fallback.waitFor()
  assert.equal(await fallback.getAttribute('aria-checked'), 'mixed', '没有备用值时不能误标为已停用')
  await fallback.press('Space')
  assert.equal(await fallback.getAttribute('aria-checked'), 'true')
  await fallback.press('Space')
  assert.equal(await fallback.getAttribute('aria-checked'), 'false')
  assert.ok(await button(page, '保存备用值').isEnabled())
  await button(page, '取消修改').click()
  assert.equal(await fallback.getAttribute('aria-checked'), 'mixed')
  assert.equal(writes().length, 4)
  assert.deepEqual(unexpected, [])
}
