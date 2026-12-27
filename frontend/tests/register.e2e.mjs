import { checkText } from './contrast.mjs'
import { checkListFrame } from './list-frame.mjs'
import assert from 'node:assert/strict'
import { buildSystems, button, checkIdleFields, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

function registrationData() {
  const systems = buildSystems(105).map(system => ({
    ...system,
    domain: 'B', business_domains: ['B'], system_types: ['应用系统'],
    run_count: system.id, overall_score: 90,
  }))
  Object.assign(systems[5], {
    review_domains: ['B', 'S-OS'], business_domains: ['B', 'S'], system_types: ['应用系统', 'OS纳管'],
    latest_status: 'passed', overall_status: 'failed',
  })
  Object.assign(systems[39], { overall_score: 0 })
  Object.assign(systems[42], {
    review_domains: ['S-OS'], business_domains: ['S'], system_types: ['OS纳管'],
    overall_status: 'passed', latest_status: 'passed',
  })
  Object.assign(systems[79], { overall_score: 100 })
  Object.assign(systems[89], { review_domains: ['S'], business_domains: ['S'] })
  Object.assign(systems[103], { latest_review_at: 'invalid-date' })
  Object.assign(systems[104], {
    run_count: 0, latest_review_at: null, latest_run_id: null, overall_score: null, latest_score: null,
    latest_status: null, overall_status: null,
  })
  return systems
}

export default async function register(page, prefix, output) {
  let systems = registrationData()
  let hold, release
  const pause = () => { hold = new Promise(resolve => { release = resolve }) }
  let fail = true
  pause()
  const { calls, unexpected } = await mockWorkspace(page, {
    async intercept(route, { path }) {
      if (path !== '/api/systems') return false
      await hold
      if (fail) await json(route, { detail: '登记簿暂不可用。' }, 503)
      else await json(route, { items: [...systems].reverse() })
      return true
    },
  })
  const main = page.locator('#workspace')
  const table = main.getByRole('table', { name: '系统登记簿' })
  const desktop = table.locator('tbody tr')
  const mobile = main.locator('article:visible')
  const pagination = main.getByRole('navigation', { name: '系统分页' })
  const pageSize = pagination.getByRole('combobox', { name: '每页条数' })
  const previous = button(pagination, '上一页')
  const next = button(pagination, '下一页')
  const search = main.getByRole('textbox', { name: '筛选系统名称' })
  const domain = main.getByRole('combobox', { name: '筛选业务域' })
  const type = main.getByRole('combobox', { name: '筛选类型' })
  const status = main.getByRole('combobox', { name: '筛选审核结论' })
  const summary = main.getByRole('status', { name: '筛选结果' })
  const summaryText = async () => (await summary.innerText()).replace(/\s/g, '')
  const refresh = button(main, '刷新')
  const reset = button(main, '重置筛选')
  const visibleIds = locator => locator.evaluateAll(nodes => nodes.map(el => Number(el.dataset.systemId)))
  const checkActions = async (row, failed = true) => {
    const actions = row.getByRole('button', { name: /^(快览|去整改|查看报告)$/ })
    const styles = await actions.evaluateAll(nodes => nodes.map(node => {
      const css = getComputedStyle(node)
      const cell = node.closest('td,article').getBoundingClientRect()
      const box = node.getBoundingClientRect()
      return {
        label: node.innerText, variant: node.dataset.variant, inside: box.left >= cell.left - 1 && box.right <= cell.right + 1,
        visual: [css.border, css.borderRadius, css.backgroundColor, css.fontSize, css.height, css.boxShadow],
      }
    }))
    assert.deepEqual(styles.map(action => action.label), failed ? ['快览', '去整改', '查看报告'] : ['快览', '查看报告'])
    for (const action of styles) {
      assert.equal(action.variant, 'outline')
      assert.ok(action.inside, action.label + ' 按钮超出操作列')
      assert.deepEqual(action.visual, styles.at(-1).visual)
    }
  }
  const checkLayout = async (width, height, font) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    const layout = await main.evaluate(node => {
      const selectors = ['.table-toolbar', '.system-filters', '.system-summary', 'nav[aria-label="系统分页"]', 'article']
      const boxes = [node, ...node.querySelectorAll(selectors.join(','))].filter(el => el.getClientRects().length)
      return {
        overflow: Math.max(...boxes.map(el => el.scrollWidth - el.clientWidth)),
        clipped: [...node.querySelectorAll('.table-toolbar button, .table-toolbar select, .table-toolbar input')]
          .filter(el => el.getClientRects().length)
          .some(el => el.getBoundingClientRect().right > node.getBoundingClientRect().right + 1),
      }
    })
    assert.ok(layout.overflow <= 1 && !layout.clipped, width + 'px / ' + font + 'px ' + JSON.stringify(layout))
    await saveScreen(page, output, 'register-' + width + '-' + font)
  }
  const loading = async () => {
    await main.getByRole('status').filter({ hasText: '正在加载系统登记簿' }).waitFor()
    assert.equal(await summary.count(), 0)
    assert.equal(await main.locator('tbody tr, article').count(), 0)
    assert.equal(await main.getByText('还没有系统').count(), 0)
  }

  await button(page, /系统登记簿/).click()
  await loading()
  release()
  await main.getByRole('alert').filter({ hasText: '登记簿暂不可用' }).waitFor()
  assert.equal(await main.getByText('还没有系统').count(), 0)
  assert.equal(await pagination.count(), 0)
  fail = false
  await button(main, '重试').click()
  await desktop.first().waitFor()
  assert.equal(await status.getAttribute('data-slot'), 'native-select')
  assert.equal(await pagination.getAttribute('data-slot'), 'pagination')
  assert.equal(await pageSize.getAttribute('data-slot'), 'native-select')
  assert.equal(await search.getAttribute('data-slot'), 'input-group-control')
  assert.equal(await summaryText(), '共105个系统通过1未通过103未知1')
  await status.press('ArrowDown')
  assert.equal(await status.inputValue(), 'passed')
  assert.equal(await summaryText(), '共1个系统通过1未通过0')
  assert.ok(await status.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none'))
  await main.getByRole('heading', { name: '系统登记簿' }).click()
  await page.mouse.move(0, 0)
  await checkText(page, '.system-summary')
  const fields = page.locator('.toolbar-search:visible, .register [data-slot="input-group"]:visible, .register select:visible')
  assert.equal(await fields.count(), 6)
  await checkIdleFields(fields)
  await status.selectOption('all')
  assert.equal(await pageSize.inputValue(), '20')
  assert.match(await pagination.innerText(), /第 1 \/ 6 页.*105 个系统/)
  assert.equal(await previous.getAttribute('aria-disabled'), 'true')
  assert.deepEqual(await visibleIds(desktop), Array.from({ length: 20 }, (_, index) => index + 1))

  const name = desktop.first().locator('.system-name')
  for (const action of [button(table, /审核轮次/), button(desktop.first(), '快览'), button(desktop.first(), '去整改'), button(desktop.first(), '查看报告'), name]) {
    await action.hover()
    assert.equal(await action.evaluate(el => getComputedStyle(el).textDecorationLine), 'none')
  }
  await checkListFrame(table)
  assert.equal(await table.evaluate(el => getComputedStyle(el.tHead).position), 'sticky')
  assert.equal(await table.evaluate(el => getComputedStyle(el.parentElement).overflowX), 'auto')
  assert.notEqual(await desktop.first().evaluate(row => getComputedStyle(row).backgroundColor), 'rgba(0, 0, 0, 0)')
  await saveScreen(page, output, 'register-rounded')
  await page.mouse.move(0, 0)

  // 宽表只允许表格区域自身滚动，缩放或切换到手机后仍应保持当前结果。
  for (const [width, height, font] of [
    [1920, 1080, 16], [1440, 900, 16], [1280, 720, 16], [1024, 768, 20], [844, 390, 16], [768, 1024, 16],
  ]) {
    await checkLayout(width, height, font)
    await checkActions(desktop.first())
    await status.selectOption('passed')
    assert.deepEqual(await visibleIds(desktop), [43])
    await checkActions(desktop.first(), false)
    await status.selectOption('all')
    await next.press('Enter')
    assert.equal(await summaryText(), '共105个系统通过1未通过103未知1')
    assert.equal((await visibleIds(desktop))[0], 21)
    await previous.press('Home')
    assert.equal((await visibleIds(desktop))[0], 1)
  }
  await next.press('End')
  assert.deepEqual(await visibleIds(desktop), [101, 102, 103, 104, 105])
  assert.equal(await next.getAttribute('aria-disabled'), 'true')
  assert.equal((await desktop.last().locator('td').nth(4).innerText()).trim(), '—')
  for (const size of [100, 50, 10]) {
    await pageSize.selectOption(String(size))
    assert.equal(await desktop.count(), size)
    assert.equal((await visibleIds(desktop))[0], 1)
  }
  await next.click()
  for (const [width, height, font] of [[390, 844, 16], [375, 760, 20]]) {
    await checkLayout(width, height, font)
    assert.equal(await mobile.count(), 10)
    await checkActions(mobile.first())
    const mobileName = mobile.first().locator('.system-name')
    await mobileName.hover()
    assert.equal(await mobileName.evaluate(el => getComputedStyle(el).textDecorationLine), 'none')
    assert.equal((await visibleIds(mobile))[0], 11)
    assert.equal(await desktop.count(), 0)
    await next.click()
    assert.equal((await visibleIds(mobile))[0], 21)
    await previous.click()
    assert.equal((await visibleIds(mobile))[0], 11)
    assert.ok(await mobile.first().getByRole('button').evaluateAll(nodes => nodes.every(el => el.offsetHeight >= 44)))
  }
  await main.getByRole('combobox', { name: '系统排序' }).selectOption('score-desc')
  assert.equal((await visibleIds(mobile))[0], 80)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  assert.equal((await visibleIds(desktop))[0], 80)
  await reset.click()
  await pageSize.selectOption('20')

  const score = button(table, '整体均分')
  await score.press('Enter')
  assert.equal((await visibleIds(desktop))[0], 40)
  assert.equal((await desktop.first().locator('td').nth(4).innerText()).trim(), '0.0')
  await score.press('Enter')
  assert.equal((await visibleIds(desktop))[0], 80)
  assert.equal(await table.getByRole('columnheader', { name: '整体均分' }).getAttribute('aria-sort'), 'descending')
  await next.press('End')
  assert.equal((await visibleIds(desktop)).at(-1), 105)
  await score.click()
  assert.equal((await visibleIds(desktop))[0], 1)
  const rounds = button(table, '审核轮次')
  await rounds.click()
  assert.equal((await visibleIds(desktop))[0], 104)
  await rounds.click()
  assert.equal((await visibleIds(desktop))[0], 105)
  await reset.click()
  await button(table, '最近审核时间').click()
  await next.press('End')
  assert.deepEqual((await visibleIds(desktop)).slice(-2), [104, 105])
  await reset.click()

  await domain.selectOption('S')
  assert.deepEqual(await visibleIds(desktop), [6, 43, 90])
  await type.selectOption('OS纳管')
  assert.deepEqual(await visibleIds(desktop), [6, 43])
  await status.selectOption('failed')
  assert.deepEqual(await visibleIds(desktop), [6])
  await search.fill('不存在的系统')
  await main.getByText('没有匹配的系统').waitFor()
  assert.equal(await summaryText(), '共0个系统通过0未通过0')
  assert.equal(await pagination.count(), 0)
  await button(main, '清除搜索词').click()
  assert.equal(await search.evaluate(el => el === document.activeElement), true)
  assert.deepEqual(await visibleIds(desktop), [6])
  await reset.click()

  await status.selectOption('failed')
  await search.fill('巡检系统0')
  await next.click()
  const before = await visibleIds(desktop)
  pause()
  fail = true
  await refresh.press('Enter')
  await loading()
  assert.equal(await refresh.getAttribute('aria-disabled'), 'true')
  assert.ok(await refresh.evaluate(el => el === document.activeElement))
  const requests = calls.length
  await refresh.press('Space')
  assert.equal(calls.length, requests)
  release()
  await main.getByRole('alert').filter({ hasText: '登记簿暂不可用' }).waitFor()
  assert.equal(await main.locator('tbody tr, article').count(), 0)
  assert.equal(await pagination.count(), 0)
  assert.equal(await main.getByText('还没有系统').count(), 0)
  await saveScreen(page, output, 'register-error')
  fail = false
  await button(main, '重试').click()
  await desktop.first().waitFor()
  assert.deepEqual(await visibleIds(desktop), before)
  assert.equal(await status.inputValue(), 'failed')
  assert.equal(await search.inputValue(), '巡检系统0')
  assert.match(await pagination.innerText(), /第 2 \/ 5 页/)
  await reset.click()

  await next.press('End')
  systems = systems.slice(0, 33)
  await refresh.click()
  await pagination.getByText(/第 2 \/ 2 页/).waitFor()
  assert.equal(await desktop.count(), 13)
  assert.equal((await visibleIds(desktop))[0], 21)
  systems = []
  await refresh.click()
  await main.getByText('还没有系统').waitFor()
  assert.equal(await main.getByText('没有匹配的系统').count(), 0)
  assert.equal(await pagination.count(), 0)
  assert.equal(await main.getByRole('alert').count(), 0)
  await saveScreen(page, output, 'register-empty')
  assert.deepEqual([...new Set(calls.map(call => call.path))].sort(), ['/api/auth/session', '/api/review-tasks', '/api/systems'])
  assert.deepEqual(unexpected, [])
}
