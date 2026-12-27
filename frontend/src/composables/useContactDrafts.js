import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { restoreSystemContacts } from '../api'
import { readError, readErrorInfo } from '../lib/format'
import { contactSnapshot, invalidOwnerIds } from '../lib/contactSelection'
import { useBeforeUnloadGuard } from './useWorkspaceNavigation'

// 草稿和其基准版本属于当前账号下的某个系统。重新取数不能将草稿升级成新版。
export function useContactDrafts(systemId, loadContacts, saveContacts) {
  const drafts = reactive(new Map())
  const saveErrors = reactive(new Map())
  const saving = reactive(new Set())
  const contactItems = ref(null)
  const contactError = ref('')
  const reading = ref(false)
  const loadedId = ref(null)
  let controller
  let disposed = false

  const contactDraft = computed(() => drafts.get(systemId.value) || null)
  const contactSaveError = computed(() => saveErrors.get(systemId.value) || '')
  const contactsLoading = computed(() => reading.value || saving.has(systemId.value) || loadedId.value !== systemId.value)
  useBeforeUnloadGuard(() => Boolean(drafts.size || saving.size))

  function reset() {
    controller?.abort()
    contactItems.value = null
    contactError.value = ''
    reading.value = false
    loadedId.value = null
  }
  watch(systemId, reset, { flush: 'sync' })
  onBeforeUnmount(() => {
    disposed = true
    reset()
    drafts.clear()
    saveErrors.clear()
  })

  function editContacts(rows) {
    const id = systemId.value
    if (!id || contactsLoading.value || !contactItems.value) return
    saveErrors.delete(id)
    const draft = drafts.get(id)
    if (draft) draft.rows = rows
    else drafts.set(id, { rows, base: contactItems.value })
  }

  function discardContacts() {
    if (saving.has(systemId.value)) return
    saveErrors.delete(systemId.value)
    drafts.delete(systemId.value)
  }

  async function loadContactsTab() {
    const id = systemId.value
    if (!id || disposed || saving.has(id)) return
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    reading.value = true
    loadedId.value = null
    contactError.value = ''
    try {
      const data = await loadContacts(id, signal)
      if (signal.aborted || id !== systemId.value) return
      contactItems.value = contactSnapshot(data)
      loadedId.value = id
      if (!drafts.has(id)) saveErrors.delete(id)
    } catch (error) {
      if (!signal.aborted) contactError.value = readError(error, '负责人加载失败。')
    } finally {
      if (!signal.aborted) reading.value = false
    }
  }

  async function write(operation) {
    const id = systemId.value
    if (!id || disposed || contactsLoading.value || !contactItems.value) throw new Error('负责人尚未加载完成，请刷新后重试。')
    saving.add(id)
    saveErrors.delete(id)
    try {
      const snapshot = contactSnapshot(await operation(id))
      if (disposed) return
      drafts.delete(id)
      if (systemId.value === id) {
        contactItems.value = snapshot
        loadedId.value = id
      }
    } catch (error) {
      if (disposed) return
      const { code, message } = readErrorInfo(error, '负责人保存失败。')
      const draft = drafts.get(id)
      if (draft && code === 'CONTACTS_VERSION_STALE') draft.stale = true
      if (draft && code === 'CONTACT_SELECTION_STALE') {
        const invalid = invalidOwnerIds(error)
        draft.expiredCandidates = draft.rows.filter(row => !invalid.size || invalid.has(row.address_book_contact_id))
          .map(row => row.address_book_contact_id)
        draft.rows = draft.rows.map(row => !invalid.size || invalid.has(row.address_book_contact_id)
          ? { ...row, selectable: false } : row)
      }
      saveErrors.set(id, message)
      if (systemId.value === id && loadedId.value !== id) {
        contactError.value = '保存失败，修改已保留，请重新加载。'
      }
      throw error
    } finally {
      saving.delete(id)
    }
  }

  function saveContactsHandler(contacts, confirmLegacy = false) {
    const draft = contactDraft.value
    const version = draft?.base.version ?? contactItems.value?.version
    if (draft?.stale || version !== contactItems.value?.version) throw new Error('负责人已更新，请核对当前记录。')
    return write(id => saveContacts(id, { contacts, version, confirm_legacy: confirmLegacy }))
  }

  async function restoreLegacyContacts() {
    if (contactDraft.value || !contactItems.value?.can_restore) throw new Error('当前记录已变更，无法撤回。')
    const target = systemId.value
    const version = contactItems.value.version
    try {
      await write(id => restoreSystemContacts(id, version))
    } catch (error) {
      const { code } = readErrorInfo(error)
      if (!disposed && systemId.value === target && ['CONTACTS_VERSION_STALE', 'CONTACT_RESTORE_UNAVAILABLE'].includes(code)) {
        // 即使重载失败，也不能让旧记录上的撤回按钮再次生效。
        contactItems.value = null
        await loadContactsTab()
      }
      throw error
    }
  }

  return {
    contactItems, contactsLoading, contactDraft, contactError, contactSaveError,
    loadContactsTab, editContacts, discardContacts, saveContactsHandler, restoreLegacyContacts,
  }
}
