// 每个已登录工作区持有一个实例。记录由子视图在卸载前写回，不保留正文和文件路径。
export function createReaderPositions(limit = 100) {
  const entries = new Map()
  return {
    forView(runId, itemId, kind, row, mode) {
      const key = JSON.stringify([String(runId), String(itemId), kind, row.id, row.evidence_run_id, mode])
      const state = entries.get(key) || {}
      entries.delete(key)
      entries.set(key, state)
      if (entries.size > limit) entries.delete(entries.keys().next().value)
      return state
    },
    clear() { entries.clear() },
  }
}

// 预览接口只返回命中页与定位坐标，没有 PDF 插件内部滚动或实际总页数。
export function nativePosition(matches, saved) {
  const exact = matches.findIndex(hit => hit.page === saved.page && hit.x === saved.x && hit.y === saved.y)
  const explicitPage = Number.isSafeInteger(saved.page) && saved.page > 0 && saved.x == null
  const match = explicitPage || !matches.length ? -1 : Math.max(0, exact)
  return {
    match,
    page: explicitPage ? saved.page : matches[match]?.page || 1,
    zoom: saved.zoom || (match >= 0 ? '125' : 'fit'),
  }
}

export function nativeFragment({ match, page, zoom }, matches) {
  const hit = matches[match]
  if (zoom === 'fit') return '#page=' + page + '&view=FitH'
  return '#page=' + page + '&zoom=' + zoom + (hit ? ',' + hit.x + ',' + hit.y : '')
}

// 记录靠近可视区顶部的段落，字号或栏宽变化后仍尽量对齐同一段。
export function captureReading(pane) {
  const blocks = pane.children
  const top = pane.getBoundingClientRect().top
  let start = 0
  let end = blocks.length
  while (start < end) {
    const mid = (start + end) >> 1
    if (blocks[mid].getBoundingClientRect().bottom <= top) start = mid + 1
    else end = mid
  }
  const block = blocks[start]?.getBoundingClientRect()
  return {
    top: pane.scrollTop,
    block: start,
    offset: block ? (top - block.top) / Math.max(1, block.height) : 0,
  }
}

export function restoreReading(pane, saved) {
  if (!pane || saved.top == null) return
  const block = pane.children[saved.block]?.getBoundingClientRect()
  pane.scrollTop = saved.top && block
    ? pane.scrollTop + block.top - pane.getBoundingClientRect().top + saved.offset * block.height
    : saved.top
}
