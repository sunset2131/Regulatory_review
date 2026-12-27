import { computed, onScopeDispose, ref, watch } from 'vue'
import { isSelectable } from '../lib/contactSelection.js'
import { readError } from '../lib/format.js'

// 名单和选择器共用查询生命周期。页码从 1 开始，仅在请求时换算为 offset。
export function useAddressBookPage(fetchPage, { enabled = 'all', isOpen = () => true } = {}) {
  const query = ref('')
  const selectedEnabled = ref(enabled)
  const contacts = ref([])
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(100)
  const loading = ref(false)
  const error = ref('')
  let timer
  let controller
  let version = 0
  let disposed = false

  function resetResults() {
    version++
    clearTimeout(timer)
    controller?.abort()
    controller = null
    contacts.value = []
    total.value = 0
    error.value = ''
  }

  async function request(current) {
    if (current !== version) return
    controller = new AbortController()
    const { signal } = controller
    const params = { limit: pageSize.value, offset: (page.value - 1) * pageSize.value }
    if (selectedEnabled.value !== 'all') params.enabled = selectedEnabled.value
    if (query.value.trim()) params.q = query.value.trim()
    try {
      const result = await fetchPage(params, signal)
      if (current !== version || signal.aborted) return
      const count = result?.total ?? result?.items?.length
      if (!Array.isArray(result?.items) || !Number.isInteger(count) || count < 0) {
        throw new Error('负责人列表返回的数据不完整，请重试。')
      }
      // 删除末页最后一项，或启停后记录离开当前筛选范围。
      const lastPage = Math.max(1, Math.ceil(count / pageSize.value))
      if (page.value > lastPage) {
        page.value = lastPage
        return reload()
      }
      contacts.value = result.items
      total.value = count
    } catch (cause) {
      if (current !== version || signal.aborted) return
      error.value = readError(cause, '网络错误，请稍后重试。')
    } finally {
      if (current === version) {
        loading.value = false
        controller = null
      }
    }
  }

  function load(debounce) {
    if (disposed || !isOpen()) return
    // 在输入发生时清掉旧结果和操作入口，不能等到防抖计时结束。
    resetResults()
    loading.value = true
    const current = version
    if (debounce) timer = setTimeout(() => request(current), 250)
    else return request(current)
  }

  function reload() {
    return load(false)
  }

  function goToPage(next) {
    if (loading.value || !Number.isInteger(next) || next === page.value) return
    if (next < 1 || next > Math.ceil(total.value / pageSize.value)) return
    page.value = next
    return reload()
  }

  function changePageSize(next) {
    if (!Number.isInteger(next) || next < 1 || next > 200 || next === pageSize.value) return
    pageSize.value = next
    page.value = 1
    return reload()
  }

  watch(query, () => {
    page.value = 1
    load(Boolean(query.value.trim()))
  }, { flush: 'sync' })
  watch(selectedEnabled, () => {
    page.value = 1
    reload()
  }, { flush: 'sync' })
  watch(isOpen, (open) => {
    if (open) return reload()
    resetResults()
    loading.value = false
    page.value = 1
    query.value = ''
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    resetResults()
    loading.value = false
  })

  return { query, selectedEnabled, contacts, total, page, pageSize, loading, error, reload, goToPage, changePageSize }
}

function emailKey(email) {
  return String(email || '').trim().toLowerCase()
}

export function useContactSelection(contacts, existingEmails, existingIds = () => []) {
  const selected = ref(new Map())
  const invalid = ref(new Set())
  const existing = computed(() => new Set(existingEmails().map(emailKey).filter(Boolean)))
  const linkedIds = computed(() => new Set(existingIds()))
  const chosen = computed(() => [...selected.value.values()])

  // 刷新只标记旧版本。不得用新资料替换已选人员，连不在本页的失效项也要能逐个移除。
  watch([contacts, existing, linkedIds], () => {
    const visible = new Map(contacts.value.map(item => [item.id, item]))
    for (const [id, saved] of selected.value) {
      const item = visible.get(id)
      if (existing.value.has(emailKey(saved.email)) || linkedIds.value.has(id)) removeContact(id)
      else if (item && (!isSelectable(item) || item.version !== saved.version || emailKey(item.email) !== emailKey(saved.email))) {
        invalid.value.add(id)
      }
    }
  }, { flush: 'sync' })

  function reasonFor(item, seen) {
    const email = emailKey(item.email)
    if (invalid.value.has(item.id)) return '请重新选'
    if (item.enabled === false) return '已停用'
    if (!isSelectable(item)) return '资料异常'
    if (existing.value.has(email) || linkedIds.value.has(item.id)) return '已在表单'
    if (seen.has(email) && seen.get(email) !== item.id) return '邮箱重复'
    return ''
  }

  const rows = computed(() => {
    const seen = new Map(chosen.value.map(item => [emailKey(item.email), item.id]))
    return contacts.value.map(item => {
      const reason = reasonFor(item, seen)
      if (!reason) seen.set(emailKey(item.email), item.id)
      return { item, reason, checked: selected.value.has(item.id) && !invalid.value.has(item.id) }
    })
  })
  const selectable = computed(() => rows.value.filter(row => !row.reason))
  const allSelected = computed(() => selectable.value.length > 0 && selectable.value.every(row => row.checked))
  const partiallySelected = computed(() => !allSelected.value && selectable.value.some(row => row.checked))

  function addCreated(item) {
    const seen = new Map(chosen.value.map(other => [emailKey(other.email), other.id]))
    if (reasonFor(item, seen) || selected.value.has(item.id)) return false
    selected.value.set(item.id, item)
    return true
  }

  function toggleRow({ item, reason }) {
    if (reason) return
    if (selected.value.has(item.id)) removeContact(item.id)
    else selected.value.set(item.id, item)
  }

  function togglePage() {
    const remove = allSelected.value
    for (const { item } of selectable.value) {
      if (remove) removeContact(item.id)
      else selected.value.set(item.id, item)
    }
  }

  function removeContact(id) {
    selected.value.delete(id)
    invalid.value.delete(id)
  }

  function markInvalid(ids) {
    for (const id of selected.value.keys()) if (!ids.size || ids.has(id)) invalid.value.add(id)
  }

  function clearSelection() {
    selected.value.clear()
    invalid.value.clear()
  }

  return {
    rows, selectable, allSelected, partiallySelected, chosen, invalid, markInvalid, addCreated,
    toggleRow, togglePage, removeContact, clearSelection,
  }
}
