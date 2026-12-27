import { nextTick, reactive, shallowRef } from 'vue'
import { nearestSystemId } from '../lib/systemSequence.js'

const initial = () => ({
  keyword: '', domain: 'all', status: 'all', task: 'all',
  page: 1, pageSize: 20, expanded: [],
})

// 仅保存登录会话内的查询与定位信息。返回时用最新系统数据重算顺序和所在页。
export function useMilestoneNavigation(workspace) {
  const state = reactive(initial())
  const pending = shallowRef(null)
  let anchor = null

  function change(patch) {
    Object.assign(state, { page: 1 }, patch)
    anchor = null
    pending.value = null
  }

  function reset() {
    change({ ...initial(), pageSize: state.pageSize })
  }

  function toggle(id) {
    state.expanded = state.expanded.includes(id)
      ? state.expanded.filter(other => other !== id)
      : [...state.expanded, id]
  }

  function mark(id, action, domain = '') {
    anchor = { id, action, domain }
  }

  function snapshot() {
    return { ...state, expanded: [...state.expanded], anchor }
  }

  function restore(extra, origin) {
    const { anchor: previous, ...saved } = extra || {}
    Object.assign(state, initial(), saved)
    anchor = previous || null
    pending.value = origin && anchor ? { origin, anchor } : null
  }

  async function locate(ordered) {
    const request = pending.value
    if (!request) return
    const { origin, anchor: saved } = request
    const id = nearestSystemId(origin.ids, origin.id, ordered)
    const index = ordered.findIndex(system => system.id === id)
    if (index >= 0) state.page = Math.floor(index / state.pageSize) + 1
    await nextTick()
    if (pending.value !== request) return
    pending.value = null
    const main = workspace.value
    if (!main) return
    const buttons = [...main.querySelectorAll('[data-progress-id]')]
      .filter(element => element.dataset.progressId === String(id) && element.getClientRects().length)
    const exact = saved.id === id && buttons.find(element => element.dataset.action === saved.action
      && (element.dataset.domain || '') === saved.domain)
    const target = exact || buttons.find(element => element.dataset.action === 'history')
      || main.querySelector('[data-progress-search]')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }

  return { state, pending, change, reset, toggle, mark, snapshot, restore, locate }
}
