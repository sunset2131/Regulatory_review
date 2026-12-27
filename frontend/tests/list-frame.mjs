import assert from 'node:assert/strict'

// 表头、滚动区和分页是一张卡片。筛选区和逐行高亮不能各自占据表格的圆角。
export async function checkListFrame(table) {
  const result = await table.evaluate(el => {
    const frame = el.closest('[data-slot="card"]')
    const pane = el.parentElement
    const dialog = el.closest('[role="dialog"]')
    if (dialog && (dialog.offsetWidth < innerWidth - 44 || dialog.offsetHeight < innerHeight - 44)) {
      return '表格弹窗未铺满可用区域'
    }
    const pager = frame?.querySelector('[data-slot="pagination"]')
    const toolbar = frame?.parentElement.querySelector('.table-toolbar')
    if (!frame || !pager || !toolbar) return '缺少表格外框、分页或筛选区'
    if (frame.contains(toolbar) || toolbar.getBoundingClientRect().bottom >= frame.getBoundingClientRect().top) return '筛选区应在外框上方'
    if (pane.contains(pager) || pager.getBoundingClientRect().top < pane.getBoundingClientRect().bottom) return '分页应在滚动区下方'
    const style = getComputedStyle(frame)
    if (!['clip', 'hidden'].includes(style.overflow) || !parseFloat(style.borderWidth)) return '外框没有包住内容'
    const corners = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius']
    if (corners.some(key => parseFloat(style[key]) < 10)) return '外框的四个圆角不完整'
    if (getComputedStyle(pane).borderWidth !== '0px' || pane.querySelector('.table-scroll')) return '重复边框或滚动区'
    const head = el.tHead.rows[0]
    if (getComputedStyle(head.cells[0]).backgroundColor !== getComputedStyle(pager.parentElement).backgroundColor) return '表头和页脚底色不一致'
    if ([head, el.tBodies[0].rows[0]].some(row =>
      [row.firstElementChild, row.lastElementChild].some(cell => corners.some(key => parseFloat(getComputedStyle(cell)[key]))))) {
      return '表头和行应连续铺满'
    }
    return null
  })
  assert.equal(result, null)
}
