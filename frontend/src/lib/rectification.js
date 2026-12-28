import {
  dedupeTextList, ensureArray, formatScore, priorityMeta, reviewDomainLabel, scoreValue, statusMeta,
} from './format.js'

const order = { high: 0, medium: 1, low: 2 }

function normalizeItem(item) {
  const missing = dedupeTextList(item.missing_fields)
  const score = scoreValue(item.score)
  const fallback = score == null || score < 60 || missing.length >= 3 ? 'high'
    : score < 80 || missing.length ? 'medium' : 'low'
  return {
    ...item,
    item_name: String(item.item_name || '未命名检查项'),
    priority: item.priority || fallback,
    score,
    missing_fields: missing,
    critical_missing_fields: dedupeTextList(item.critical_missing_fields),
    optional_missing_fields: dedupeTextList(item.optional_missing_fields),
    critical_semantic_findings: ensureArray(item.critical_semantic_findings).filter(Boolean),
    semantic_findings: ensureArray(item.semantic_findings).filter(Boolean),
    deductions: ensureArray(item.deductions).filter(Boolean),
    suggestions: dedupeTextList(item.suggestions ?? item.suggestion),
  }
}

function sortItems(a, b) {
  return (order[a.priority] ?? 3) - (order[b.priority] ?? 3)
    || (a.score ?? -1) - (b.score ?? -1)
    || a.item_name.localeCompare(b.item_name, 'zh-CN')
}

function records(value) {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : []
}

// 服务端将整改项按优先级重排，不能按数组下标或首条同名记录关联证据。
function matchCheck(item, candidates) {
  if (item.review_item_id != null) {
    const matches = candidates.filter(row => String(row.review_item_id) === String(item.review_item_id))
    return matches.length === 1 ? matches[0] : null
  }
  if (candidates.length === 1) {
    const check = candidates[0]
    const score = scoreValue(check.score)
    if (item.score != null && score != null && score !== item.score) return null
    if (item.reason && check.reason && item.reason !== check.reason) return null
    return check
  }
  if (typeof item.reason !== 'string' || !item.reason.trim() || item.score === null) return null
  const matches = candidates.filter(row => row.reason === item.reason && scoreValue(row.score) === item.score)
  return matches.length === 1 ? matches[0] : null
}

export function rectificationItems(report) {
  const checks = records(report?.check_results).filter(check => (check.pass ?? check.passed) !== true)
  if (!Array.isArray(report?.rectification_items)) {
    return checks.map((check, index) => ({ ...normalizeItem(check), check, key: index })).sort(sortItems)
  }
  const byName = new Map()
  for (const check of checks) {
    if (!check.item_name) continue
    if (!byName.has(check.item_name)) byName.set(check.item_name, [])
    byName.get(check.item_name).push(check)
  }

  const used = new Set()
  const duplicates = new Set()
  const items = records(report.rectification_items).map((row, key) => {
    const item = normalizeItem(row)
    const check = matchCheck(item, byName.get(row.item_name) || [])
    if (check && used.has(check)) duplicates.add(check)
    if (check) used.add(check)
    return { ...item, key, check }
  })
  for (const item of items) {
    if (duplicates.has(item.check)) item.check = null
    // 精简清单没有核对明细，消歧后才可从同轮检查项补充。复制仍使用清单原建议。
    if (item.check) {
      item.workbook_validation ??= item.check.workbook_validation
      item.host_check_skipped ??= item.check.host_check_skipped
    }
  }
  return items
}

export function sourceLabel(check) {
  if (!check) return '无法唯一核实来源，请在本轮审核报告中核对'
  const files = dedupeTextList(Object.values(check.fields || {}).map(field =>
    typeof field?.source === 'string' ? field.source.split(/[\\/]/).pop() : ''))
  const parts = []
  if (check.inherited_from_run_no) parts.push('沿用第 ' + check.inherited_from_run_no + ' 轮')
  if (check.review_item_id) parts.push('检查项 #' + check.review_item_id)
  if (files.length) parts.push(files.join('、'))
  return parts.join(' · ') || '未记录来源文件'
}

export function rectificationContext(system, run, report, isLatest) {
  const manual = run?.review_type === 'force_pass' || report?.force_pass === true
  const name = system?.display_name || system?.system_name || report?.system_name || '未记录系统名称'
  const domain = reviewDomainLabel(run?.review_domain || run?.domain || report?.review_domain || report?.domain)
  const round = run?.run_no ? '第 ' + run.run_no + ' 轮' : '轮次未知'
  const status = manual ? '人工确认通过' : statusMeta(run?.status).text
  const base = manual && report?.force_pass_base_run_no
  const manualNote = base ? '原未通过项来自第 ' + base + ' 轮，仅供查阅' : '原未通过项仅供查阅'
  return { name, domain, round, status, manual, manualNote, scope: isLatest ? '本域最新' : '历史只读' }
}

export function rectificationText(context, items, selection) {
  const { name, domain, round, status, scope, manual } = context
  const header = [
    '【整改清单】' + [name, domain, round, scope].join(' · '),
    '材料结论 ' + status + (manual ? '（' + context.manualNote + '）' : ''),
    selection + ' · 共 ' + items.length + ' 项',
  ]
  const rows = items.map((item, index) => {
    const fields = dedupeTextList([...item.critical_missing_fields, ...item.optional_missing_fields, ...item.missing_fields])
    return [
      (index + 1) + '. 【' + item.item_name + '】' + priorityMeta(item.priority).text + ' · 评分 ' + formatScore(item.score),
      '来源 ' + sourceLabel(item.check),
      item.reason && '审核说明 ' + item.reason,
      fields.length && '缺失字段 ' + fields.join('、'),
      item.suggestions.length && '整改建议 ' + item.suggestions.join('；'),
    ].filter(Boolean).join('\n')
  })
  return [header.join('\n'), ...rows].join('\n\n')
}
