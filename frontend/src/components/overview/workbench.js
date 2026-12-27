import { DOMAIN_OPTIONS, overallStatus, scoreValue } from '../../lib/format.js'

export const workbenchSizes = { attention: 4, recent: 8 }

export function failedCount(system) {
  const count = scoreValue(system.overall_failed)
  return Number.isInteger(count) && count >= 0 ? count : null
}

export function workbenchSystems(systems) {
  // 按审核时间倒序。相同时间使用登记簿原顺序，未审核记录不进入最近审核。
  const time = system => Date.parse(system.latest_review_at) || 0
  const sorted = [...systems].sort((a, b) => time(b) - time(a))
  const attention = sorted.filter(system => overallStatus(system) === 'failed')
    .sort((a, b) => (failedCount(b) ?? -1) - (failedCount(a) ?? -1))
  const recent = sorted.filter(system => system.run_count > 0 || system.latest_run_id || system.latest_review_at)
  return { attention, recent }
}

function domainStatus(system, domain) {
  return system.domain_statuses?.[domain] ?? system.domain_summaries?.[domain]?.status
}

export function failedDomains(system) {
  return DOMAIN_OPTIONS.map(option => option.value)
    .filter(domain => domainStatus(system, domain) === 'failed')
    .map(domain => ({ domain, runId: system.latest_runs_by_domain?.[domain] ?? system.domain_summaries?.[domain]?.run_id }))
}

// 只统计有明确域结论的系统，整体未通过不代表每个域都未通过。
export function domainPassRates(systems) {
  const unique = new Map(systems.map(system => [system.id, system]))
  return DOMAIN_OPTIONS.map(({ value: domain }) => {
    let passed = 0
    let total = 0
    for (const system of unique.values()) {
      const status = domainStatus(system, domain)
      if (status === 'passed') passed++
      if (status === 'passed' || status === 'failed') total++
    }
    return { domain, passed, total }
  }).filter(row => row.total)
}

export function matchesFailedDomain(runs, runId, domain) {
  const latest = runs.filter(run => (run.review_domain || run.domain) === domain)
    .sort((a, b) => b.run_no - a.run_no || b.id - a.id)[0]
  return Boolean(latest && latest.id === runId && latest.status === 'failed')
}
