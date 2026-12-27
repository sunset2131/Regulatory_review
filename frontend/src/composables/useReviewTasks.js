import { computed, onScopeDispose, ref } from 'vue'
import { fetchActiveReviewTasks, fetchRecentReviewTasks, fetchReviewTask } from '../api/index.js'
import { readError, readErrorInfo } from '../lib/format.js'
import { isTerminalTask, pendingTasks, recentTaskWindow, RECENT_TASK_LIMIT } from '../components/overview/overviewData.js'

// 指南要求 2–5 秒轮询；后端 429 会带 Retry-After，届时按该值退避。
const POLL_INTERVAL_MS = 3000
const MERGE_WINDOW_MS = 120
const MAX_ATTEMPTS = 3

function retryDeadline(error) {
  const { retryAfter, status } = readErrorInfo(error)
  if (retryAfter) return Date.now() + retryAfter * 1000
  return status === 429 ? Date.now() + POLL_INTERVAL_MS : 0
}

export function useReviewTasks({ onTaskTerminal } = {}) {
  const activeSnapshot = ref([])
  const recentTasks = ref([])
  const activeTasks = computed(() => pendingTasks(activeSnapshot.value, recentTasks.value))
  const activeError = ref('')
  const recentError = ref('')
  const terminalError = ref('')
  // 两个列表分别请求。某一路的轮询成功不能清掉另一路的错误提示。
  // 只在首载和失败后的重试显示等待状态，后台轮询不反复切换骨架屏。
  const activeLoading = ref(true)
  const loadingRecentList = ref(true)
  const resolvingResult = ref(false)
  // 最后一条活动任务刚消失、结果尚未查到时，避免闪出“暂无审核任务”。
  const recentLoading = computed(() => loadingRecentList.value
    || (resolvingResult.value && !recentTasks.value.some(isTerminalTask)))
  const latestAnnouncement = ref('')

  let timerId = null
  let activeRequest = null
  let recentRequest = null
  const pendingResults = new Map()
  // 已确认的任务不能被在途活动列表重新加入。被删除的任务也不再出现在近期列表。
  const settled = new Map()
  const notifications = []
  let notifying = false
  let started = false
  let paused = false
  let nextActive = Infinity
  let nextRecent = Infinity
  let activeBlockedUntil = 0
  let recentBlockedUntil = 0

  async function start() {
    if (started) return
    started = true
    activeLoading.value = loadingRecentList.value = true
    await Promise.all([refreshRecent(), refreshActive(false)])
  }

  // AuthGate 核实当前账号前停止读取。保留队列、待确认的结果和服务端退避期限。
  function pauseTaskRefresh() {
    paused = true
    activeRequest = recentRequest = null
    resolvingResult.value = false
    clearTimer()
  }

  function resumeTaskRefresh() {
    paused = false
    void notifyConfirmed()
    refreshTaskLists({ automatic: true })
  }

  function stop() {
    started = false
    pauseTaskRefresh()
    pendingResults.clear()
    settled.clear()
    notifications.length = 0
  }

  function refreshTaskLists({ automatic = false } = {}) {
    if (!started || paused) return
    if (!automatic) return Promise.all([refreshActive(), refreshRecent()])
    // 进入任务页、切回标签和浏览器获焦通常紧邻发生，只安排一轮读取。
    const due = Date.now() + MERGE_WINDOW_MS
    if (!activeRequest) nextActive = due
    if (!recentRequest) nextRecent = due
    schedulePoll()
  }

  function updateRecent(task) {
    // 在途列表可能早于新投递或完成回执。保留这期间发生的变化，同时接收其余任务。
    recentRequest?.changes.unshift(task)
    recentTasks.value = recentTaskWindow([task, ...recentTasks.value])
  }

  function registerTask(task) {
    if (!task?.id || settled.has(task.id)) return
    activeRequest?.registered.push(task)
    activeSnapshot.value = pendingTasks([...activeSnapshot.value, task], [])
    updateRecent(task)
    nextActive = Math.min(nextActive, Date.now() + POLL_INTERVAL_MS)
    schedulePoll()
  }

  async function refreshActive(detectTerminals = true, { automatic = false, resultsOnly = false } = {}) {
    if (!started || paused) return
    if (activeRequest) return activeRequest.promise
    if (Date.now() < activeBlockedUntil && !resultsOnly) {
      nextActive = activeBlockedUntil
      schedulePoll()
      return
    }
    const request = { registered: [] }
    activeRequest = request
    request.promise = (async () => {
      if (!resultsOnly) {
        await readActive(request, detectTerminals)
        if (activeRequest === request) await mergeRecentResults()
      }
      if (!detectTerminals || activeRequest !== request) return
      for (const [taskId, pending] of pendingResults) {
        if (activeRequest !== request) return
        if (Date.now() < pending.blockedUntil || (automatic && Date.now() < pending.nextAt)) continue
        if (!automatic) pending.attempts = 0
        await resolveTerminalTask(taskId, request, pending)
      }
      if (activeRequest === request) syncTerminalError()
    })().finally(() => {
      if (activeRequest !== request) return
      activeRequest = null
      schedulePoll()
    })
    return request.promise
  }

  async function readActive(request, detectTerminals) {
    nextActive = Infinity
    if (activeError.value) activeLoading.value = true
    const previousIds = activeSnapshot.value.map(task => task.id)
    try {
      const payload = await fetchActiveReviewTasks()
      if (activeRequest !== request) return
      const items = [...(payload.items || []), ...request.registered].filter(task => !settled.has(task.id))
      activeSnapshot.value = pendingTasks(items, [])
      activeError.value = ''
      activeBlockedUntil = 0
      if (detectTerminals) {
        const nextIds = new Set(activeSnapshot.value.map(task => task.id))
        for (const id of nextIds) pendingResults.delete(id)
        for (const id of previousIds) {
          if (!nextIds.has(id) && !settled.has(id)) {
            pendingResults.set(id, { attempts: 0, nextAt: 0, blockedUntil: 0 })
          }
        }
      }
    } catch (error) {
      if (activeRequest !== request) return
      activeBlockedUntil = retryDeadline(error)
      activeError.value = '处理中任务加载失败。' + readError(error, '请重试。')
    } finally {
      if (activeRequest === request) {
        activeLoading.value = false
        if (activeSnapshot.value.length) nextActive = activeBlockedUntil || Date.now() + POLL_INTERVAL_MS
      }
    }
  }

  async function refreshRecent() {
    if (!started || paused) return
    if (recentRequest) return recentRequest.promise
    if (Date.now() < recentBlockedUntil) {
      nextRecent = recentBlockedUntil
      schedulePoll()
      return
    }
    nextRecent = Infinity
    const request = { changes: [] }
    recentRequest = request
    request.promise = readRecent(request)
    return request.promise
  }

  async function readRecent(request) {
    if (recentError.value) loadingRecentList.value = true
    try {
      const payload = await fetchRecentReviewTasks(RECENT_TASK_LIMIT)
      if (recentRequest !== request) return
      const incoming = payload.items || []
      const ids = new Set(incoming.map(item => item.id))
      const confirmed = recentTasks.value.filter(item => ids.has(item.id) && isTerminalTask(item))
      recentTasks.value = recentTaskWindow([...request.changes, ...incoming, ...confirmed]
        .filter(task => settled.get(task.id) !== 'removed'))
      recentError.value = ''
      recentBlockedUntil = 0
      await mergeRecentResults()
    } catch (error) {
      if (recentRequest !== request) return
      recentBlockedUntil = retryDeadline(error)
      recentError.value = '最近任务加载失败。' + readError(error, '请重试。')
    } finally {
      if (recentRequest === request) {
        loadingRecentList.value = false
        recentRequest = null
        schedulePoll()
      }
    }
  }

  function syncTerminalError() {
    terminalError.value = [...pendingResults.values()].find(item => item.error)?.error || ''
  }

  function settleResult(taskId, state) {
    settled.set(taskId, state)
    pendingResults.delete(taskId)
    activeSnapshot.value = activeSnapshot.value.filter(item => item.id !== taskId)
    syncTerminalError()
  }

  // 同批结果先一次性确认，避免在刷新首个系统时被其余任务的旧详情覆盖。
  // 逐个刷新，防止第二个系统的请求取消第一个。离开标签页后等待账号验证。
  async function notifyConfirmed() {
    if (notifying) return
    notifying = true
    try {
      while (!paused && notifications.length) {
        const task = notifications.shift()
        const label = task.source_file_name || task.system_display_name || '审核任务'
        latestAnnouncement.value = task.status === 'succeeded' ? `${label} 已完成。` : `${label} 处理失败。`
        try {
          await onTaskTerminal?.(task)
        } catch (error) {
          console.warn('任务已结束，刷新关联数据失败', error)
        }
      }
    } finally {
      notifying = false
    }
  }

  // 列表先后顺序不固定。只接收本会话曾在队列中见过的任务，普通历史无需通知。
  function mergeRecentResults() {
    for (const task of recentTasks.value) {
      if (!isTerminalTask(task) || settled.has(task.id)) continue
      if (pendingResults.has(task.id) || activeSnapshot.value.some(item => item.id === task.id)) {
        settleResult(task.id, 'completed')
        notifications.push(task)
      }
    }
    return notifyConfirmed()
  }

  async function resolveTerminalTask(taskId, request, pending) {
    resolvingResult.value = true
    try {
      const payload = await fetchReviewTask(taskId)
      if (activeRequest !== request || pendingResults.get(taskId) !== pending) return
      const task = payload.task
      if (task?.id !== taskId || !isTerminalTask(task)) throw new Error('尚未取得对应任务的结果，请重试。')
      settleResult(taskId, 'completed')
      updateRecent(task)
      notifications.push(task)
      await notifyConfirmed()
    } catch (error) {
      if (activeRequest !== request || pendingResults.get(taskId) !== pending) return
      if (readErrorInfo(error).status === 404) {
        // 切换材料域会删除原域任务。该 ID 已失效，不能按临时服务故障重试。
        settleResult(taskId, 'removed')
        recentTasks.value = recentTasks.value.filter(task => task.id !== taskId)
        return
      }
      pending.error = '审核任务结果加载失败。' + readError(error, '请重试。')
      pending.blockedUntil = retryDeadline(error)
      pending.attempts++
      pending.nextAt = pending.attempts < MAX_ATTEMPTS
        ? pending.blockedUntil || Date.now() + POLL_INTERVAL_MS * pending.attempts
        : Infinity
    } finally {
      if (activeRequest === request) resolvingResult.value = false
    }
  }

  function schedulePoll() {
    clearTimer()
    if (!started || paused) return
    const activeAt = activeRequest ? Infinity : Math.max(activeBlockedUntil, nextActive)
    const recentAt = recentRequest ? Infinity : Math.max(recentBlockedUntil, nextRecent)
    let resultAt = Infinity
    if (!activeRequest) {
      for (const item of pendingResults.values()) resultAt = Math.min(resultAt, item.nextAt)
    }
    const due = Math.min(activeAt, recentAt, resultAt)
    if (!Number.isFinite(due)) return
    timerId = window.setTimeout(() => {
      const now = Date.now()
      if (now >= activeAt || now >= resultAt) {
        void refreshActive(true, { automatic: true, resultsOnly: now < activeAt })
      }
      if (now >= recentAt) void refreshRecent()
      schedulePoll()
    }, Math.min(Math.max(due - Date.now(), 0), 2147483647))
  }

  function clearTimer() {
    if (timerId !== null) {
      window.clearTimeout(timerId)
      timerId = null
    }
  }

  onScopeDispose(stop)

  return {
    activeTasks,
    recentTasks,
    activeLoading,
    recentLoading,
    activeError,
    recentError,
    terminalError,
    latestAnnouncement,
    start,
    stop,
    registerTask,
    refreshActive,
    refreshRecent,
    refreshTaskLists,
    pauseTaskRefresh,
    resumeTaskRefresh,
  }
}
