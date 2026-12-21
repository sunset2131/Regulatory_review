// 报告只使用审核快照中的定位信息和整改文案，不重新计算分数或读取原始行。
function location(entry) {
  const file = entry.source_file?.split(/[\\/]/).at(-1)
  const row = entry.row_number ? `第 ${entry.row_number} 行` : ''
  return [file, entry.sheet, row, entry.cell].filter(Boolean).join(' · ')
}

function finding(entry) {
  const fields = Array.isArray(entry.missing_fields) && entry.missing_fields.join('、')
  const first = entry.first_row_number && `第 ${entry.first_row_number} 行`
  const severity = { P2: '风险提示', P3: '自动处理' }[entry.severity]
  return {
    location: location(entry),
    message: entry.message || entry.code,
    detail: [
      severity,
      fields && !entry.message?.includes(fields) && `涉及字段 · ${fields}`,
      first && !entry.message?.includes(first) && `首次出现于${first}`,
    ].filter(Boolean).join('　'),
  }
}

function ordinary([field, entry]) {
  const rows = entry.rows || []
  const total = entry.total ?? rows.length
  const prefix = entry.sheet && `${entry.sheet}·`
  const name = prefix && field.startsWith(prefix) ? field.slice(prefix.length) : field
  return {
    location: location(entry),
    message: `请补充「${name}」，共缺失 ${total} 行。`,
    detail: [
      rows.length && `第 ${rows.join('、')} 行`,
      rows.length < total && `仅保留 ${rows.length} 行定位`,
    ].filter(Boolean).join('　'),
  }
}

export function workbookReviewGroups(validation) {
  if (!validation) return []
  const violations = (validation.violations || []).map(finding)
  const missing = Object.entries(validation.ordinary_missing || {}).map(ordinary)
  const advisories = (validation.advisories || []).map(finding)
  // 旧报告用 total_violations，required_failed 是未达标的规则数，不是问题条数。
  const failed = validation.violations_total ?? validation.total_violations ?? violations.length
  const warnings = validation.advisories_total ?? advisories.length
  // 旧报告只存前 50 条提示，没有完整总数。
  const hint = validation.advisories_total == null && warnings >= 50 ? '已记录提示' : '提示'
  return [
    { key: 'violations', label: `阻断 ${failed} 条`, entries: violations, clipped: failed > violations.length || (failed > 0 && validation.truncated) },
    { key: 'ordinary', label: `普通缺项 ${missing.length} 组`, entries: missing },
    { key: 'advisories', label: `${hint} ${warnings} 条`, entries: advisories, clipped: warnings > advisories.length },
  ].filter((group) => group.entries.length || group.clipped)
}
