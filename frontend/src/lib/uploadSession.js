// 同一浏览器标签切换管理员时，只按当前身份恢复。旧键没有归属，不能猜测或自动取消。
export function createUploadMemory(username, getStorage = () => window.sessionStorage) {
  const key = 'handover.pendingUpload.v2.' + encodeURIComponent(username)
  let current = ''
  let store = null
  try {
    store = getStorage()
    store?.removeItem('handover.pendingUpload.v1')
    const saved = store?.getItem(key)
    if (saved && /^[\w-]{1,128}$/.test(saved)) current = saved
    else if (saved) store.removeItem(key)
  } catch {
    // 无法持久化时，当前页面仍能核对未完成的会话。
    store = null
  }

  function rememberUploadSession(id) {
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) return
    current = id
    try { store?.setItem(key, id) } catch { /* 本页内存仍可用 */ }
  }

  function readUploadSession() {
    return current ? { id: current } : null
  }

  function forgetUploadSession(id) {
    if (id !== current) return
    current = ''
    try {
      if (store?.getItem(key) === id) store.removeItem(key)
    } catch { /* 存储不可用，刷新后仍以服务端状态为准 */ }
  }

  return { rememberUploadSession, readUploadSession, forgetUploadSession }
}

export function uploadIntent(upload) {
  const mode = { new_full: 'new', existing_full: 'full', recheck: 'recheck' }[upload.task_type]
  return {
    id: upload.id,
    mode,
    systemId: upload.system_id,
    systemName: upload.requested_system_name || '',
    domain: upload.requested_review_domain || upload.requested_domain || '',
    domainAction: upload.material_domain_action || '',
    sourceDomain: upload.source_review_domain || '',
    sourceBaseRunId: upload.source_base_run_id ?? null,
  }
}
