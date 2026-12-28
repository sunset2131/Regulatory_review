import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem, saveScreen } from './review-fixture.mjs'
import { checkText } from './contrast.mjs'

const field = { label: '系统用途', field_name: '系统概述', value: '处理工单流转与派发', item_name: '系统说明', source: '系统说明.docx', review_item_id: 411 }
const doc = {
  file_name: '部署手册.pdf', label: '部署手册', material_id: 'mat_deploy', item_name: '部署说明',
  review_item_id: 412, evidence_run_no: 1, inherited: true,
}
const documents = [
  doc, { ...doc, material_id: 'mat_long', file_name: '架构' + 'LongFileName'.repeat(6) + '.pdf', label: '架构图' },
  ...['维护', '巡检', '应急', '备份'].map((label, i) => ({ ...doc, material_id: 'mat_' + i, file_name: label + '说明.pdf', label })),
]
const materials = ['mat_other', 'mat_deploy'].map(id => ({
  id, file_name: doc.file_name, path: id + '/' + doc.file_name, status: 'ready', markdown_status: 'available',
  evidence_run_no: 1, evidence_run_id: 81, inherited: true,
}))
const resources = [
  ['物理主机清单', 'ready', 12], ['云主机清单', 'inherited', 2], ['数据库及特殊服务器', 'empty', 0],
  ['中间件清单', 'missing'], ['接口信息', 'stale', 5], ['容器服务', 'conflict'],
].map(([label, status, count]) => ({ label, status, count, source_run_id: 81, partial: label === '容器服务' }))
const operations = ['监控', '备份', '巡检', '恢复', '应急', '安全'].map((label, i) => i === 5
  ? { label, status: 'missing' }
  : { ...field, label, item_name: label + '服务', source: label + '方案.pdf',
    value: ['已列出告警阈值', '每日凌晨执行增量备份', '每周巡检', null,
      '列出演练计划和回退步骤。' + '切换前记录当前版本，核对备份文件和数据库状态。恢复服务后验证接口、告警与日志。'.repeat(5)][i],
    status: ['passed', 'passed', 'warning', 'failed', 'passed'][i],
  })
const issues = ['manual', 'pending', 'new', 'ongoing', 'ongoing', 'new', 'fixed'].map((status, i) => ({
  id: 'issue' + i, status, severity: i === 2 ? 'warning' : 'failed', item_name: '检查项 ' + i,
  title: ['部署图缺失', '恢复步骤', '更新巡检记录', '补充说明', '补充字段', '说明未签字', '已修复记录'][i],
  history: [{ event: status, run_id: 101, run_no: 3, username: '测试员', reason: '已核对审批单' }],
}))

export default async function dossier(page, prefix, output) {
  const systems = buildSystems(2)
  Object.assign(systems[0], {
    latest_review_type: 'force_pass', latest_status: 'passed',
    review_domains: ['B', 'M'], latest_runs_by_domain: { B: 101, M: 82 },
    previous: ['M', 'B'].map((review_domain, index) => ({
      id: 82 - index, run_no: 2 - index, system_id: 1, review_domain, status: 'failed', review_type: 'full',
    })),
  })
  let summaryError = true, historyError = true, fileError = true, partial = true, missing = false, duplicate = false
  let release
  const slow = new Promise(resolve => { release = resolve })
  let paused = false
  const { calls, unexpected } = await mockWorkspace(page, { systems, prefix, async intercept(route, { path }) {
    if (path === '/api/systems/1/extractions/metadata') {
      await json(route, { system_id: 1, workbooks: {} })
      return true
    }
    if (path.startsWith('/api/review-runs/101/items/')) {
      if (path.endsWith('/412/materials')) await json(route, { run_id: 101, run_no: 3, item_id: 412, materials: missing ? materials.slice(0, 1) : materials })
      else if (path.endsWith('/411/evidence')) await json(route, {
        item_id: 411, run_id: 101, evidences: [duplicate ? '系统概述' : '其他内容', '系统概述'].map((field_name, i) =>
          ({ field_name, id: 'ev_' + i, source_file_name: '系统说明.docx', status: 'ready' })),
      })
      else if (path.endsWith('/413/materials')) await json(route, {
        item_id: 413, run_id: 101, materials: [81, 101].map(evidence_run_id => ({
          file_name: '资产.xlsx', id: 'mat_book' + evidence_run_id, status: 'ready', evidence_run_id,
        })),
      })
      else if (path.match(/\/(412\/materials\/mat_deploy|411\/evidence\/ev_1|413\/materials\/mat_book101)\/preview\.pdf$/)) {
        await json(route, { detail: { message: '预览测试', code: 'conversion_failed' } }, 422)
      }
      else return false
      return true
    }
    const [, id, part] = path.match(/^\/api\/review-runs\/(\d+)\/(dossier(?:\/documents)?|rectification-history)$/) || []
    if (!id) return false
    const run_id = Number(id)
    const header = {
      system_id: run_id === 102 ? 2 : 1, run_id, run_no: run_id > 100 ? 3 : run_id - 80,
      review_domain: run_id === 82 ? 'M' : 'B',
    }
    if (paused && run_id === 81) await slow
    if (part === 'dossier') {
      if (summaryError && run_id === 82) {
        summaryError = false
        await json(route, { ...header, system_id: 8, overview: [{ ...field, value: '错误系统' }], resources: [], operations })
      } else await json(route, {
        ...header, system_name: '正式系统名' + run_id, created_at: '2026-12-12T09:30:00',
        review_type: run_id === 101 ? 'force_pass' : 'full', status: run_id === 101 ? 'passed' : 'failed',
        overview: [field, {
          label: '部署架构', value: '双中心部署，应用与数据库分层', source: '系统信息 · 第 2 行 · 系统架构',
          ...(run_id === 101 ? { workbook_file: '资产.xlsx', item_name: '资产配置管理', review_item_id: 413 } : {}),
        }],
        resources: run_id === 82 ? [{ label: '接口信息', status: 'failed' }] : resources,
        operations: [...operations, { label: '应急回退', status: 'failed', value: null }],
      })
    } else if (part === 'rectification-history') {
      if (historyError && run_id === 101) {
        historyError = false
        await json(route, { detail: '暂时无法读取整改追踪' }, 503)
      } else await json(route, { ...header, truncated: run_id === 101, issues: run_id === 101 ? issues : [] })
    } else if (fileError && run_id === 101) {
      fileError = false
      await json(route, { detail: '文档目录暂不可用' }, 503)
    } else {
      await json(route, { ...header, partial: run_id === 101 && partial, documents: run_id === 101 ? documents : [] })
      if (run_id === 101) partial = false
    }
    return true
  } })

  const main = page.locator('#workspace')
  const tab = main.getByRole('tab', { name: '交维档案' })
  const panel = main.getByRole('region', { name: '交维档案' })
  const b = panel.getByRole('article', { name: 'B 域交维档案' })
  const m = panel.getByRole('article', { name: 'M 域交维档案' })
  const select = no => main.locator('.round-card').filter({ hasText: '第 ' + no + ' 轮' }).click()
  const reads = () => calls.filter(c => /\/(dossier|rectification-history)/.test(c.path))
  const focused = target => target.evaluate(el => document.activeElement === el)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await openSystem(page, systems[0].display_name)
  await main.getByRole('tab', { name: /整改清单/ }).press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.textContent.includes('交维档案'))
  assert.ok(await focused(tab))
  assert.equal(reads().length, 0)
  await tab.press('Enter')
  await m.getByText(/档案与所选系统/).waitFor()
  await b.getByText(/暂时无法读取整改追踪/).waitFor()
  await b.getByText(/文档目录暂不可用/).waitFor()
  assert.equal(reads().length, 6)
  assert.ok(!reads().some(c => c.path.includes('/81/')))
  assert.ok(!(await panel.innerText()).includes('错误系统'))
  await m.getByText('追踪范围内暂无预审遗留问题').waitFor()
  await m.getByText('未找到可定位的运维文档').waitFor()
  await b.getByText('正式系统名101').waitFor()
  await b.getByText('另有来源异常').waitFor()
  await b.getByText('应急回退').waitFor()
  assert.equal(await button(b, /依据.*恢复/).count(), 0)
  await button(m, '重试概况').press('Enter')
  await m.getByText('提取失败').waitFor()
  await button(b, '重试运维文档').click()
  await b.getByText(/部分资料可能未列出/).waitFor()
  await button(b, '重试运维文档').click()
  await b.getByText(/部分资料可能未列出/).waitFor({ state: 'hidden' })
  await button(b, '重试预审遗留问题').press('Enter')
  await b.getByText(/第 3 轮人工确认 · 测试员 · 已核对审批单/).waitFor()
  assert.equal(reads().length, 10)
  const text = await b.innerText()
  for (const value of ['人工确认通过', '0 条', '空表', '已过期', '记录冲突', '预警', '待核对', '历史已截断', '沿用第 1 轮']) assert.ok(text.includes(value), value)
  assert.ok(!text.includes('已修复记录'))
  const documentPages = b.getByRole('navigation', { name: /运维文档分页/ })
  const issuePages = b.getByRole('navigation', { name: /预审遗留问题分页/ })
  const card = label => b.locator('[data-slot="card"]').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
  async function checkStacks() {
    const [resources, operations, docs, issues] = await Promise.all(
      ['资源概况', '运维保障', '常用运维文档', '预审遗留问题'].map(label => card(label).boundingBox()))
    for (const [above, below] of [[resources, docs], [operations, issues]]) {
      assert.ok(Math.abs(above.x - below.x) < 1 && Math.abs(below.y - above.y - above.height - 12) < 1,
        '每列的下一张卡片应紧跟上一张，间距 12px')
    }
    assert.ok(docs.y < operations.y + operations.height - 60, '长运维内容不能把文档推到下一整行')
  }
  await page.setViewportSize({ width: 1600, height: 1050 })
  await checkStacks()
  await card('资源概况').evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'dossier-stacks')
  await button(documentPages, '下一页').click()
  await button(issuePages, '下一页').click()
  await b.getByText('备份说明.pdf').waitFor()
  await b.getByText('说明未签字').waitFor()
  await checkStacks()
  await button(documentPages, '上一页').click()
  await button(issuePages, '上一页').click()
  await button(panel, /M 域.*第 2 轮/).press('Enter')
  assert.ok(await focused(m))
  await checkText(page, '[aria-label="交维档案"]')
  await panel.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await saveScreen(page, output, 'dossier')
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  for (const [width, height] of [[375, 812], [390, 844], [812, 375], [768, 1024], [1280, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height })
    if (width === 375) {
      const cards = await b.locator('[data-slot="card"]').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect()))
      assert.equal(cards.length, 4)
      assert.ok(cards.every((rect, i) => !i || rect.top > cards[i - 1].bottom), '窄屏卡片应单列顺排')
    }
    for (const view of [main, panel, b, m]) assert.ok(await view.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '宽度 ' + width)
    await b.getByText('常用运维文档').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await saveScreen(page, output, 'dossier-' + width)
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 1440, height: 900 })
  const source = button(b, /依据.*系统用途/)
  await Promise.all([page.waitForRequest(req => req.url().endsWith('/101/items/411/evidence/ev_1/preview.pdf')), source.press('Enter')])
  await page.getByRole('dialog', { name: '系统说明源文件' }).waitFor()
  await page.keyboard.press('Escape')
  await source.waitFor()
  assert.ok(await focused(source))
  duplicate = true
  await source.click()
  await page.getByText(/无法唯一定位该字段的依据/).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const book = button(b, /依据.*部署架构/)
  await Promise.all([page.waitForRequest(req => req.url().endsWith('/101/items/413/materials/mat_book101/preview.pdf')), book.press('Enter')])
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.ok(await focused(book))
  const file = button(b, /部署手册.pdf/)
  await Promise.all([page.waitForRequest(req => req.url().endsWith('/101/items/412/materials/mat_deploy/preview.pdf')), file.press('Enter')])
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.ok(await focused(file))
  missing = true
  await file.click()
  await page.getByText(/指定文档已变更或不可读取/).waitFor()
  await page.keyboard.press('Escape')
  const metadata = '/api/systems/1/extractions/metadata'
  await Promise.all([page.waitForRequest(req => req.url().includes(metadata)), button(panel, '查看全部域信息提取').click()])
  const extraction = main.getByRole('tab', { name: '信息提取', selected: true })
  await extraction.waitFor()
  assert.ok(await focused(extraction))
  assert.equal(calls.find(c => c.path === metadata).params.get('review_domain'), 'all')
  await tab.click()
  await Promise.all([page.waitForRequest(req => req.url().includes(metadata)), button(m, /查看台账.*部署架构/).click()])
  assert.equal(calls.filter(c => c.path === metadata).at(-1).params.get('run_id'), '82')
  await button(main, '回到全部域汇总').click()
  await tab.click()
  await m.getByText('正式系统名82').waitFor()
  await button(m, /查看整改清单/).press('Enter')
  await button(main, '跨轮追踪').waitFor()
  await main.locator('.round-card[aria-current="step"]').getByText('第 2 轮').waitFor()
  assert.ok(await focused(main.getByRole('tab', { name: /整改清单/, selected: true })))
  await button(main, '回到全部域汇总').click()
  await tab.click()
  await b.getByText('正式系统名101').waitFor()
  await select(1)
  await b.getByText('正式系统名81').waitFor()
  assert.equal(await m.count(), 0)
  await Promise.all([page.waitForRequest(req => req.url().includes(metadata)), button(panel, '查看本轮信息提取').click()])
  assert.equal(calls.filter(c => c.path === metadata).at(-1).params.get('run_id'), '81')
  await tab.click()
  await b.getByText('正式系统名81').waitFor()
  await select(3)
  await b.getByText('正式系统名101').waitFor()
  paused = true
  await Promise.all([page.waitForRequest(req => req.url().endsWith('/81/dossier')), select(1)])
  await select(3)
  await b.getByText('正式系统名101').waitFor()
  release()
  await b.getByText('部署手册.pdf').waitFor()
  assert.ok(!(await panel.innerText()).includes('正式系统名81'))
  await button(main, '下一系统').click()
  await main.getByRole('tab', { name: '审核报告', selected: true }).waitFor()
  assert.ok(!reads().some(c => c.path.includes('/102/')))
  await tab.click()
  await b.getByText('正式系统名102').waitFor()
  assert.ok(!(await panel.innerText()).includes('正式系统名101'))
  assert.equal(calls.filter(call => call.path.endsWith('/preview.pdf')).length, 3)
  assert.ok(calls.every(call => call.method === 'GET'))
  assert.deepEqual(unexpected, [])
}
