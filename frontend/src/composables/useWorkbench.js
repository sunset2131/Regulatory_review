import { computed, nextTick, ref, watch } from 'vue'
import { workbenchSizes, workbenchSystems } from '../components/overview/workbench'
import { nearestSystemId } from '../lib/systemSequence'

// 同一系统可能同时出现在待整改、最近审核和任务中，返回时保留具体入口。
export function useWorkbench(systems, workspace) {
  const page = ref({ attention: 1, recent: 1 })
  const groups = computed(() => workbenchSystems(systems.value))
  const selected = ref(null)
  const currentGroup = computed(() => selected.value ?? (groups.value.attention.length ? 'attention' : 'recent'))
  let anchor = null

  function choose(group) {
    if (Object.hasOwn(workbenchSizes, group)) selected.value = group
  }

  function turn(group, index) {
    if (!Object.hasOwn(workbenchSizes, group) || !Number.isInteger(index)) return
    const pages = Math.ceil(groups.value[group].length / workbenchSizes[group])
    page.value[group] = Math.max(1, Math.min(index, pages))
  }
  watch(groups, () => {
    for (const key of Object.keys(workbenchSizes)) turn(key, page.value[key])
  })

  const lists = computed(() => Object.fromEntries(Object.entries(workbenchSizes).map(([group, size]) => {
    const ordered = groups.value[group]
    const offset = (page.value[group] - 1) * size
    return [group, { ordered, size, page: page.value[group], count: Math.ceil(ordered.length / size), rows: ordered.slice(offset, offset + size) }]
  })))

  function mark(group, id, action = 'open', domain = '') {
    anchor = { group, id, action, domain }
  }

  function snapshot() {
    return { ...page.value, selected: selected.value, anchor }
  }

  function restore(state, origin) {
    if (!state) return
    for (const key of Object.keys(workbenchSizes)) turn(key, state[key])
    selected.value = state.selected ?? null
    anchor = state.anchor
    if (!origin || !anchor) return
    const { group, id, action, domain } = anchor
    let selector
    if (group === 'tasks') {
      selector = '[data-task-report="' + id + '"]'
    } else if (Object.hasOwn(workbenchSizes, group)) {
      const list = groups.value[group]
      const target = nearestSystemId(origin.ids, origin.id, list)
      const position = list.findIndex(system => system.id === target)
      if (position >= 0) {
        choose(group)
        turn(group, Math.floor(position / workbenchSizes[group]) + 1)
      } else selected.value = null
      selector = '[data-workbench="' + group + '"] [data-entry="' + target + '"]'
    }
    nextTick(() => {
      const main = workspace.value
      if (!main || !selector) return
      const row = main.querySelector(selector)
      const match = [...(row?.querySelectorAll('[data-action]') || [])]
        .find(el => el.dataset.action === action && (!domain || el.dataset.domain === domain))
      const target = match || row?.querySelector('[data-action="open"]') || row?.querySelector('button') || row
        || main.querySelector('[data-workbench="' + group + '"] button')
        || main.querySelector('[role="tab"][aria-selected="true"]')
      if (!target) return
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    })
  }

  return { lists, currentGroup, choose, mark, turn, snapshot, restore }
}
