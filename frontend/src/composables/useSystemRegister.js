import { computed, ref, watch } from 'vue'
import {
  compareScores, ensureArray, matchesScoreBand, overallScore, overallStatus, reviewDomainOf,
} from '../lib/format.js'

export const REGISTER_DEFAULTS = Object.freeze({
  query: '', domain: 'all', type: 'all', status: 'all', reviewDomain: 'all', scoreBand: 'all',
  sortBy: 'latest', sortDir: 'desc', page: 1, pageSize: 20,
})
const PAGE_SIZES = [10, 20, 50, 100]

function registerState(source) {
  const state = { ...REGISTER_DEFAULTS }
  for (const key of Object.keys(state)) {
    if (source?.[key] != null) state[key] = source[key]
  }
  if (!PAGE_SIZES.includes(state.pageSize)) state.pageSize = REGISTER_DEFAULTS.pageSize
  if (!Number.isInteger(state.page) || state.page < 1) state.page = 1
  return state
}

export function nextRegisterSort({ sortBy, sortDir }, column) {
  const first = column === 'score' ? 'asc' : 'desc'
  if (sortBy !== column) return { sortBy: column, sortDir: first }
  if (sortDir !== first) return { sortBy: 'latest', sortDir: 'desc' }
  return { sortBy: column, sortDir: first === 'asc' ? 'desc' : 'asc' }
}

// 新接口给出完整集合，旧记录可能只有单域。展示与筛选使用相同的集合。
export function systemFacets(system) {
  const reviews = [...new Set(ensureArray(system.review_domains).map(reviewDomainOf).filter(domain => domain && domain !== 'all'))]
  if (!reviews.length) {
    const single = reviewDomainOf(system.review_domain || system.domain)
    if (single && single !== 'all') reviews.push(single)
  }
  const business = ensureArray(system.business_domains)
  const kinds = ensureArray(system.system_types)
  const domains = business.length ? business : system.domain_label?.split('/') || reviews
  const types = kinds.length ? kinds : system.system_type_label?.split('/')
    || (reviews.length > 1 || !system.system_type
      ? reviews.map(domain => domain === 'S-OS' ? 'OS纳管' : '应用系统')
      : [system.system_type])
  return {
    reviews,
    domains: [...new Set(domains.map(reviewDomainOf).map(domain => domain === 'S-OS' ? 'S' : domain).filter(Boolean))],
    types: [...new Set(types.map(type => String(type ?? '').trim()).filter(Boolean))],
  }
}

function matchesSystem(system, criteria, keyword) {
  const { status, scoreBand, domain, type, reviewDomain } = criteria
  if (status !== 'all' && overallStatus(system) !== status) return false
  if (!matchesScoreBand(system, scoreBand)) return false
  if (!keyword && domain === 'all' && type === 'all' && reviewDomain === 'all') return true
  const { reviews, domains, types } = systemFacets(system)
  if (domain !== 'all' && !domains.includes(domain)) return false
  if (type !== 'all' && !types.includes(type)) return false
  if (reviewDomain !== 'all' && !reviews.includes(reviewDomain)) return false
  if (!keyword) return true
  return [system.display_name, system.system_name, system.system_alias, system.domain_label, ...reviews, ...domains, ...types]
    .filter(Boolean).join(' ').toLowerCase().includes(keyword)
}

function byDate(a, b, direction = 'desc') {
  if (!Number.isFinite(a)) return Number.isFinite(b) ? 1 : 0
  if (!Number.isFinite(b)) return -1
  return direction === 'desc' ? b - a : a - b
}

function orderSystems(systems, criteria) {
  const { sortBy, sortDir } = criteria
  const keyword = criteria.query.trim().toLowerCase()
  const matches = systems.filter(system => matchesSystem(system, criteria, keyword))
  // 只解析一次日期，不能让时间相同的行随着接口返回顺序变化而跨页。
  const entries = matches.map(system => ({
    system, latest: Date.parse(system.latest_review_at), updated: Date.parse(system.updated_at),
  }))
  entries.sort((a, b) => {
    let primary = 0
    if (sortBy === 'score') {
      primary = compareScores(overallScore(a.system), overallScore(b.system), sortDir)
    } else if (sortBy === 'runs') {
      primary = ((a.system.run_count || 0) - (b.system.run_count || 0)) * (sortDir === 'desc' ? -1 : 1)
    }
    return primary || byDate(a.latest, b.latest, sortBy === 'latest' ? sortDir : 'desc')
      || byDate(a.updated, b.updated) || a.system.id - b.system.id
  })
  return entries.map(entry => entry.system)
}

export function useSystemRegister(systems) {
  const state = ref(registerState())
  const ordered = computed(() => orderSystems(systems.value, state.value))
  const total = computed(() => ordered.value.length)
  const rows = computed(() => {
    const { page, pageSize } = state.value
    const start = (page - 1) * pageSize
    return ordered.value.slice(start, start + pageSize)
  })

  // 首次停留在概览时不为登记簿做全量排序。只在可能越界时检查末页。
  watch(() => state.value.page > 1 ? { list: systems.value, count: total.value } : null, (current, previous) => {
    // 先恢复了内存快照时，留到列表首次返回再裁页，包含 [] 替换 [] 的情况。
    if (!current || (!previous && !current.list.length)) return
    const last = Math.max(1, Math.ceil(current.count / state.value.pageSize))
    if (state.value.page > last) state.value.page = last
  }, { flush: 'sync' })

  function change(patch) {
    const current = state.value
    if (patch.pageSize != null && !PAGE_SIZES.includes(patch.pageSize)) return
    if (Object.keys(patch).some(key => key !== 'page' && patch[key] !== current[key])) {
      state.value = registerState({ ...current, ...patch, page: 1 })
    } else if (Number.isInteger(patch.page)) {
      const last = Math.ceil(total.value / current.pageSize)
      current.page = Math.max(1, Math.min(last, patch.page))
    }
  }

  function applyPreset(preset) {
    state.value = registerState({ ...preset, page: 1, pageSize: state.value.pageSize })
  }

  function restore(snapshot) {
    state.value = registerState(snapshot)
  }

  function locate(id) {
    const index = ordered.value.findIndex(system => system.id === id)
    if (index < 0) return false
    state.value.page = Math.floor(index / state.value.pageSize) + 1
    return true
  }

  return { state, rows, total, ordered, change, applyPreset, restore, locate }
}
