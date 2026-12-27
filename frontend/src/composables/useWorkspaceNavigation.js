import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { settingsGroupKey } from './useSettings'
import { createWorkspaceHistory } from '../lib/workspaceHistory'
import { nearestSystemId, systemIds, systemPosition } from '../lib/systemSequence'

export const isRegisterView = key => key === 'systems' || key === 'milestones'
const isSettings = () => /\/settings\/?$/.test(location.pathname)
const currentGroup = () => settingsGroupKey(new URLSearchParams(location.search).get('group'))

// 首个工作区条目后退可能直接离站，不经过 popstate。仅草稿存续期间请求浏览器确认。
export function useBeforeUnloadGuard(hasChanges) {
  function protect(event) {
    event.preventDefault()
    event.returnValue = ''
  }
  watch(hasChanges, (dirty, _, cleanup) => {
    if (!dirty) return
    window.addEventListener('beforeunload', protect)
    cleanup(() => window.removeEventListener('beforeunload', protect))
  }, { immediate: true, flush: 'sync' })
}

// 详情只占一个浏览历史位置。切换系统或轮次更新当前选择，返回时重算目标所在页。
export function useWorkspaceNavigation({
  workspace, systems, systemId, register, readDetail, loadDetail, resetDetail,
  closeOverlay, blocked, notify, extraSnapshot, restoreExtra,
}) {
  const base = isSettings() ? location.pathname.replace(/settings\/?$/, '') : location.pathname
  const activeNav = ref(isSettings() ? 'settings' : 'overview')
  const navOpen = ref(false)
  const settingsGroup = ref(currentGroup())
  const settingsDirty = ref(false)
  const settingsPending = ref(false)
  const registerTarget = ref(null)
  const sequence = ref(null)
  const sourceNav = computed(() => sequence.value?.source || 'systems')
  const position = computed(() => systemPosition(sequence.value?.ids || [], systemId.value, systems.value))
  let lastNonSettings = 'overview'
  let settingsOrigin = null
  let resumeScroll = null
  let navigationEpoch = 0

  function settingsUrl(group) {
    const url = new URL(location.origin)
    url.pathname = base.replace(/\/?$/, '/') + 'settings'
    if (group !== 'review_ai') url.searchParams.set('group', group)
    return url
  }

  function allowSettingsNavigation() {
    return !settingsPending.value && (!settingsDirty.value || window.confirm('此分组有未保存的修改。要放弃草稿并离开吗？'))
  }

  function snapshot() {
    const nav = activeNav.value
    return {
      nav, scroll: workspace.value?.scrollTop || 0,
      group: settingsGroup.value, lastNonSettings, settingsOrigin,
      register: nav === 'systems' ? { ...register.state.value } : null,
      detail: nav === 'system' && sequence.value ? { ...sequence.value, ...readDetail() } : null,
      extra: extraSnapshot?.(nav),
    }
  }

  const history = createWorkspaceHistory(window, {
    snapshot,
    fallback: () => ({ nav: isSettings() ? 'settings' : 'overview', group: currentGroup() }),
    allowLeave(target) {
      if (closeOverlay() || blocked()) return false
      if (activeNav.value === 'settings' && (target.nav !== 'settings' || target.group !== settingsGroup.value)) {
        return allowSettingsNavigation()
      }
      return true
    },
    restore(target, from, index) {
      lastNonSettings = target.lastNonSettings || 'overview'
      settingsOrigin = target.settingsOrigin ?? null
      settingsDirty.value = false
      if (target.group) settingsGroup.value = target.group
      if (target.register) register.restore(target.register)
      if (target.nav === 'system' && target.detail) {
        activate(target.detail)
      } else {
        const origin = from.detail?.sourceIndex === index ? from.detail : null
        showPage(target.nav, origin, target.scroll)
        restoreExtra?.(target, origin)
      }
    },
  })

  function selectSettingsGroup(group) {
    if (history.pending || group === settingsGroup.value || !allowSettingsNavigation()) return
    history.push(settingsUrl(group))
    settingsDirty.value = false
    settingsGroup.value = group
  }

  function showPage(key, origin, scroll = 0) {
    navigationEpoch++
    navOpen.value = false
    if (key !== 'system' && activeNav.value === 'system') resetDetail()
    registerTarget.value = null
    resumeScroll = scroll
    if (key === 'systems' && origin) {
      const target = nearestSystemId(origin.ids, origin.id, register.ordered.value)
      if (target && register.locate(target)) registerTarget.value = target
      if (target !== origin.id) notify('系统列表已更新，原系统已移除或不再符合筛选条件。')
    }
    activeNav.value = key
  }

  function navigateTo(key) {
    if (history.pending) return false
    const previous = activeNav.value
    navOpen.value = false
    if (key === previous) return true
    if (previous === 'settings' && !allowSettingsNavigation()) return false
    if (key === 'settings') {
      lastNonSettings = previous
      settingsOrigin = history.index
    }
    history.push(key === 'settings' ? settingsUrl(settingsGroup.value) : base)
    settingsDirty.value = false
    showPage(key, previous === 'system' && sourceNav.value === key ? sequence.value : null)
    return true
  }

  function goBack() {
    const source = activeNav.value === 'settings' ? lastNonSettings : sourceNav.value
    if (history.backTo(source, activeNav.value === 'settings' ? settingsOrigin : sequence.value?.sourceIndex)) return
    handleNav(source)
  }

  function handleNav(key) {
    if (key === 'system') {
      if (systemId.value && activeNav.value !== 'system') enterSystem(systemId.value)
    } else navigateTo(key)
  }

  async function activate(target) {
    const id = nearestSystemId(target.ids, target.id, systems.value)
    if (!id) {
      notify('原系统不在当前列表中，请刷新列表后重试。')
      showPage(target.source, target)
      return false
    }
    if (id !== target.id) notify('原系统已移除，已定位相邻系统。')
    sequence.value = { id, ids: target.ids, source: target.source, sourceIndex: target.sourceIndex }
    showPage('system')
    const epoch = navigationEpoch
    const current = () => epoch === navigationEpoch && activeNav.value === 'system' && id === systemId.value
    await loadDetail(id, id === target.id ? target : {}, current)
    return current()
  }

  async function enterSystem(id, options = {}) {
    if (!id || history.pending) return false
    const current = activeNav.value === 'system'
    const sameSelection = current && !options.ordered && sequence.value?.id === id
    const ids = options.ids || (sameSelection ? sequence.value.ids : systemIds(options.ordered || systems.value))
    if (!ids.includes(id) || !systems.value.some(item => item.id === id)) {
      notify('系统已移除或列表尚未更新，请刷新后重试。')
      return false
    }
    const source = current ? sourceNav.value : activeNav.value
    const sourceIndex = current ? sequence.value?.sourceIndex : history.index
    if (!navigateTo('system')) return false
    return activate({ ...options, id, ids, source, sourceIndex })
  }

  function stepSystem(id) {
    if (!id || !sequence.value || history.pending) return
    return activate({ ...sequence.value, id })
  }

  watch(systems, () => {
    const active = sequence.value
    if (!active || activeNav.value !== 'system') return
    if (!systems.value.some(item => item.id === active.id)) {
      if (nearestSystemId(active.ids, active.id, systems.value)) void activate(active)
      else {
        goBack()
        notify('本次浏览的系统均已移除，已返回来源页面。')
      }
    }
  })

  watch([activeNav, () => activeNav.value === 'system' && systemId.value], ([nav], [previous]) => {
    const main = workspace.value
    if (!main) return
    main.scrollTop = resumeScroll || 0
    resumeScroll = null
    if (registerTarget.value || blocked()) return
    if (isRegisterView(nav) && isRegisterView(previous)) {
      main.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
      return
    }
    main.focus({ preventScroll: true })
  }, { flush: 'post' })

  useBeforeUnloadGuard(() => activeNav.value === 'settings' && (settingsDirty.value || settingsPending.value))
  onMounted(history.start)
  onBeforeUnmount(() => {
    navigationEpoch++
    history.stop()
  })
  return {
    activeNav, navOpen, sourceNav, position, registerTarget,
    settingsGroup, settingsDirty, settingsPending, selectSettingsGroup,
    navigateTo, handleNav, enterSystem, stepSystem, goBack,
  }
}
