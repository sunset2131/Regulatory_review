import { compose, finish } from './composition.mjs'
import assert from 'node:assert/strict'
import { button, checkIdleFields, json, origin, saveScreen } from './review-fixture.mjs'

const field = (key, label, value, extra = {}) => ({
  key, label, value, type: 'string', source: 'file', apply_action: 'live', ...extra,
})

function mailSettings() {
  return {
    key: 'mail', label: '邮件通道', version: 1, effective_version: 'e1', file_version: 'f1',
    fields: [
      field('SMTP_HOST', 'SMTP 服务器', 'smtp.example.org'),
      field('SMTP_PORT', 'SMTP 端口', 465, { type: 'integer' }),
      field('SMTP_USERNAME', '邮箱账号', 'review@example.org'),
      field('SMTP_PASSWORD', '邮箱密码', null, { secret: true, secret_configured: true }),
      field('SMTP_SENDER', '发件人名称', '审核平台'),
      field('SMTP_RETRIES', '重试次数', 1, { type: 'integer', minimum: 0 }),
      field('SMTP_SSL', '启用加密连接', true, { type: 'boolean' }),
      field('SMTP_RECIPIENTS', '允许的测试收件地址', ['test@example.org'], { type: 'list' }),
    ],
  }
}

async function installRoutes(page) {
  const calls = { login: [], password: [], save: [], mail: [], handoff: [], unexpected: [] }
  const mail = mailSettings()
  const handoff = {
    enabled: false, token_configured: false, allow_http: false, allow_source: false,
    cidrs: ['192.0.2.1'], all_systems: true, system_ids: [], domains: ['B'], kinds: ['assets'],
    version: 'fixture-1', systems: [{ id: 1, name: '测试系统' }],
  }
  const session = { state: 'anonymous', username: 'admin' }
  let checking = true
  await page.route(origin + '/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(4)
    const method = request.method()
    if (path === '/auth/session') {
      if (checking) {
        checking = false
        return json(route, {}, 503)
      }
      return json(route, session)
    }
    if (path === '/auth/login' && method === 'POST') {
      calls.login.push(request.postDataJSON())
      if (calls.login.length === 1) return json(route, {}, 401)
      Object.assign(session, { state: 'password_change_required', username: 'admin' })
      return json(route, session)
    }
    if (path === '/auth/password' && method === 'POST') {
      calls.password.push(request.postDataJSON())
      session.state = 'authenticated'
      return json(route, session)
    }
    if (path === '/settings') return json(route, { groups: [mail] })
    if (path === '/settings/history' || path === '/systems' || path === '/review-tasks') {
      return json(route, { items: [], total: 0 })
    }
    if (path === '/settings/groups/mail' && method === 'PATCH') {
      const { changes } = request.postDataJSON()
      calls.save.push(changes)
      for (const item of mail.fields) {
        if (changes[item.key] && !item.secret) item.value = changes[item.key].value
      }
      return json(route, { groups: [mail] })
    }
    if (path === '/settings/groups/mail/test' && method === 'POST') {
      calls.mail.push(request.postDataJSON())
      return json(route, { status: 'ok', message: '模拟投递成功' })
    }
    if (path === '/settings/asset-handoff/generate' && method === 'POST') {
      return json(route, { token: 'fixture-only-'.repeat(3) })
    }
    if (path === '/settings/asset-handoff') {
      if (method === 'PUT') {
        const values = request.postDataJSON()
        calls.handoff.push(values)
        const { token, ...settings } = values
        Object.assign(handoff, settings, { token_configured: Boolean(token) || handoff.token_configured })
      }
      return json(route, handoff)
    }
    calls.unexpected.push(method + ' ' + path)
    return json(route, {}, 404)
  })
  return calls
}

const focused = async input => assert.equal(await input.evaluate(el => document.activeElement === el), true)

async function checkLogin(page, calls, output) {
  await page.goto(origin + '/settings?group=mail', { waitUntil: 'domcontentloaded' })
  await button(page, '重新检查连接').click()
  const username = page.locator('#auth-username')
  const password = page.locator('#auth-password')
  await password.waitFor()
  await focused(password)
  assert.equal(await username.getAttribute('name'), 'username')
  assert.equal(await username.getAttribute('autocomplete'), 'username')
  assert.equal(await password.getAttribute('autocomplete'), 'current-password')
  assert.equal(await button(page, '登录').getAttribute('type'), 'submit')
  await saveScreen(page, output, 'shadcn-login')
  await username.fill('   ')
  await button(page, '登录').click()
  await page.getByText('请输入账号。').waitFor()
  await focused(username)
  await username.fill('  admin  ')
  await password.fill('  test pass  ')
  await button(page, '显示密码').click()
  assert.equal(await password.getAttribute('type'), 'text')
  assert.equal(calls.login.length, 0)
  await password.press('Enter')
  await page.getByText('账号或密码错误。').waitFor()
  assert.deepEqual(calls.login, [{ username: 'admin', password: '  test pass  ' }])
  assert.equal(await password.getAttribute('type'), 'password')
  await focused(password)
  assert.deepEqual(await password.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 13])

  await button(page, '显示密码').click()
  await compose(password, '  密码Demo  ')
  // 个别输入法在选词时会派发提交事件，不能误发上一次的密码。
  await password.evaluate(el => el.form.requestSubmit())
  assert.equal(await page.getByText('账号或密码错误。').isVisible(), true)
  await finish(password)
  await password.press('Enter')
  await page.getByRole('heading', { name: '设置新密码' }).waitFor()
  assert.equal(calls.login.length, 2)
  assert.deepEqual(calls.login.at(-1), { username: 'admin', password: '  密码Demo  ' })
  assert.equal(await page.locator('[type="hidden"][autocomplete="username"]').inputValue(), 'admin')
  const next = page.locator('#auth-new_password')
  const repeat = page.locator('#auth-confirm_password')
  assert.equal(await next.getAttribute('autocomplete'), 'new-password')
  await focused(next)
  const changed = '  FixtureWord 123  '
  await next.fill(changed)
  await repeat.fill(changed.trim())
  await repeat.press('Enter')
  await page.getByText('两次输入的新密码不一致。').waitFor()
  await focused(repeat)
  assert.equal(calls.password.length, 0)
  await repeat.fill(changed)
  await saveScreen(page, output, 'shadcn-initial')
  await repeat.press('Enter')
  await page.getByRole('heading', { name: '审核工作台', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/')
  await button(page, '系统设置').click()
  await button(page, /邮件通道/).click()
  await page.locator('#setting-SMTP_HOST').waitFor()
  assert.deepEqual(calls.password, [{ new_password: changed, confirm_password: changed }])
}

async function checkSettings(page, calls, output) {
  const setting = key => page.locator('#setting-SMTP_' + key)
  const save = button(page, '保存')
  const secret = setting('PASSWORD')
  const sender = setting('SENDER')
  const retries = setting('RETRIES')
  const list = setting('RECIPIENTS')
  const search = page.getByRole('searchbox', { name: '查找设置' })
  await saveScreen(page, output, 'shadcn-mail')
  await page.mouse.move(0, 0)
  await checkIdleFields(page.locator('#setting-SMTP_HOST, #setting-SMTP_RECIPIENTS'))
  await compose(search, '发件人')
  assert.equal(await page.getByRole('region', { name: '搜索结果' }).count(), 0)
  await finish(search)
  await button(page, /发件人名称.*SMTP_SENDER/).click()
  await focused(sender)
  assert.equal(await search.inputValue(), '')

  assert.equal(await secret.inputValue(), '')
  assert.equal(await secret.getAttribute('autocomplete'), 'new-password')
  await secret.fill('fixture')
  await button(page, '显示输入内容').click()
  await button(page, '清空输入').click()
  await focused(secret)
  assert.equal(await secret.inputValue(), '')
  assert.equal(await secret.getAttribute('type'), 'password')
  await secret.fill('discard')
  await button(page, '显示输入内容').click()
  await list.fill('reset@example.org')
  await setting('PORT').press('ArrowDown')
  await setting('PORT').press('ArrowDown')
  await setting('PORT').press('Enter')
  await focused(setting('PORT'))
  assert.match(await setting('PORT').innerText(), /587/)
  await setting('PORT').click()
  await page.getByRole('option', { name: '自定义输入…' }).click()
  await focused(setting('PORT'))
  await setting('PORT').fill('2525')
  await button(page, '取消修改').click()
  assert.equal(await secret.inputValue(), '')
  assert.equal(await secret.getAttribute('type'), 'password')
  assert.equal(await list.inputValue(), 'test@example.org')
  assert.match(await setting('PORT').innerText(), /465/)
  assert.equal(await save.isDisabled(), true)

  await compose(sender, '审核组')
  assert.equal(await save.isDisabled(), true)
  await finish(sender)
  await compose(list, 'one@example.org\ntwo@example.org')
  assert.equal(await page.getByText('1 项未保存').isVisible(), true)
  await finish(list)
  await retries.fill('')
  await save.click()
  await page.getByText('请输入有效的整数。').waitFor()
  await focused(retries)
  assert.equal(calls.save.length, 0)
  await retries.fill('0')
  assert.equal(await setting('SSL').getAttribute('data-slot'), 'checkbox')
  assert.ok(await setting('SSL').evaluate(el => !!el.closest('[data-slot="field"][data-orientation="horizontal"]')))
  await setting('SSL').press('Space')
  await secret.fill('  secret draft  ')
  await button(page, '显示输入内容').click()
  await save.click()
  await page.getByText('运行时设置已保存并生效。').waitFor()
  assert.deepEqual(calls.save, [{
    SMTP_PASSWORD: { action: 'set', value: '  secret draft  ' },
    SMTP_SENDER: { action: 'set', value: '审核组' },
    SMTP_RETRIES: { action: 'set', value: 0 },
    SMTP_SSL: { action: 'set', value: false },
    SMTP_RECIPIENTS: { action: 'set', value: ['one@example.org', 'two@example.org'] },
  }])
  assert.equal(await secret.inputValue(), '')
  assert.equal(await secret.getAttribute('type'), 'password')
  assert.equal(await retries.inputValue(), '0')
  assert.equal(await setting('SSL').isChecked(), false)
  await page.emulateMedia({ forcedColors: 'active' })
  assert.ok((await setting('SSL').boundingBox()).width >= 16, '高对比模式需要可见的复选框')
  await page.emulateMedia({ forcedColors: 'none' })

  const recipient = page.getByRole('textbox', { name: '测试收件地址', exact: true })
  await recipient.fill('incomplete')
  await button(page, '发送测试邮件').click()
  await focused(recipient)
  assert.equal(calls.mail.length, 0)
  await recipient.fill('  test@example.org  ')
  await button(page, '发送测试邮件').click()
  await page.getByText('模拟投递成功').waitFor()
  assert.deepEqual(calls.mail, [{
    mode: 'saved', changes: {}, recipient: 'test@example.org',
    group_version: 1, effective_version: 'e1', file_version: 'f1',
  }])

  await button(page, '修改历史').click()
  await button(page, '关闭修改历史').waitFor()
  await focused(button(page, '关闭修改历史'))
  const group = page.locator('#settings-history-group')
  await group.press('ArrowDown')
  await page.getByRole('listbox').waitFor()
  await group.press('Escape')
  await focused(group)
  assert.equal(await page.getByRole('listbox').count(), 0)
  await page.keyboard.press('Escape')
  await focused(button(page, '修改历史'))

  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await setting('PORT').click()
  await page.getByRole('listbox').waitFor()
  await saveScreen(page, output, 'shadcn-mail-mobile')
  assert.equal(await page.locator('.settings-shell').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await page.keyboard.press('Escape')
}

async function checkHandoff(page, calls, output) {
  await button(page, /资产平台联动/).click()
  const token = page.locator('#handoff-token')
  const save = button(page, '保存设置')
  await token.waitFor()
  assert.equal(await save.getAttribute('form'), 'handoff-form')
  assert.equal(await save.getAttribute('type'), 'submit')
  await button(page, '生成令牌').click()
  await page.getByText('新令牌尚未生效，请先复制，再保存。').waitFor()
  // 离线内网的回退路径，只验证选择状态，不读写机器剪贴板。
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    document.execCommand = operation => {
      const input = document.getElementById('handoff-token')
      return operation === 'copy' && input.type === 'text' && input.selectionEnd === input.value.length
    }
  })
  await button(page, '复制').click()
  await page.getByText('已复制，请妥善保管。').waitFor()
  assert.equal(await token.getAttribute('type'), 'password')
  assert.equal(calls.handoff.length, 0)
  const choice = name => page.getByRole('checkbox', { name, exact: true })
  const scope = page.getByRole('radiogroup', { name: '授权系统' })
  assert.equal(await scope.getAttribute('data-slot'), 'radio-group')
  await scope.getByRole('radio', { name: /全部系统/ }).press('ArrowRight')
  await scope.getByRole('radio', { name: '指定系统', checked: true }).waitFor()
  await choice('测试系统 · #1').check()
  await choice('M').press('Space')
  await choice('B').uncheck()
  await choice('交维设备清单').check()
  await choice('启用资产平台联动').check()
  await choice('允许内网 HTTP 访问').check()
  await page.getByText(/HTTP 会明文传输/).waitFor()
  await choice('允许内网 HTTP 访问').uncheck()
  await choice('允许下载源工作簿').check()
  const search = page.getByRole('searchbox', { name: '查找授权系统' })
  await search.fill('不存在')
  await page.getByText('没有匹配的系统').waitFor()
  assert.notEqual(await search.evaluate(el => el.form?.id), 'handoff-form')
  await search.press('Enter')
  assert.equal(calls.handoff.length, 0, '查找不能保存联动权限')
  assert.equal(await search.inputValue(), '不存在')
  assert.ok(await choice('允许下载源工作簿').isChecked())
  assert.ok(await save.isEnabled())
  await page.locator('#handoff-networks').fill('192.0.2.1\n192.0.2.2')
  await save.click()
  await page.getByText('联动设置已保存，新的访问请求立即生效。').waitFor()
  assert.equal(calls.handoff.length, 1)
  assert.equal(calls.handoff[0].all_systems, false)
  assert.equal(calls.handoff[0].enabled, true)
  assert.equal(calls.handoff[0].allow_http, false)
  assert.equal(calls.handoff[0].allow_source, true)
  assert.deepEqual(calls.handoff[0].system_ids, [1])
  assert.deepEqual(calls.handoff[0].domains, ['M'])
  assert.deepEqual(calls.handoff[0].kinds, ['assets', 'devices'])
  assert.deepEqual(calls.handoff[0].cidrs, ['192.0.2.1', '192.0.2.2'])
  assert.equal(calls.handoff[0].token, 'fixture-only-'.repeat(3))
  assert.equal(await token.inputValue(), '')
  assert.ok(await choice('启用资产平台联动').isChecked())
  assert.ok(await choice('测试系统 · #1').isChecked())
  assert.ok(await save.isDisabled())
  await token.scrollIntoViewIfNeeded()
  await saveScreen(page, output, 'shadcn-handoff-mobile')
  assert.equal(await page.locator('.settings-shell').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
}

export default async function shadcnForms(page, _prefix, output) {
  await page.setViewportSize({ width: 1280, height: 800 })
  const calls = await installRoutes(page)
  await checkLogin(page, calls, output)
  await checkSettings(page, calls, output)
  await checkHandoff(page, calls, output)
  assert.deepEqual(calls.unexpected, [])
}
