import { computed, ref, watch } from 'vue'
import { fetchReplacementPreview } from '../api'
import { readError, readErrorInfo } from '../lib/format'

export const impactFields = [
  ['runs', '审核轮次'], ['checks', '检查项'], ['extractions', '工作簿提取'], ['ledger_rows', '台账记录'],
  ['tasks', '审核任务'], ['uploads', '上传会话'], ['confirmations', '人工确认'], ['milestones', '进度摘要'],
  ['profiles', '系统信息快照'], ['notifications', '审核通知'], ['drafts', '邮件草稿'], ['deliveries', '邮件投递'],
  ['mail_details', '邮件关联记录'], ['ledger_workbooks', '台账表实例'], ['ledger_jobs', '台账同步任务'],
]

function matches(scope, result) {
  return result?.system_id === scope.systemId
    && result.source_review_domain === scope.source
    && result.target_review_domain === scope.target
    && result.source_base_run_id === scope.base
    && Number.isSafeInteger(result.source_run_no) && result.source_run_no > 0
    && typeof result.pending_mail === 'boolean'
    && impactFields.every(([key]) => Number.isSafeInteger(result.counts?.[key]) && result.counts[key] >= 0)
}

// 预览和确认分别读取一次。相同轮次也可能新增台账或投递记录。
export function useReplacementPreview(scope, onStale) {
  const preview = ref(null)
  const busy = ref(false)
  const error = ref('')
  const changed = ref(false)
  const ready = computed(() => !busy.value && !error.value && preview.value?.pending_mail === false)
  let request = null

  async function refresh() {
    const selected = scope.value
    if (!selected || busy.value) return false
    if (!selected.base || !selected.systemId || !selected.source || !selected.target) {
      error.value = '缺少源域轮次，请返回重新选择。'
      return false
    }
    const controller = new AbortController()
    request = controller
    busy.value = true
    error.value = ''
    try {
      const result = await fetchReplacementPreview(selected.systemId, {
        source_review_domain: selected.source, target_review_domain: selected.target, source_base_run_id: selected.base,
      }, controller.signal)
      if (controller !== request || selected !== scope.value) return false
      if (!matches(selected, result)) throw new Error('无法核对完整的替换范围，请刷新重试。')
      const previous = preview.value
      changed.value = Boolean(previous && (previous.source_run_no !== result.source_run_no
        || previous.pending_mail !== result.pending_mail
        || impactFields.some(([key]) => previous.counts[key] !== result.counts[key])))
      preview.value = result
      return !changed.value && !result.pending_mail
    } catch (reason) {
      if (controller !== request) return false
      error.value = readError(reason, '暂时无法核对替换范围，请刷新重试。')
      if (readErrorInfo(reason).status === 409) onStale(selected)
      return false
    } finally {
      if (controller === request) {
        busy.value = false
        request = null
      }
    }
  }

  watch(scope, (value, previous, onCleanup) => {
    preview.value = null
    busy.value = false
    error.value = ''
    changed.value = false
    if (!value) return
    onCleanup(() => {
      request?.abort()
      request = null
    })
    void refresh()
  }, { immediate: true })

  return { preview, ready, busy, error, changed, refresh }
}
