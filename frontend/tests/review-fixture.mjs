import { join } from 'node:path'

export const origin = 'http://127.0.0.1:4173'
export const json = (route, data, status = 200) => route.fulfill({ json: data, status })
export async function saveScreen(page, output, name) {
  if (!output) return
  // 等页面和遮罩完成淡入，避免留下半透明截图。持续运行的加载图标不影响截图。
  await page.waitForFunction(() => !document.getAnimations().some(animation =>
    animation.playState === 'running' && animation.effect.getTiming().iterations !== Infinity
    && animation.effect.getKeyframes().some(frame => frame.opacity !== undefined)))
  await page.screenshot({ path: join(output, name + '.png') })
}
export const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first()

export async function checkIdleFields(fields) {
  const failures = await fields.evaluateAll(nodes => nodes.filter(node => {
    const css = getComputedStyle(node)
    return css.borderTopColor !== 'rgb(226, 232, 240)' || css.backgroundColor !== 'rgb(248, 250, 252)' || css.boxShadow !== 'none'
  }).map(node => node.id || node.getAttribute('data-slot') || node.className))
  if (failures.length) throw new Error('静态控件边线或底色不一致 ' + failures.join(', '))
}

export function buildSystems(count = 9) {
  return Array.from({ length: count }, (_, i) => {
    const id = i + 1
    const name = '巡检系统' + String(id).padStart(3, '0')
    const score = id === 9 ? 45 : 90
    return {
      id, system_name: name, display_name: name, review_domain: 'B', review_domains: ['B'], system_type: '应用系统',
      run_count: 3, latest_review_at: '2026-12-12T09:30:00', latest_status: 'failed', latest_score: score,
      overall_status: 'failed', overall_score: score, overall_coverage_rate: 0.88,
      latest_run_id: id + 100, latest_runs_by_domain: { B: id + 100 },
    }
  })
}

// 工作台和两个系统列表使用同一份合成数据，检查跨页显示和多域计数的一致性。
export function buildReviewSample() {
  const names = ['工单服务平台', '移动业务门户', '数据交换平台', '统一标签管理', '资产管理平台', '生产调度平台', '运维监控系统']
  const domains = [
    { B: 'failed', S: 'passed' }, { B: 'failed' }, { B: 'passed', S: 'failed', 'S-OS': 'passed' },
    { B: 'failed' }, { 'S-OS': 'passed' }, { S: 'passed' }, { S: 'passed' },
  ]
  return buildSystems(names.length).map((system, index) => {
    const statuses = domains[index]
    const reviews = Object.keys(statuses)
    const failed = [1, 1, 4, 8, 0, 0, 0][index]
    const score = [95.8, 95.8, 86.7, 50.9, 95.2, 96.4, 98][index]
    const rounds = [7, 6, 4, 1, 2, 4, 3][index]
    const timestamp = '2026-12-' + (21 - index) + 'T12:27:00'
    const summaries = reviews.map((domain, i) => ({
      review_domain: domain, run_id: system.latest_run_id + 100 * i, run_no: rounds - i,
      domain_run_no: i ? 1 : rounds - reviews.length + 1, total: 16, average_score: score,
      failed: statuses[domain] === 'failed' ? failed : 0, status: statuses[domain], created_at: timestamp,
    }))
    return {
      ...system, display_name: names[index], system_name: names[index],
      overall_status: failed ? 'failed' : 'passed', overall_failed: failed, overall_score: score,
      latest_status: statuses[reviews[0]], latest_score: score, run_count: rounds, latest_review_at: timestamp,
      review_domain: reviews[0], review_domains: reviews, domain_statuses: statuses,
      domain_summaries: Object.fromEntries(summaries.map(run => [run.review_domain, run])),
      latest_runs_by_domain: Object.fromEntries(summaries.map(run => [run.review_domain, run.run_id])),
      system_type: reviews[0] === 'S-OS' ? 'OS纳管' : '应用系统',
      latest_task: {
        id: system.id, review_domain: reviews[0], status: index === 3 ? 'failed' : 'succeeded',
        material_domain_action: 'update_domain', updated_at: timestamp,
      },
    }
  })
}

export function buildBook() {
  return Array.from({ length: 105 }, (_, i) => ({
    id: i + 1, name: ['甲测试', '乙测试'][i] || '名单' + Array.from(String(i + 1), digit => '零一二三四五六七八九'[digit]).join(''),
    email: 'person' + (i + 1) + '@example.org', phone: '1380000' + String(i + 1).padStart(4, '0'), enabled: true,
    version: 'person-' + (i + 1), impact_version: 'impact-' + (i + 1),
    selectable: true, issues: [], warnings: [], systems: [],
  }))
}

export async function mockWorkspace(page, { prefix = '', systems = buildSystems(), book = buildBook(), intercept } = {}) {
  const contacts = new Map()
  const versions = new Map()
  const calls = []
  const unexpected = []
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route(origin + prefix + '/api/**', async route => {
    const request = route.request()
    const { pathname, searchParams: params } = new URL(request.url())
    const path = pathname.slice(prefix.length)
    const method = request.method()
    // ZIP uploads are raw bytes. Binary assertions read request.postDataBuffer() directly.
    const bodyType = request.headers()['content-type'] || ''
    const data = bodyType.includes('application/json') && request.postData() ? request.postDataJSON() : null
    const call = { path, method, params, data }
    calls.push(call)
    if (await intercept?.(route, call)) return
    if (path === '/api/auth/session') return json(route, { state: 'authenticated', username: 'admin' })
    if (path === '/api/systems') return json(route, { items: systems })
    if (path === '/api/review-tasks') return json(route, { items: [], total: 0 })
    if (path === '/api/address-book/contacts' && method === 'GET') {
      const q = params.get('q') || ''
      const values = book.filter(r => (!params.has('enabled') || String(r.enabled) === params.get('enabled'))
        && [r.name, r.email, r.phone].some(s => s.includes(q)))
      const start = Number(params.get('offset'))
      return json(route, { items: values.slice(start, start + Number(params.get('limit') || 100)), total: values.length })
    }
    if (path === '/api/address-book/contacts/validate' && method === 'POST') {
      const items = data.contacts.map(ref => book.find(row => row.id === ref.address_book_contact_id
        && row.version === ref.address_book_version && row.selectable && row.enabled))
      const invalid_ids = data.contacts.filter((_, i) => !items[i]).map(ref => ref.address_book_contact_id)
      if (invalid_ids.length) return json(route, { detail: { code: 'CONTACT_SELECTION_STALE', message: '存在失效选择，请重新核对。', invalid_ids } }, 409)
      return json(route, { items })
    }
    const [, idText, resource] = path.match(/^\/api\/systems\/(\d+)\/([^/]+)$/) || []
    const id = Number(idText)
    if (resource === 'contacts') {
      const version = versions.get(id) ?? 0
      if (method === 'PUT') {
        if (version !== data.version) return json(route, { detail: { code: 'CONTACTS_VERSION_STALE', message: '组版本不匹配。' } }, 409)
        contacts.set(id, data.contacts.map((ref, index) => {
          const { name, email, phone } = book.find(row => row.id === ref.address_book_contact_id)
          return { id: index + 1, ...ref, name, email, phone, selectable: true, legacy_status: null }
        }))
        versions.set(id, version + 1)
      }
      return json(route, { items: contacts.get(id) || [], version: versions.get(id) ?? 0, can_restore: false })
    }
    const reportId = Number(path.match(/^\/api\/review-runs\/(\d+)$/)?.[1])
    const system = systems.find(r => r.id === id || r.latest_run_id === reportId || r.previous?.some(old => old.id === reportId))
    if (system) {
      const run = {
        id: system.latest_run_id, run_no: system.run_count, review_domain: 'B', status: system.latest_status,
        average_score: system.latest_score, passed: 4, total: 5, failed: 1, coverage_rate: 0.88,
        reviewed_at: system.latest_review_at, review_type: system.latest_review_type || 'full', system_id: system.id,
        ...system.previous?.find(old => old.id === reportId),
      }
      const item = {
        id: system.id + 300, review_item_id: system.id + 300, run_id: run.id, run_no: run.run_no, review_domain: 'B',
        item_name: '网络访问控制', passed: false, pass: false, review_status: 'failed', score: 40,
        reason: '访问控制策略缺少默认拒绝说明。', suggestion: '补充说明。',
      }
      if (resource === 'runs') return json(route, { system, runs: [run, ...(system.previous || [])] })
      if (resource === 'review-items') return json(route, { items: [item], total: 1 })
      if (resource === 'review-summary') return json(route, { ...run, domains: [run] })
      if (reportId) return json(route, { run, system, items: [item], report: {
        check_results: [item], summary: { total: 1, passed: 0, failed: 1, average_score: run.average_score },
        force_pass: run.review_type === 'force_pass',
      } })
    }
    unexpected.push(method + ' ' + path)
    return json(route, { detail: '未模拟的请求 ' + path }, 404)
  })
  await page.goto(origin + prefix + '/', { waitUntil: 'domcontentloaded' })
  await button(page, /系统登记簿/).waitFor()
  return { contacts, calls, unexpected }
}

export async function openSystem(page, name) {
  await button(page, /系统登记簿/).click()
  await page.locator('tbody tr:visible').filter({ hasText: name }).first().click()
  await page.getByText('负责人', { exact: true }).first().waitFor()
}
