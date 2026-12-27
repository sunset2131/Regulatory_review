import assert from 'node:assert/strict'
import {
  DEFAULT_MIDDLEWARE_PARAMS, DEFAULT_OS_HOST_COUNT, calculateMiddlewareWorkload, calculateOsWorkload, formatWorkload,
} from '../src/lib/workload.js'
import { button, mockWorkspace, saveScreen } from './review-fixture.mjs'

export default async function workload(page, _prefix, output) {
  const { unexpected } = await mockWorkspace(page)
  await button(page, '纳管工作量').click()
  const tabs = page.getByRole('tablist', { name: '纳管工作量分类' })
  const os = tabs.getByRole('tab', { name: 'OS纳管' })
  const mw = tabs.getByRole('tab', { name: '中间件纳管' })
  const panel = page.getByRole('tabpanel')
  const card = page.locator('[data-slot="card"]').filter({ has: tabs })
  const host = panel.getByRole('spinbutton', { name: '主机数（X）' })
  const grade = panel.getByRole('combobox', { name: '中间件等级' })
  const count = panel.getByRole('spinbutton', { name: '中间件数量（个/套）' })
  const projects = panel.getByRole('spinbutton', { name: '工程数量（每月）' })
  const internet = panel.getByRole('radiogroup', { name: '重保是否涉及互联网' })
  const yes = internet.getByRole('radio', { name: '是' })
  const no = internet.getByRole('radio', { name: '否' })

  async function verifyTotal(amount, unit) {
    const formatted = formatWorkload(amount)
    await card.locator('[data-slot="badge"]').getByText('合计：' + formatted + ' ' + unit, { exact: true }).waitFor()
    await panel.locator('[data-slot="table-footer"]').getByText(formatted, { exact: true }).last().waitFor()
  }
  const osTotal = value => verifyTotal(calculateOsWorkload(value).total, '年/人天')
  const mwTotal = changes => verifyTotal(calculateMiddlewareWorkload({ ...DEFAULT_MIDDLEWARE_PARAMS, ...changes }).totals.summary, '人天')

  async function verifyAlignment() {
    const fields = await panel.evaluate(node => {
      const grade = node.querySelector('#mw-grade-select')
      const row = grade.closest('[data-slot="field"]').parentElement
      return [...row.children].map(field => {
        const label = field.firstElementChild.getBoundingClientRect()
        const control = field.querySelector('select, input, [role="radiogroup"]') || field.lastElementChild
        const { top, height } = control.getBoundingClientRect()
        return { label: label.top, top, height, gap: top - label.bottom }
      })
    })
    assert.ok(fields.length >= 4)
    for (const field of fields) {
      assert.ok(Math.abs(field.gap - fields[0].gap) < 1, '标签到控件的间距应一致')
      if (field.label === fields[0].label) {
        assert.ok(Math.abs(field.top - fields[0].top) < 1, '同排参数控件应顶部对齐')
        assert.equal(field.height, fields[0].height)
      }
    }
  }

  async function verifyInvalid(input, values) {
    for (const [value, message] of values) {
      await input.fill(value)
      await panel.getByRole('alert').filter({ hasText: message }).waitFor()
      assert.equal(await input.getAttribute('aria-invalid'), 'true')
      assert.ok(await input.getAttribute('aria-describedby'))
      assert.equal(await panel.getByRole('table').count(), 0)
      assert.equal(await card.locator('[data-slot="badge"]').filter({ hasText: '合计' }).count(), 0)
      assert.equal(await panel.getByText('工作量测算合计（人天）').count(), 0)
    }
  }

  async function verifyTable(name, narrow = false) {
    const table = panel.getByRole('table', { name, exact: true })
    assert.equal(await panel.getByRole('button', { name: /展开明细|收起明细/ }).count(), 0)
    assert.ok(await table.isVisible())
    assert.equal(await table.getAttribute('data-slot'), 'table')
    assert.equal(await panel.locator('[data-slot="table-container"]').count(), 1)
    assert.equal(await panel.locator('.table-scroll .table-scroll').count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (narrow) {
      const moved = await panel.locator('[data-slot="table-container"]').evaluate(el => {
        el.scrollLeft = 120
        const left = el.scrollLeft
        el.scrollLeft = 0
        return left
      })
      assert.ok(moved > 0, '窄屏仅明细表横向滚动')
    }
  }

  assert.equal(await os.getAttribute('data-slot'), 'tabs-trigger')
  assert.equal(await os.getAttribute('aria-selected'), 'true')
  assert.equal(await host.getAttribute('data-slot'), 'input-group-control')
  assert.equal(await host.inputValue(), String(DEFAULT_OS_HOST_COUNT))
  await card.getByText(/离开本页后重置/).waitFor()
  await osTotal(DEFAULT_OS_HOST_COUNT)
  await verifyTable('OS纳管工作量明细')
  await saveScreen(page, output, 'workload-os')
  await host.fill('0')
  await osTotal(0)
  assert.equal(await panel.locator('tfoot [aria-label="下降"]').count(), 1)
  await verifyInvalid(host, [['', '请填写主机数'], ['-1', '非负整数'], ['1.5', '非负整数'], ['9007199254740992', '过大'],
    ['2.0000000000000001', '非负整数'], ['-1e-400', '非负整数'], ['9007199254740990.5', '非负整数']])
  await host.fill('100')
  await osTotal(100)
  assert.equal(await panel.getByRole('alert').count(), 0)
  await host.fill('101')
  await osTotal(101)
  await panel.getByRole('alert').filter({ hasText: '超过 100 台' }).waitFor()
  await host.fill('150')
  await osTotal(150)
  assert.equal(await panel.locator('tfoot [aria-label="上升"]').count(), 1)
  await os.focus()
  await page.keyboard.press('ArrowRight')
  await grade.waitFor()
  assert.equal(await mw.getAttribute('aria-selected'), 'true')
  assert.equal(await grade.getAttribute('data-slot'), 'native-select')
  assert.equal(await count.getAttribute('data-slot'), 'input')
  assert.equal(await no.getAttribute('data-slot'), 'radio-group-item')
  assert.equal(await no.isChecked(), true)
  await verifyAlignment()
  await mwTotal({})
  await verifyTable('中间件纳管工作量明细')
  await saveScreen(page, output, 'workload-middleware')
  await grade.selectOption('B')
  await mwTotal({ grade: 'B' })
  await verifyInvalid(count, [['', '请填写中间件数量'], ['-1', '非负整数'], ['1.5', '非负整数']])
  await projects.fill('')
  await verifyAlignment()
  await count.fill('0')
  assert.equal(await panel.getByRole('table').count(), 0)
  assert.equal(await panel.getByRole('alert').count(), 1)
  await verifyInvalid(projects, [['', '请填写每月工程数量'], ['-3', '非负整数'], ['1.5', '非负整数']])
  await projects.fill('0')
  await mwTotal({ grade: 'B', middlewareCount: 0, monthlyProjects: 0 })
  await verifyTable('中间件纳管工作量明细')
  await count.fill('15')
  await projects.fill('8')
  const edited = { grade: 'B', middlewareCount: 15, monthlyProjects: 8 }
  await yes.click()
  assert.equal(await yes.isChecked(), true)
  await mwTotal({ ...edited, protectionInvolvesInternet: true })
  await no.click()
  assert.equal(await no.isChecked(), true)
  await mwTotal(edited)
  await grade.selectOption('C')
  await mwTotal({ ...edited, grade: 'C' })
  assert.equal(await panel.locator('tfoot [aria-label="下降"], tfoot [aria-label="上升"]').count(), 0)
  await saveScreen(page, output, 'workload-desktop')

  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await verifyAlignment()
  await page.setViewportSize({ width: 375, height: 812 })
  await verifyAlignment()
  await verifyTable('中间件纳管工作量明细', true)
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize({ width: 390, height: 844 })
  await verifyTable('中间件纳管工作量明细', true)
  await saveScreen(page, output, 'workload-mobile')
  await button(panel, '恢复默认参数').click()
  await mwTotal({})
  assert.equal(await grade.inputValue(), DEFAULT_MIDDLEWARE_PARAMS.grade)
  assert.equal(await projects.inputValue(), String(DEFAULT_MIDDLEWARE_PARAMS.monthlyProjects))
  assert.equal(await count.inputValue(), String(DEFAULT_MIDDLEWARE_PARAMS.middlewareCount))
  assert.equal(await no.isChecked(), true)
  await os.click()
  assert.equal(await host.inputValue(), '150')
  await verifyTable('OS纳管工作量明细', true)
  await button(panel, '恢复默认').click()
  await osTotal(DEFAULT_OS_HOST_COUNT)
  assert.equal(await button(panel, '恢复默认').count(), 0)
  await saveScreen(page, output, 'workload-os-mobile')
  await verifyTable('OS纳管工作量明细', true)
  await host.fill('99')
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page, /系统登记簿/).click()
  await button(page, '纳管工作量').click()
  assert.equal(await host.inputValue(), String(DEFAULT_OS_HOST_COUNT))
  await verifyTable('OS纳管工作量明细')
  await mw.click()
  await verifyTable('中间件纳管工作量明细')
  await verifyAlignment()
  assert.deepEqual(unexpected, [])
}
