// 浏览器仅持有工作区标记和索引。页面位置、搜索词、轮次与筛选结果都只在本次登录的内存中。
export function createWorkspaceHistory(browser, { snapshot, restore, allowLeave, fallback }) {
  const { history, location } = browser
  const workspace = String(Date.now()) + '-' + String(performance.now())
  const entries = new Map()
  let index = 0
  let currentUrl = location.href
  let resuming = false
  let returning = false

  function remember() {
    entries.set(index, snapshot())
    // 只保留最近访问的一段记录，避免大型筛选结果长期占用内存。
    if (entries.size > 80) {
      const farthest = [...entries.keys()].sort((a, b) => Math.abs(b - index) - Math.abs(a - index))[0]
      entries.delete(farthest)
    }
  }

  function write(url, replace) {
    const state = { workspaceNavigation: { workspace, index } }
    if (replace) history.replaceState(state, '', url)
    else history.pushState(state, '', url)
    currentUrl = location.href
  }

  function push(url) {
    remember()
    index++
    for (const key of entries.keys()) if (key >= index) entries.delete(key)
    write(url, false)
  }

  function backTo(nav, targetIndex = index - 1) {
    if (returning || resuming) return true
    if (!Number.isInteger(targetIndex) || targetIndex >= index || entries.get(targetIndex)?.nav !== nav) return false
    returning = true
    history.go(targetIndex - index)
    return true
  }

  function handleLocationChange(event) {
    returning = false
    const marker = event.state?.workspaceNavigation
    const known = marker?.workspace === workspace && Number.isInteger(marker.index)
    if (resuming && known && marker.index === index && location.href === currentUrl) {
      resuming = false
      return
    }
    resuming = false
    const target = (known && entries.get(marker.index)) || fallback()
    if (!allowLeave(target)) {
      if (known && marker.index !== index) {
        resuming = true
        history.go(index - marker.index)
      } else {
        write(currentUrl, false)
      }
      return
    }
    remember()
    const from = entries.get(index)
    if (!known) entries.clear()
    index = known ? marker.index : 0
    currentUrl = location.href
    if (!known) write(currentUrl, true)
    restore(target, from, index)
  }

  function start() {
    write(currentUrl, true)
    browser.addEventListener('popstate', handleLocationChange)
  }

  function stop() {
    browser.removeEventListener('popstate', handleLocationChange)
    entries.clear()
  }

  return {
    start, stop, push, backTo,
    get index() { return index },
    get pending() { return resuming || returning },
  }
}
