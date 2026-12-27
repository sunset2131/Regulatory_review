import { reviewDomainOf } from './format.js'

function count(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

// 只读审核历史摘要。服务端明确给出最新轮次时，不能用另一域或历史轮次替代它。
export function rectificationDomains(system, runs) {
  const mapped = new Map(Object.entries(system?.latest_runs_by_domain || {})
    .map(([domain, id]) => [reviewDomainOf(domain), count(id)]))
  const latest = new Map()
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!count(run?.id) || (system?.id && run.system_id != null && Number(run.system_id) !== Number(system.id))) continue
    const domain = reviewDomainOf(run.review_domain || run.domain)
    if (!domain || domain === 'all') continue
    if (mapped.has(domain) && mapped.get(domain) !== Number(run.id)) continue
    const previous = latest.get(domain)
    if (!previous || Number(run.run_no) > Number(previous.run_no)
      || (run.run_no === previous.run_no && Number(run.id) > Number(previous.id))) latest.set(domain, run)
  }
  const registered = Array.isArray(system?.review_domains) ? system.review_domains : []
  const domains = new Set([...registered.map(reviewDomainOf), ...mapped.keys(), ...latest.keys()])
  return [...domains].filter(domain => domain && domain !== 'all').sort().map(domain => {
    const run = latest.get(domain)
    const manual = run?.review_type === 'force_pass'
    const failed = count(run?.failed)
    return {
      domain, run, manual, failed,
      runId: run ? Number(run.id) : null,
      pendingCount: !manual && run?.status === 'failed' ? failed ?? 0 : 0,
    }
  })
}
