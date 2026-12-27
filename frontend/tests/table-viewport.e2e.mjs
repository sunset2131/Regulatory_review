import assert from 'node:assert/strict'
import { buildBook, buildReviewSample, button, checkIdleFields, mockWorkspace, saveScreen } from './review-fixture.mjs'

// 表格与分页占满工作区剩余空间，表行保持正常行高。
async function checkFrame(table, paged = true) {
  const layout = await table.evaluate(node => {
    const main = node.closest('#workspace')
    const frame = node.closest('[data-slot="card"]')
    const box = frame.getBoundingClientRect()
    const pager = frame.querySelector('[data-slot="pagination"]')
    const pane = node.parentElement
    const body = main.getBoundingClientRect()
    const padding = getComputedStyle(main.firstElementChild)
    return {
      left: box.left - body.left - parseFloat(padding.paddingLeft),
      right: body.right - box.right - parseFloat(padding.paddingRight),
      bottom: body.bottom - box.bottom - parseFloat(padding.paddingBottom),
      footer: pager ? box.bottom - pager.parentElement.getBoundingClientRect().bottom : null,
      gutter: (pager?.parentElement.getBoundingClientRect().top ?? box.bottom) - pane.getBoundingClientRect().bottom,
      outer: main.scrollHeight - main.clientHeight,
      pane: pane.scrollHeight - pane.clientHeight,
      row: node.tBodies[0].rows[0].getBoundingClientRect().height,
    }
  })
  for (const key of paged ? ['left', 'right', 'bottom', 'gutter', 'outer'] : ['left', 'right', 'gutter']) {
    assert.ok(Math.abs(layout[key]) <= 2, key + JSON.stringify(layout))
  }
  if (paged) {
    assert.ok(layout.footer <= 2 && layout.footer != null)
    assert.ok(layout.row < 100)
    assert.equal(layout.pane, 0)
  } else {
    assert.ok(layout.outer > 0, '工作量表应该跟随整页滚动')
    assert.ok(layout.pane <= 1, '明细不再设置内部纵向滚动')
    const end = await table.evaluate(node => {
      const main = node.closest('#workspace')
      main.scrollTop = main.scrollHeight
      const gap = main.getBoundingClientRect().bottom - node.tFoot.getBoundingClientRect().bottom
      const result = { gap, outer: main.scrollTop, inner: node.parentElement.scrollTop }
      main.scrollTop = 0
      return result
    })
    assert.ok(end.outer > 0 && end.inner === 0 && end.gap >= -1 && end.gap <= 40, JSON.stringify(end))
  }
}

export default async function tableViewport(page, prefix, output) {
  const book = buildBook().slice(0, 4)
  for (const item of book) item.updated_at = '2026-12-12T09:30:00'
  book[0].phone = ''
  book[2].phone = book[1].phone
  const systems = buildReviewSample()
  const { unexpected } = await mockWorkspace(page, { book, systems })
  const main = page.locator('#workspace')
  const table = main.getByRole('table')
  const toolbar = main.locator('.table-toolbar')
  let registerControls
  for (const [name, shot] of [['系统登记簿', 'register'], ['材料域审核', 'progress'], ['负责人列表', 'contacts'], ['纳管工作量', 'workload']]) {
    await page.setViewportSize({ width: 2280, height: 1160 })
    if (shot === 'progress') await main.getByRole('tab', { name }).click()
    else await button(page, new RegExp(name)).click()
    await table.locator('tbody tr').first().waitFor()
    await page.mouse.move(0, 0)
    await checkFrame(table, shot !== 'workload')
    if (shot === 'register' || shot === 'progress') {
      const controls = await toolbar.evaluate(node => [...node.querySelectorAll('.system-filters :is([data-slot="input-group"],select,button)')]
        .filter(el => el.offsetWidth > 0).map(el => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return [x, y, width, height]
        }))
      assert.equal(controls.length, 6)
      assert.equal(new Set(controls.map(box => box[1])).size, 1)
      if (shot === 'register') registerControls = controls
      else assert.deepEqual(controls, registerControls, '登记簿和材料域审核的工具栏尺寸及位置应一致')
      const summary = (await toolbar.getByRole('status', { name: '筛选结果' }).innerText()).replace(/\s/g, '')
      assert.equal(summary, '共7个系统通过3未通过4' + (shot === 'progress' ? '最近任务处理失败1个系统' : ''))
    }
    if (shot === 'contacts') {
      const positions = await toolbar.evaluate(node => [...node.querySelectorAll('button')].map(button => {
        const { left, right } = button.getBoundingClientRect()
        return { text: button.innerText.trim(), left, right }
      }))
      const find = title => positions.find(item => item.text === title)
      assert.ok(find('全部').left - find('刷新').right < 24)
      assert.ok(find('新增负责人').left - find('历史待核对').right < 16)
      assert.equal(await table.getByText('—', { exact: true }).count(), 1)
      await checkIdleFields(toolbar.locator('[data-slot="input-group"]'))
    }
    if (shot === 'workload') {
      assert.equal(await main.getByText('纳管工作量', { exact: true }).count(), 0)
      assert.equal(await main.getByText(/查看 OS 纳管与中间件纳管/).count(), 0)
      await main.getByRole('tab', { name: '中间件纳管' }).click()
      await table.getByText('自动化与脚本编写', { exact: true }).first().waitFor()
      await checkFrame(table, false)
      await checkIdleFields(main.locator('[data-slot="tabs-content"]:visible :is(select,input[type=number])'))
      await table.evaluate(node => { node.parentElement.scrollTop = 0 })
    }
    await page.setViewportSize({ width: 1536, height: 960 })
    await saveScreen(page, output, 'full-' + shot)
    if (shot === 'contacts') {
      for (const [width, height, font] of [[1024, 768, 16], [375, 812, 16], [375, 620, 20]]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(n => { document.documentElement.style.fontSize = n + 'px' }, font)
        assert.ok(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        await button(main, '新增负责人').scrollIntoViewIfNeeded()
        await main.getByRole('navigation', { name: '负责人分页' }).scrollIntoViewIfNeeded()
        if (width === 375 && font === 16) await saveScreen(page, output, 'full-contacts-mobile')
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = '' })
    }
  }
  assert.deepEqual(unexpected, [])
}
