import assert from 'node:assert/strict'
import { buildBook, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function accountAccess(page, prefix, output) {
  let user = 'admin'
  const group = { key: 'review_ai', label: '审核 AI', version: 0, fields: [
    { key: 'AI_BASE_URL', label: '服务地址', type: 'string', value: '********', masked: true },
    { key: 'AI_MODEL', label: '模型', type: 'string', value: 'glm-5.3-flash', source: 'file' },
    { key: 'AI_API_KEY', label: 'API Key', value: '********', masked: true, secret: true, secret_configured: true },
    { key: 'AI_THINKING_TYPE', label: '思考模式', value: 'enabled', source: 'file' },
    { key: 'AI_REASONING_EFFORT', label: '推理强度', value: 'high' },
    { key: 'AI_TIMEOUT', label: '请求超时（秒）', type: 'int', value: 600, advanced: true },
    { key: 'AI_TOTAL_TIMEOUT', label: '请求整体超时（秒）', type: 'int', value: 600, advanced: true },
    { key: 'AI_RETRIES', label: '最多请求次数', type: 'int', value: 3, advanced: true },
  ].map(f => ({ apply_action: 'live', source: 'page', ...f })) }
  const member = { username: 'member', enabled: true, version: 0, system_ids: [] }
  const accounts = [{ username: 'admin', admin: true }, member]
  const systems = [{ id: 1, name: '平台甲', owner: 'admin' }, { id: 2, name: '平台乙', owner: 'member' }]
  for (const name of ['综合服务平台','数据运营中心','统一支付','智能运维系统','统一门户','资源管理平台','云平台','集成管理平台']) {
    systems.push({ id: systems.length + 1, name, owner: 'admin' })
  }
  const book = buildBook()
  book[0].systems = systems.slice(2, 6).map(s => ({ id: s.id, display_name: s.name }))
  const { calls } = await mockWorkspace(page, { book, intercept: async (route, { path, method, data }) => {
    if (path === '/api/auth/session') await json(route, user ? { state: 'authenticated', username: user } : { state: 'anonymous' })
    else if (path === '/api/auth/login') {
      user = data.username
      await json(route, { state: 'authenticated', username: user })
    }
    else if (path === '/api/settings') await json(route, { groups: [group], read_only: user !== 'admin' })
    else if (path === '/api/accounts' && method === 'GET') await json(route, { accounts, systems })
    else if (path === '/api/accounts/member' && method === 'PUT') {
      assert.equal(route.request().headers()['x-review-account'], 'admin')
      assert.deepEqual(data, { version: 0, enabled: true, system_ids: [1] })
      Object.assign(member, data, { version: 1 })
      await json(route, { version: 1 })
    } else return false
    return true
  } })
  await button(page, '负责人列表').click()
  await button(page, /甲测试的关联系统/).click()
  await button(page, '返回名单').waitFor()
  assert.equal(await page.getByRole('dialog').getByRole('button', { name: '查看系统' }).count(), 4)
  await saveScreen(page, output, 'linked-systems')
  await button(page, '返回名单').click()
  await button(page, '系统设置').click()
  await button(page, '账号管理').click()
  await button(page, '管理权限').waitFor()
  await saveScreen(page, output, 'account-list')
  await button(page, '管理权限').click()
  await page.getByText('平台乙', { exact: true }).waitFor()
  await page.getByRole('checkbox', { name: /平台甲/ }).click()
  await saveScreen(page, output, 'account-grants')
  await page.getByLabel('搜索可授权系统').fill('统一')
  assert.equal(await page.locator('.system-access-entry').count(), 2)
  await button(page, '清空搜索').click()
  await page.setViewportSize({ width: 390, height: 820 })
  assert(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await saveScreen(page, output, 'account-mobile')
  await button(page, '保存权限').click()
  await page.getByText('已保存账号 member 的设置。').waitFor()
  await page.getByText('自建 1 个 · 额外授权 1 个').waitFor()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  user = 'member'
  const start = calls.length
  await page.reload()
  await page.locator('#setting-AI_BASE_URL').waitFor()
  for (const key of ['AI_BASE_URL', 'AI_API_KEY']) {
    assert.equal(await page.locator('#setting-' + key).inputValue(), '********')
    assert.equal(await page.locator('#setting-' + key).isEditable(), false)
  }
  assert.equal(await page.locator('#setting-AI_MODEL').isEditable(), false)
  assert.equal(await page.locator('.settings-subnav__item').count(), 7)
  await saveScreen(page, output, 'settings-member')
  await page.getByText('高级参数', { exact: true }).click()
  await page.locator('#setting-AI_TIMEOUT').waitFor()
  assert.equal(await page.locator('#setting-AI_TIMEOUT').isEditable(), false)
  assert.equal(await page.getByRole('button', { name: /账号管理|修改历史|测试 AI 连接|保存|重新读取/ }).count(), 0)
  await button(page, /资产平台联动/).click()
  await page.getByText(/仅管理员可查看和管理/).waitFor()
  assert.deepEqual(calls.slice(start).map(c => c.path).filter(path => path.startsWith('/api/settings/') || path === '/api/accounts'), [])
  await button(page, /审核 AI/).click()
  await page.locator('#setting-AI_BASE_URL').waitFor()
  await page.setViewportSize({ width: 390, height: 820 })
  await saveScreen(page, output, 'settings-mobile')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  user = ''
  await page.reload()
  await page.locator('#auth-username').fill('member')
  await page.locator('#auth-password').fill('ExampleUser123')
  await button(page, '登录').click()
  await page.getByRole('heading', { name: '审核工作台', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/')
  assert.equal(await page.locator('.settings-shell').count(), 0)
}
