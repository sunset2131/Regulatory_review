import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { fetchSystemMilestones, retryMilestoneSummary } from '../api'
import { readError, readErrorInfo, reviewDomainOf } from '../lib/format'
import { hasNewerReview, mergeHistory, needsProgressUpdate } from '../components/views/milestoneData'

const PAGE_SIZE = 30
const MAX_POLLS = 24

export function useMilestoneHistory(props, domain, refreshSystem) {
  const items = ref([])
  const total = ref(0)
  const cursor = ref(null)
  const loading = ref(false)
  const loadingMore = ref(false)
  const error = ref('')
  const moreError = ref('')
  const cursorReset = ref(false)
  const retrying = reactive(new Set())
  const retryErrors = reactive(new Map())
  const paused = ref(false)
  const pending = computed(() => items.value.filter(needsProgressUpdate))
  let controller
  let timer
  let polling = false
  let attempts = 0
  let offset = 0

  function read(params, signal) {
    return fetchSystemMilestones(props.systemId, {
      view: 'feed', limit: PAGE_SIZE, review_domain: domain.value, ...params,
    }, signal)
  }

  function eventsOf(data) {
    if (!Array.isArray(data?.items)) throw new Error('未能读取审核历史，请刷新后重试。')
    return data.items.filter(event => event?.event_id
      && (event.system?.id ?? event.system_id ?? props.systemId) === props.systemId
      && (domain.value === 'all' || reviewDomainOf(event.review_domain || event.domain) === domain.value))
  }

  function stop() {
    controller?.abort()
    clearTimeout(timer)
    polling = false
  }

  function schedule() {
    clearTimeout(timer)
    if (controller.signal.aborted || polling || !pending.value.length) return
    paused.value = attempts >= MAX_POLLS
    if (!paused.value) timer = setTimeout(poll, 5000)
  }

  async function poll() {
    if (polling || controller.signal.aborted || !pending.value.length) return
    clearTimeout(timer)
    const signal = controller.signal
    const candidates = pending.value
    const start = offset % candidates.length
    const batch = candidates.slice(start).concat(candidates.slice(0, start)).slice(0, PAGE_SIZE)
    offset = (start + batch.length) % candidates.length
    polling = true
    attempts++
    try {
      const data = await read({ event_id: batch.map(event => event.event_id) }, signal)
      if (signal.aborted) return
      const updates = eventsOf(data)
      const next = mergeHistory(items.value, updates, data.removed_event_ids)
      const replaced = next.length !== items.value.length || next.some((event, index) => {
        const old = items.value[index]
        return event.event_id !== old.event_id || event.processing_status !== old.processing_status
      })
      total.value = Math.max(0, total.value - (items.value.length - next.length))
      items.value = next
      if (replaced) refreshSystem()
    } catch {
      // 网络中断时保留已加载内容。自动重试有上限，耗尽后由用户恢复。
    } finally {
      if (!signal.aborted) {
        polling = false
        schedule()
      }
    }
  }

  function resume() {
    paused.value = false
    attempts = 0
    void poll()
  }

  async function load(more = false, compareLatest = true) {
    if (more) {
      if (loading.value || loadingMore.value || !cursor.value) return
      loadingMore.value = true
    } else {
      stop()
      controller = new AbortController()
      attempts = offset = 0
      paused.value = false
      loadingMore.value = false
      retrying.clear()
      retryErrors.clear()
      items.value = []
      total.value = 0
      cursor.value = null
      error.value = ''
      loading.value = Boolean(props.systemId)
      if (!props.systemId) return
    }
    moreError.value = ''
    cursorReset.value = false
    const signal = controller.signal
    try {
      const data = await read(more ? { cursor: cursor.value } : {}, signal)
      if (signal.aborted) return
      const incoming = eventsOf(data)
      const known = new Set(items.value.map(event => event.event_id))
      items.value = items.value.concat(incoming.filter(event => !known.has(event.event_id)))
      total.value = data.total ?? items.value.length
      cursor.value = data.has_more === false ? null : data.next_cursor || null
      if (!more && compareLatest && hasNewerReview(props.system, incoming)) refreshSystem()
      if (more) attempts = 0
      schedule()
    } catch (reason) {
      if (signal.aborted) return
      if (more && readErrorInfo(reason).status === 400) {
        // 游标与选定范围绑定。失效后重取首屏，下一次续页由用户明确触发。
        const firstPage = load()
        cursorReset.value = true
        return firstPage
      }
      const message = readError(reason, '加载审核历史失败。')
      if (more) moreError.value = message
      else error.value = message
    } finally {
      if (!signal.aborted) loading.value = loadingMore.value = false
    }
  }

  async function retry(event) {
    const id = event.review_run_id
    if (!id || event.summary_status !== 'failed' || retrying.has(id)) return
    const signal = controller.signal
    retrying.add(id)
    retryErrors.delete(id)
    try {
      await retryMilestoneSummary(id)
      if (signal.aborted) return
      // 只更新重试的说明，保持已加载分页和已展开检查项。
      items.value = items.value.map(row => row.event_id === event.event_id
        ? { ...row, summary_status: 'pending', summary_text: '', error: null } : row)
      resume()
    } catch (reason) {
      if (!signal.aborted) retryErrors.set(id, readError(reason, '重试 AI 说明失败。'))
    } finally {
      if (!signal.aborted) retrying.delete(id)
    }
  }

  watch([() => props.systemId, domain, () => props.refreshKey], () => load(), { immediate: true })
  onBeforeUnmount(stop)
  return { items, total, cursor, cursorReset, loading, loadingMore, error, moreError, retrying, retryErrors, paused, load, retry, resume }
}
