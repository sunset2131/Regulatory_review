import { DOMAIN_OPTIONS, reviewDomainOf, taskDomainText } from '../../lib/format.js'

const domains = DOMAIN_OPTIONS.map(option => option.value)

function latestDate(values) {
  return values.reduce((latest, value) => {
    const time = Date.parse(value)
    return Number.isFinite(time) && (!latest || time > Date.parse(latest)) ? value : latest
  }, null)
}

function domainRuns(system) {
  const summaries = new Map()
  for (const [key, value] of Object.entries(system.domain_summaries || {})) {
    const domain = reviewDomainOf(value?.review_domain || key)
    if (!domains.includes(domain)) continue
    const id = value?.run_id
    const run = Number.isSafeInteger(id) && id > 0 ? value : {}
    const previous = summaries.get(domain)
    if (previous && ((previous.run_no || 0) > (run.run_no || 0)
      || (previous.run_no === run.run_no && previous.run_id > run.run_id))) continue
    summaries.set(domain, { ...run, review_domain: domain })
  }
  // 新接口的空摘要不能回退到旧的系统级结论。旧接口只复用按域标记的轮次。
  if (!system.domain_summaries) {
    for (const [key, id] of Object.entries(system.latest_runs_by_domain || {})) {
      const domain = reviewDomainOf(key)
      if (!domains.includes(domain) || !Number.isSafeInteger(id) || id <= 0) continue
      summaries.set(domain, { review_domain: domain, run_id: id,
        status: system.domain_statuses?.[key] || system.domain_statuses?.[domain] })
    }
  }
  for (const value of system.review_domains || []) {
    const domain = reviewDomainOf(value)
    if (domains.includes(domain) && !summaries.has(domain)) summaries.set(domain, { review_domain: domain })
  }
  return domains.map(domain => summaries.get(domain)).filter(Boolean)
}

export function progressTask(task) {
  if (!task) return null
  const target = reviewDomainOf(task.review_domain)
  const label = taskDomainText({ ...task, requested_review_domain: target })
  const text = { failed: '处理失败', queued: '排队中', running: '处理中', succeeded: '已完成' }[task.status]
  return { ...task, domain: target, label, text: text || '未知' }
}

// 系统清单与单系统页共用有效轮次。任务目标、历史事件和 AI 说明均不参与结论计算。
export function progressRow(system, domain = 'all') {
  const all = domainRuns(system)
  const runs = all.filter(run => domain === 'all' || run.review_domain === domain)
  const status = runs.some(run => run.status === 'failed') ? 'failed'
    : runs.length && runs.every(run => run.status === 'passed') ? 'passed' : ''
  const failed = runs.length && runs.every(run => Number.isInteger(run.failed) && run.failed >= 0)
    ? runs.reduce((total, run) => total + run.failed, 0) : null
  const reviewed = latestDate(runs.map(run => run.created_at))
  const terminal = domain === 'all' ? system.latest_task : system.latest_tasks_by_domain?.[domain] || system.latest_task
  const tasks = [progressTask(system.active_task), progressTask(terminal)]
    .filter(task => task && (domain === 'all' || task.domain === domain))
  const updated = latestDate([reviewed, ...tasks.map(task => task.updated_at)])
  return {
    system, id: system.id, name: system.display_name || system.system_alias || system.system_name || '未命名系统',
    runs, status, failed, reviewed, updated, tasks,
    manual: runs.some(run => run.review_type === 'force_pass'),
    single: runs.length === 1 ? runs[0] : null,
  }
}

export function progressRows(systems, state) {
  const query = state.keyword.trim().toLowerCase()
  return systems
    .filter(system => !query || [system.display_name, system.system_name, system.system_alias]
      .some(name => name?.toLowerCase().includes(query)))
    .map(system => progressRow(system, state.domain))
    .filter(row => state.domain === 'all' || row.runs.length)
    .filter(row => state.status === 'all' || (row.status || 'unknown') === state.status)
    .filter(row => state.task === 'all' || row.tasks.some(task => state.task === 'active'
      ? ['queued', 'running'].includes(task.status) : task.status === state.task))
    .sort((left, right) => (Date.parse(right.updated) || 0) - (Date.parse(left.updated) || 0) || left.id - right.id)
}

export function roundLabel(run) {
  if (run?.domain_run_no > 0) return '第 ' + run.domain_run_no + ' 轮'
  if (run?.run_no > 0) return '系统第 ' + run.run_no + ' 轮'
  return '轮次未知'
}

// 只按生成服务校验过的四段标题排版。旧说明或不完整的内容交给原文视图。
const summaryHeadings = ['当前材料：', '已通过项：', '未通过项：', '整改要求：']

export function summarySections(text) {
  if (typeof text !== 'string') return null
  const paragraphs = text.trim().replace(/\r\n?/g, '\n').split(/\n\s*\n/)
  if (paragraphs.length !== summaryHeadings.length) return null
  const sections = []
  for (const [index, heading] of summaryHeadings.entries()) {
    const paragraph = paragraphs[index].trim()
    if (!paragraph.startsWith(heading) || text.indexOf(heading) !== text.lastIndexOf(heading)) return null
    const body = paragraph.slice(heading.length).trim()
    if (!body) return null
    sections.push(body)
  }
  const [material, passed, failed, actions] = sections
  return { material, passed, failed, actions }
}

// 新旧报告可能同时携带汇总和分级缺失字段，优先使用分级信息。
export function missingFieldRows(item) {
  const seen = new Set()
  const rows = []
  for (const [key, label] of [
    ['critical_missing_fields', '必填缺失'],
    ['optional_missing_fields', '选填缺失'],
    ['missing_fields', '缺失字段'],
  ]) {
    const names = []
    for (const name of item[key] || []) {
      if (name && !seen.has(name)) names.push(name)
      seen.add(name)
    }
    if (names.length) rows.push({ label, names })
  }
  return rows
}

export function checkGroups(detail) {
  const passed = detail.passed_items || []
  // 后端的 warning_items 同时包含于 passed_items。保留同名的不同检查项。
  const warned = passed.filter(item => item.review_status === 'warning')
  return [
    { status: 'failed', label: '原始未通过', items: detail.failed_items || [] },
    { status: 'warning', label: '预警', items: warned.length ? warned : detail.warning_items || [] },
    { status: 'passed', label: '通过', items: passed.filter(item => item.review_status !== 'warning') },
  ]
}

export function needsProgressUpdate(event) {
  return ['queued', 'running'].includes(event.processing_status)
    || ['pending', 'generating'].includes(event.summary_status)
}

// 清单和历史是两次请求，期间可能刚好完成了审核。事件只提示刷新，不能直接改写当前结论。
export function hasNewerReview(system, events) {
  if (!system?.domain_summaries) return false
  return events.some(event => {
    if (event.task_id && event.processing_status) {
      const active = system.active_task
      const terminal = system.latest_task
      if (active && event.task_id === active.id && event.processing_status !== active.status) return true
      if (event.task_id > Math.max(active?.id || 0, terminal?.id || 0)) return true
    }
    if (!event.review_run_id || !event.run_no) return false
    const domain = reviewDomainOf(event.review_domain || event.domain)
    const current = system.domain_summaries[domain]
    if (!current) return true
    return event.run_no > current.run_no
      || (event.run_no === current.run_no && event.review_run_id > current.run_id)
  })
}

// 原任务在入库后从 task:id 变成 run:id。替换必须按 task_id，不能按名称、域或时间猜测。
export function mergeHistory(events, updates, removed = []) {
  const byId = new Map(updates.map(event => [event.event_id, event]))
  const replacements = new Map(updates.filter(event => event.review_run_id && event.task_id)
    .map(event => [event.task_id, event]))
  const dropped = new Set(removed)
  const result = new Map()
  for (const event of events) {
    const next = byId.get(event.event_id) || (!event.review_run_id && replacements.get(event.task_id))
    if (!next && dropped.has(event.event_id)) continue
    const row = next || event
    result.set(row.event_id, row)
  }
  return [...result.values()]
}
