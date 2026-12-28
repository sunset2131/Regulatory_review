import { reviewDomainOf } from './format.js'
import { rectificationDomains } from './rectificationDomains.js'
import { hasHistorySource, matchesHistory, matchesRun } from './rectificationHistory.js'

function validRun(run, systemId) {
  return Number.isSafeInteger(run?.id) && run.id > 0 && Number.isSafeInteger(run.run_no) && run.run_no > 0
    && (run.system_id == null || run.system_id === systemId)
}

export function dossierSources({ system, runs, aggregate, runId, scope }) {
  const systemId = system.id
  if (aggregate) {
    return rectificationDomains(system, runs).map(({ domain, run }) => ({
      systemId, domain, run: validRun(run, systemId) ? run : null,
    }))
  }
  if (!runId) return []
  const run = runs.find(item => item.id === runId)
  const domain = reviewDomainOf(run?.review_domain || run?.domain)
  const valid = domain && domain !== 'all' && validRun(run, systemId)
    && (scope === 'all' || scope === domain)
  return [{ systemId, domain: scope === 'all' ? domain : scope, run: valid ? run : null }]
}

export function dossierEvidence({ systemId, run }, item, document = false) {
  if (!hasHistorySource(item) || typeof item.item_name !== 'string' || !item.item_name.trim()) return null
  const target = { system_id: systemId, run_id: run.id, review_item_id: item.review_item_id, item_name: item.item_name }
  if (document) {
    if (typeof item.material_id !== 'string' || !item.material_id.startsWith('mat_')) return null
    return { ...target, initial_material_id: item.material_id }
  }
  if (!item.value) return null
  if (item.workbook_file) return { ...target, initial_workbook_file: item.workbook_file }
  if (item.field_name) return { ...target, initial_field_name: item.field_name }
  return null
}

export function dossierPart(kind, data, source) {
  const { systemId, run } = source
  if (!matchesRun(data, systemId, run)) throw new Error('档案与所选系统、材料域或轮次不符，请刷新后重试。')
  if (kind === 'summary' && [data.overview, data.resources, data.operations].every(rows =>
    Array.isArray(rows) && rows.every(row => typeof row?.label === 'string'))) return data
  if (kind === 'documents' && Array.isArray(data.documents)) {
    // 文件名不能用作标识。缺少材料或检查项标识时，仍展示其他可定位的资料。
    const documents = data.documents.filter(item => dossierEvidence(source, item, true))
    return { documents, partial: data.partial || documents.length !== data.documents.length }
  }
  if (kind === 'history' && matchesHistory(data, systemId, run)) {
    const issues = data.issues.filter(issue => issue.status !== 'fixed').map(issue => ({
      ...issue,
      manual: issue.history.findLast(entry => entry.event === 'manual'),
    }))
    return { ...data, issues }
  }
  throw new Error('返回的数据不完整，请重试。')
}

// 所有域共用两个请求位。重试也要排队，切换范围后跳过尚未发送的请求。
export function dossierQueue(signal) {
  const pending = []
  let active = 0
  async function next() {
    if (signal.aborted || active >= 2 || !pending.length) return
    active++
    try {
      await pending.shift()()
    } finally {
      active--
      void next()
    }
  }
  return job => {
    pending.push(job)
    void next()
  }
}
