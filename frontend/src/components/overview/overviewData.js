import { formatScore, overallStatus, systemScoreStats } from '../../lib/format.js'

const TASK_LIMIT = 3
export const RECENT_TASK_LIMIT = 20

export function systemOverview(systems) {
  let passed = 0
  let failed = 0
  for (const system of systems) {
    const status = overallStatus(system)
    if (status === 'passed') passed++
    if (status === 'failed') failed++
  }
  const { count, average } = systemScoreStats(systems)
  return { total: systems.length, passed, failed, scored: count, avgScore: formatScore(average) }
}

export function isTerminalTask(task) {
  return task.status === 'failed' || task.status === 'succeeded'
}

// 和 /review-tasks?recent=true 保持同一创建时间窗口。已结束的任务不因迟到的排队记录回退。
export function recentTaskWindow(tasks) {
  const byId = new Map()
  for (const task of tasks) {
    const previous = byId.get(task.id)
    if (!previous || (!isTerminalTask(previous) && isTerminalTask(task))) byId.set(task.id, task)
  }
  return [...byId.values()].sort((a, b) => {
    const left = Date.parse(a.created_at)
    const right = Date.parse(b.created_at)
    if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0
    if (!Number.isFinite(right)) return -1
    return right - left || b.id - a.id
  }).slice(0, RECENT_TASK_LIMIT)
}

export function pendingTasks(active, recent) {
  const finished = new Set(recent.filter(isTerminalTask).map(task => task.id))
  const byId = new Map()
  for (const task of active) {
    if (finished.has(task.id) || !['queued', 'running'].includes(task.status)) continue
    if (!byId.has(task.id) || task.status === 'running') byId.set(task.id, task)
  }
  const tasks = [...byId.values()]
  return [...tasks.filter(t => t.status === 'running'), ...tasks.filter(t => t.status === 'queued')]
}

export function taskPreview(activeTasks, recentTasks) {
  const recent = recentTaskWindow(recentTasks)
  const finished = recent.filter(isTerminalTask)
  const active = pendingTasks(activeTasks, recent).slice(0, finished.length ? TASK_LIMIT - 1 : TASK_LIMIT)
  return { active, finished: finished.slice(0, TASK_LIMIT - active.length) }
}
