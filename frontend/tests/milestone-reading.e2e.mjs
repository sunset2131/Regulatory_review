import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

const passed = [
  ['统一服务台', '联系人表与接口表齐全，接口记录完整。'],
  ['监控服务', '监控清单与接入记录一致，已提供部署手册。'],
  ['巡检服务', '巡检方案完整。预警：巡检负责人尚未填写，建议补充联系方式。'],
  ['系统故障处理服务', '架构文档、故障记录和维护手册齐备。'],
  ['业务连续性保障服务', '备份策略、演练方案和报告均有执行记录。'],
  ['安全加固服务', '已核对安全检查和整改复测报告。'],
  ['工程管理', '变更方案和回退方案完整。'],
  ['资源容量管理', '已提供压测报告和容量分析。'],
  ['后台账号管理', '已提供账号清单与权限说明。'],
]
const reason = '《中间件清单》第 2、3 行引用的主机未登记。《数据库源清单》第 2 行的主机名与多台主机匹配。'
const action = '核对第 2、3 行的主机名或 IP，在本域清单中补登记。为数据库配置唯一的主机名后重新提交。'
const summary = [
  '当前材料：本次提交工单服务平台交维材料，进行 B 域完整审核。9 个检查项通过，1 个未通过，问题集中在资产配置管理。',
  '已通过项：\n' + passed.map(([name, text], i) => (i + 1) + '. ' + name + '：' + text).join('\n'),
  '未通过项：\n1. 资产配置管理：' + reason,
  '整改要求：\n1. 资产配置管理：' + action,
].join('\n\n')

const event = (id, round, text) => ({
  event_id: 'run:' + id, review_run_id: id, system: { id: 1 }, review_domain: 'B',
  run_no: round, domain_run_no: round, review_status: 'failed', processing_status: 'succeeded',
  summary_status: 'ready', summary_text: text, has_details: true,
  source_file_name: '工单服务平台交维材料.zip', event_at: '2026-12-' + (16 + round) + 'T04:27:00Z',
})

async function alignTop(locator) {
  await locator.evaluate(el => {
    const work = el.closest('#workspace')
    work.scrollTop += el.getBoundingClientRect().top - work.getBoundingClientRect().top - 12
  })
}

export default async function milestoneReading(page, prefix, output) {
  const systems = buildSystems(1)
  const current = event(101, 5, summary)
  const previous = { ...event(98, 4, summary.replace('本次提交', '上次提交')), source_file_name: '上轮工单材料.zip' }
  const longName = 'LongArchive'.repeat(20) + '.zip'
  const legacyText = '旧版说明\n<img src=x onerror="alert(1)">\n' + '旧记录内容'.repeat(45) + '\n旧说明结尾'
  const legacy = { ...event(97, 3, legacyText), source_file_name: longName }
  Object.assign(systems[0], {
    system_name: '工单服务平台', display_name: '工单服务平台', latest_review_at: current.event_at, run_count: 5,
    latest_score: 94.7, overall_score: 94.7, overall_failed: 1, overall_status: 'failed',
    previous: [{ id: 98, run_no: 4, domain_run_no: 4, system_id: 1, review_domain: 'B', review_type: 'recheck', status: 'failed', failed: 1 }],
    domain_summaries: { B: {
      run_id: 101, review_domain: 'B', run_no: 5, domain_run_no: 5, status: 'failed', failed: 1, total: 10,
      average_score: 94.7, created_at: current.event_at, review_type: 'full',
    } },
    latest_task: { id: 42, review_domain: 'B', status: 'succeeded', material_domain_action: 'update_domain' },
  })
  const passedItems = passed.map(([item_name, reason], i) => ({
    item_name, reason, review_item_id: 400 + i, review_status: i === 2 ? 'warning' : 'passed',
    optional_missing_fields: i === 2 ? ['巡检联系人'] : [],
  }))
  const requestId = 'a0bc'.repeat(8)
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/systems/1/milestones') {
      if (params.get('review_domain') === 'S') await json(route, { items: [], total: 0, has_more: false })
      else if (params.get('review_domain') === 'M') await json(route, { detail: { message: '历史暂不可用', request_id: requestId } }, 503)
      else await json(route, { items: [current, previous, legacy, event(96, 2, { invalid: true })], total: 4, has_more: false })
    } else if (decodeURIComponent(path) === '/api/milestones/events/run:101') {
      await json(route, { ...current,
        failed_items: [{ item_name: '资产配置管理', review_item_id: 409, reason,
          critical_missing_fields: ['主机标识'], missing_fields: ['主机标识'] }],
        warning_items: [passedItems[2]], passed_items: passedItems,
      })
    } else if (decodeURIComponent(path) === '/api/milestones/events/run:98') {
      await json(route, { ...previous, failed_items: [], passed_items: [] })
    } else if (decodeURIComponent(path) === '/api/milestones/events/run:97') {
      await json(route, { ...legacy, failed_items: [], passed_items: [] })
    } else return false
    return true
  } })
  const main = page.locator('#workspace')
  await button(page, /材料域审核/).click()
  await button(main.locator('[data-progress-row="1"]'), '查看历程').click()
  const panel = main.getByRole('region', { name: '系统交维历程' })
  const card = panel.locator('[data-event="run:101"]')
  const older = panel.locator('[data-event="run:98"]')
  const plain = panel.locator('[data-event="run:97"]')
  const explanation = card.getByRole('region', { name: 'AI 进度说明' })
  const issues = explanation.getByRole('heading', { name: '未通过项' })
  const todo = explanation.getByRole('heading', { name: '整改要求' })
  const showPassed = button(card, '已通过项与预警说明')
  const details = () => calls.filter(c => c.path.includes('/milestones/events/'))
  await todo.waitFor()
  await panel.locator('[data-event="run:96"]').getByText('此轮暂无说明正文。').waitFor()
  assert.ok(await issues.isVisible())
  assert.ok(await explanation.getByText(action, { exact: false }).isVisible())
  assert.equal(await showPassed.getAttribute('aria-expanded'), 'false')
  assert.equal(await older.getByRole('heading', { name: '整改要求' }).count(), 0)
  assert.equal(await older.getByText(/上次提交/).count(), 1)
  await button(older, '展开说明').press('Space')
  await older.getByRole('heading', { name: '整改要求' }).waitFor()
  await button(older, '收起说明').press('Enter')
  assert.equal(await button(older, '展开说明').getAttribute('aria-expanded'), 'false')
  assert.ok(await todo.isVisible())

  await button(plain, '展开说明').click()
  await plain.getByText(/旧说明结尾/).waitFor()
  assert.ok((await plain.innerText()).includes(legacyText))
  assert.equal(await plain.locator('img').count(), 0)
  assert.equal(details().length, 0)
  await button(plain, '查看检查项').click()
  const modal = page.getByRole('dialog', { name: '检查项明细' })
  await modal.getByText('暂无检查项明细。').waitFor()
  await page.keyboard.press('Escape')
  assert.doesNotMatch(await plain.innerText(), /原始未通过 0/)
  await showPassed.press('Enter')
  assert.ok((await explanation.innerText()).includes('9. 后台账号管理'))
  assert.ok((await explanation.innerText()).includes('预警：巡检负责人'))
  await showPassed.press('Space')
  assert.equal(await showPassed.evaluate(node => document.activeElement === node), true)
  assert.equal(details().length, 1)
  await panel.getByRole('heading', { name: '当前审核结论' }).click()
  await page.mouse.move(0, 0)
  await page.setViewportSize({ width: 1536, height: 960 })
  await alignTop(panel)
  await saveScreen(page, output, 'progress-history')

  await button(card, '查看检查项').click()
  const checks = modal.locator('.checks')
  await checks.getByText('通过（8）').waitFor()
  assert.equal(await checks.getByRole('listitem').count(), 10)
  assert.equal(await checks.getByText('巡检服务', { exact: true }).count(), 1)
  assert.equal(await checks.getByText('主机标识', { exact: true }).count(), 1)
  assert.match(await checks.innerText(), /选填缺失\s*巡检联系人/)
  assert.ok(await modal.getByText('预警项计入通过').isVisible())
  assert.equal(await checks.getByRole('heading').count(), 3)
  assert.ok(await checks.getByRole('heading').evaluateAll(nodes => nodes.every(node =>
    getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)' && !!node.querySelector('[data-slot="badge"]'))))
  const history = panel.getByRole('heading', { name: '审核历史', exact: true })
  for (const [width, font] of [[1920, 16], [1536, 16], [1280, 16], [1024, 20], [768, 16], [390, 16], [375, 20], [320, 16]]) {
    await page.setViewportSize({ width, height: width < 600 ? 900 : 960 })
    await page.evaluate(n => { document.documentElement.style.fontSize = n + 'px' }, font)
    await page.mouse.move(0, 0)
    await alignTop(history)
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    const overflow = await panel.evaluate(el => [el, ...el.querySelectorAll('article,section,ul,li,p,button,[data-slot="card-header"]')]
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
      .map(node => [node.tagName, node.className, node.scrollWidth, node.clientWidth]))
    assert.deepEqual(overflow, [], '审核历史溢出 ' + width + '/' + font + ' ' + JSON.stringify(overflow))
    const left = await issues.boundingBox()
    const right = await todo.boundingBox()
    if (width >= 1280) assert.ok(Math.abs(left.y - right.y) < 1 && right.x > left.x + 100)
    if (width <= 768) assert.ok(right.y > left.y && Math.abs(left.x - right.x) < 1)
    if (width <= 390) assert.ok((await showPassed.boundingBox()).height >= 44)
    if (width === 1536 || width === 390) await saveScreen(page, output, 'progress-checks-' + width)
  }
  await button(modal, '关闭').click()
  await button(card, '查看检查项').click()
  await checks.getByText('预警（1）').waitFor()
  assert.equal(details().length, 2)
  await page.keyboard.press('Escape')
  await button(older, '查看检查项').click()
  await modal.getByText('暂无检查项明细。').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await older.getByText('原始未通过 1', { exact: true }).isVisible())

  // 清单里已经登记了 S 域，首轮尚未完成，不能将其当成一次有效审核。
  systems[0].review_domains.push('S')
  await button(panel, '刷新历程').click()
  await panel.getByText('原始未通过 未知', { exact: true }).waitFor()
  const byDomain = panel.getByRole('list', { name: '各域最新有效审核' })
  assert.equal(await byDomain.getByRole('listitem').count(), 1)
  const selector = panel.getByRole('combobox', { name: '交维历程材料域' })
  await selector.selectOption('S')
  await panel.getByText('暂无审核历史').waitFor()
  await panel.getByText('当前范围暂无有效审核。').waitFor()
  assert.equal(await byDomain.count(), 0)
  await selector.selectOption('M')
  const alert = panel.getByRole('alert').filter({ hasText: requestId })
  await alert.waitFor()
  assert.ok(await alert.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.deepEqual(unexpected, [])
}
