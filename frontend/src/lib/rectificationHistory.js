import { reviewDomainOf } from './format.js'

export const historyStatuses = {
  new: { label: '新增', tone: 'info' },
  ongoing: { label: '持续', tone: 'warn' },
  fixed: { label: '已修复', tone: 'ok' },
  manual: { label: '人工处置', tone: 'violet' },
  pending: { label: '待核对', tone: 'neutral' },
}

function validId(id) {
  return Number.isSafeInteger(id) && id > 0
}

export function matchesRun(history, systemId, run) {
  const domain = reviewDomainOf(run?.review_domain || run?.domain)
  return validId(systemId) && history?.system_id === systemId
    && (run?.system_id == null || run.system_id === systemId)
    && validId(history.run_id) && history.run_id === run?.id
    && validId(history.run_no) && history.run_no === run.run_no
    && !!domain && domain !== 'all' && reviewDomainOf(history.review_domain) === domain
}

export function matchesHistory(history, systemId, run) {
  return matchesRun(history, systemId, run)
    && Array.isArray(history.issues) && history.issues.every(issue =>
      issue?.id && Array.isArray(issue.history) && issue.history.every(entry =>
        validId(entry?.run_id) && validId(entry.run_no) && entry.run_no <= history.run_no
        && (entry.run_no === history.run_no) === (entry.run_id === history.run_id)))
}

export function hasHistorySource(entry) {
  return validId(entry?.review_item_id)
}

// 源文件使用历史记录的轮次主键。不能按检查项名称、数组位置或当前选中轮次回退。
export function historyCheck(response, history, issue, entry) {
  const { run, report } = response || {}
  const domain = reviewDomainOf(history.review_domain)
  if (!hasHistorySource(entry) || !issue.item_name || run?.id !== entry.run_id
    || run.run_no !== entry.run_no || run.system_id !== history.system_id
    || (response.system?.id != null && response.system.id !== history.system_id)
    || reviewDomainOf(run.review_domain || run.domain) !== domain
    || !Array.isArray(report?.check_results)) return null

  const matches = report.check_results.filter(check => check?.review_item_id === entry.review_item_id)
  const check = matches[0]
  if (matches.length !== 1 || check.item_name !== issue.item_name
    || (check.system_id != null && check.system_id !== run.system_id)
    || (check.run_id != null && check.run_id !== run.id)
    || (check.review_domain && reviewDomainOf(check.review_domain) !== domain)) return null
  return { ...check, run_id: run.id, run_no: run.run_no, system_id: run.system_id, review_domain: domain }
}
