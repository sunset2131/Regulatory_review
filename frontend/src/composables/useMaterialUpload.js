import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CircleCheck, CircleX, Clock3 } from 'lucide-vue-next'
import {
  createReviewUpload, uploadReviewContent, fetchReviewUpload, cancelReviewUpload, confirmReviewUpload, fetchReviewTask,
} from '../api'
import { readError, readErrorInfo } from '../lib/format'
import { createUploadMemory, uploadIntent } from '../lib/uploadSession'

// 上传及恢复随账号对应的工作区一起卸载。卸载只停止本页请求，绝不自动删除服务端会话。
export function useMaterialUpload({
  username, systems, runs, selectedSystem, systemId, systemsError, loadSystems, loadRuns, selectSystemOnly,
  registerReviewTask, refreshTaskLists, handleTaskTerminal, notify, clearToast, showTasks, showMaterialNotice,
}) {
  const lifetime = new AbortController()
  const { rememberUploadSession, readUploadSession, forgetUploadSession } = createUploadMemory(username)
  let uploadRecoveryPromise = null

  function showToast(message) {
    if (!lifetime.signal.aborted) notify(message)
  }

  onBeforeUnmount(() => {
    lifetime.abort()
    uploadAttempt?.retryController?.abort()
    uploadAttempt?.controller.abort()
  })

  const uploadOpen = ref(false)
  const uploadChecklistOpen = ref(false)
  const uploadChecklistDomain = ref('')
  // 自检适用于新建系统、新增材料域和材料域替换。
  const uploadChecklistAction = ref('')
  const uploadChecklistSourceDomain = ref('')
  const uploadTemplateOpen = ref(false)
  const uploadTemplateDomain = ref('')
  const replacementScope = ref(null)
  const uploadChecklistName = ref('')

  function openTemplates(domain = '') {
    uploadTemplateDomain.value = domain
    uploadTemplateOpen.value = true
  }

  function staleReplacement(scope) {
    if (scope !== replacementScope.value) return
    const confirmation = pendingSwitchUpload?.confirmation
    if (confirmation && confirmation === uploadConfirmation.value) {
      confirmation.basisConflict = true
      confirmation.canContinue = false
      confirmation.error = '材料域或源轮次已变化，无法按原范围继续预审。'
      uploadChecklistOpen.value = false
    }
    void refreshLatestBasis(scope.systemId, scope.source).catch(() => null)
  }
  const uploadMode = ref('new')
  const uploadDomain = ref('')
  const uploadSystemName = ref('')
  // 恢复上传/重提失败任务时带回来的操作意图。
  const uploadInitialDomainAction = ref('')
  const uploadInitialSourceDomain = ref('')
  const uploadError = ref('')
  const changedBasis = ref(null)
  const uploadInvalidContactIds = ref([])
  const uploadNotice = ref('')
  const reviewSubmitting = ref(false)
  const uploadPreparing = ref(false)
  const uploadRecoveryRequired = ref(Boolean(readUploadSession()))
  const previousUploadCancellable = ref(false)
  const checkingPreviousUpload = ref(false)
  const uploadProgress = ref(0)
  const uploadedBytes = ref(0)
  const uploadStatus = ref('')
  const uploadFileName = ref('')
  const uploadFileSize = ref(0)
  const uploadSystem = ref(null)
  // 一次上传会话的运行态；同一时刻只有一次上传，重试复用同一个对象。
  let uploadAttempt = null
  // 服务端暂存待确认的上传会话：ZIP 已落盘，等用户在「继续预审」与「修改后重新上传」之间选择。
  // 确认/取消成功前 sessionStorage 记录一直保留，刷新后靠 GET 同一会话恢复清单。
  const uploadConfirmation = ref(null)
  // 弹窗关闭后状态条的待确认分支：与弹窗内的决定卡共用琥珀色和旧格式图标。
  const uploadAwaitingConfirmation = computed(() => Boolean(uploadConfirmation.value) && !reviewSubmitting.value)
  // 新增材料域（或新系统）提交前先自检：把待提交的内容暂存下来，确认后才真正开始上传。
  let pendingSwitchUpload = null

  function openUpload(mode, domain = '', name = '', options = {}) {
    if (reviewSubmitting.value || uploadConfirmation.value) {
      uploadOpen.value = true
      return
    }
    uploadDomain.value = domain || ''
    uploadSystemName.value = name
    uploadInitialDomainAction.value = options.action || ''
    uploadInitialSourceDomain.value = options.sourceDomain || ''
    startUpload(mode)
  }

  function startUpload(mode) {
    uploadMode.value = mode
    changedBasis.value = null
    uploadInvalidContactIds.value = []
    if (mode === 'new') {
      uploadInitialDomainAction.value = ''
      uploadInitialSourceDomain.value = ''
    }
    uploadError.value = uploadRecoveryRequired.value ? '请先核对上次上传状态，再投递新的材料。' : ''
    uploadNotice.value = ''
    uploadProgress.value = 0
    uploadedBytes.value = 0
    uploadStatus.value = ''
    uploadSystem.value = mode === 'new' ? null : selectedSystem.value
    uploadFileName.value = ''
    uploadFileSize.value = 0
    uploadOpen.value = true
  }

  // 仅消费当前已校验的表单快照，取消、双击或过期回包都不能新建上传。
  function confirmUploadChecklist(verifiedScope = null) {
    const pending = pendingSwitchUpload
    if (!uploadChecklistOpen.value || !pending || !uploadOpen.value) return
    if (pending.confirmation) {
      if (pending.confirmation !== uploadConfirmation.value || verifiedScope !== replacementScope.value
        || !verifiedScope || verifiedScope !== pending.confirmation.replacement) return
      pendingSwitchUpload = null
      uploadChecklistOpen.value = false
      void confirmUploadContinuation(verifiedScope)
      return
    }
    if (pending.domainAction === 'switch_domain') {
      if (!verifiedScope || verifiedScope !== replacementScope.value) return
      if (domainBasisRunId(pending.system, pending.sourceDomain) !== verifiedScope.base) {
        uploadError.value = '源域最新轮次已变化，请重新选择并核对影响范围。'
        uploadChecklistOpen.value = false
        return
      }
    }
    pendingSwitchUpload = null
    uploadChecklistOpen.value = false
    void startUploadRequest(pending)
  }

  // 自检弹窗以任何方式关掉（再检查一下 / 遮罩 / Esc）都丢弃待确认的那次提交，
  // 上传弹窗里的文件、负责人和域都不动，用户可以改完再提交一次。
  watch(uploadChecklistOpen, (open) => {
    if (open) return
    pendingSwitchUpload = null
    replacementScope.value = null
    uploadChecklistName.value = ''
    uploadChecklistDomain.value = ''
    uploadChecklistAction.value = ''
    uploadChecklistSourceDomain.value = ''
  })

  // 上传会话的生命周期状态：这些状态下服务端还没有审核任务，可以被取消。
  const ACTIVE_UPLOAD_STATUSES = ['created', 'uploading', 'validating']
  // 服务端在“还没开始接收/还没入队”阶段拒绝的两种繁忙：可按 Retry-After 自动重试一次。
  const ADMISSION_CODES = new Set(['UPLOAD_BUSY', 'REVIEW_QUEUE_FULL'])
  // 基准过期后必须由用户核对新范围并重新提交。
  const STALE_BASIS_CODES = new Set(['REVIEW_RECHECK_BASIS_STALE', 'REVIEW_BASE_RUN_STALE'])
  // 该域已有轮次但没有提供基准时，不能自动改为更新。
  const BASIS_REQUIRED_CODES = new Set(['REVIEW_BASE_RUN_REQUIRED'])
  // 基准属于其他材料域：材料与基准不匹配，必须由用户重新选择，不能自动重传。
  const BASIS_DOMAIN_CODES = new Set(['REVIEW_BASE_RUN_DOMAIN_MISMATCH'])

  function isBasisConflict(code) {
    return STALE_BASIS_CODES.has(code) || BASIS_REQUIRED_CODES.has(code) || BASIS_DOMAIN_CODES.has(code)
  }

  async function requireFreshBasis(id, domain) {
    const base = await refreshLatestBasis(id, domain).catch(() => null)
    const latest = systemId.value === id && runs.value.find(row => row.id === base && (row.review_domain || row.domain) === domain)
    const summary = systems.value.find(row => row.id === id)?.domain_summaries?.[domain]
    const run = latest || (base && summary?.run_id === base ? summary : null)
    changedBasis.value = { id, domain, base, runNo: run?.run_no, status: run?.status, failed: run?.failed }
  }

  function isAdmissionError(info) {
    return info.status === 429 && ADMISSION_CODES.has(info.code)
  }

  // 取消期间的等待与重试用它跳出流程，避免被当成上传失败。
  function cancelledError() {
    const error = new Error('上传已取消')
    error.cancelled = true
    return error
  }

  function isCancelledError(error) {
    return Boolean(error?.cancelled)
  }

  // 可被取消打断的等待：AbortController 一旦中止立即返回，不等满整个 Retry-After。
  function waitFor(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve()
        return
      }
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal?.addEventListener('abort', done, { once: true })
    })
  }

  function assertNotCancelled(attempt) {
    if (lifetime.signal.aborted || attempt.cancelRequested || attempt.cancelled || attempt.controller.signal.aborted) {
      throw cancelledError()
    }
  }

  // 429 按服务端给的 Retry-After 等待后重试一次；等待期间用户取消要立刻停。
  async function waitBeforeRetry(attempt, info) {
    const seconds = info.retryAfter || 5
    const reason = info.code === 'REVIEW_QUEUE_FULL' ? '审核队列已满' : '上传接收繁忙'
    uploadStatus.value = `${reason}，${seconds} 秒后自动重试…`
    attempt.retryController = new AbortController()
    try {
      assertNotCancelled(attempt)
      await waitFor(seconds * 1000, attempt.retryController.signal)
    } finally {
      attempt.retryController = null
    }
    assertNotCancelled(attempt)
  }

  // 审核基准必须是**所选材料域**自己的最新轮次：用全局最近一轮会被服务端判为跨域基准；
  // 该域还没有轮次（新增材料域）时返回 null，提交时就不带 base_run_id。
  function domainBasisRunId(system, domain) {
    if (!system || !domain) return null
    return system.latest_runs_by_domain?.[domain] ?? null
  }

  // 基准过期说明该材料域已经有更新的一轮：刷新系统与轮次，让下一次提交带上该域新的基准
  // （同时更新页面上的轮次条、域集合与聚合汇总）。
  async function refreshLatestBasis(id, domain) {
    if (!id) return null
    // 同名候选可能来自工作台，并不等于当前详情系统。此时只刷新列表，避免打断其他系统的历史请求。
    if (systemId.value === id) {
      if (!await loadRuns(id)) return null
    } else {
      await loadSystems()
      if (systemsError.value) return null
    }
    const system = systems.value.find((item) => item.id === id) || null
    if (uploadSystem.value?.id === id && system) uploadSystem.value = system
    if (domain) return system?.latest_runs_by_domain?.[domain] ?? null
    return system?.latest_run_id ?? null
  }

  // 内容 PUT 的 429 重发前先确认会话还能写。
  // UPLOAD_BUSY 由请求准入中间件拒绝，会话仍是 created，可以重发；
  // 入队阶段才发现的队列已满会把会话标记为 failed，重发等于白传一次整包，只能让用户稍后手动重试。
  async function canResendContent(uploadId) {
    try {
      const { upload } = await fetchReviewUpload(uploadId, lifetime.signal)
      return upload.status === 'created'
    } catch (_error) {
      return false
    }
  }

  // 新系统、新增或切换材料域前的自检：目标域没有历史可参照，类别选错是最常见的失败原因；
  // 切换还会删除源域，所以要在上传前再次确认后果。更新已有域不需要再确认。
  function uploadChecklistActionFor({ mode, domain, system, domainAction }) {
    if (mode === 'new' && domain) return 'new_full'
    if (mode !== 'full' || !domain) return ''
    if (domainAction === 'switch_domain') return 'switch_domain'
    if (domainAction === 'add_domain') return 'add_domain'
    if (domainAction === 'update_domain') return ''
    // 旧调用没有显式 action 时，按目标域是否已有轮次判断。
    return domainBasisRunId(system, domain) ? '' : 'add_domain'
  }

  async function handleUpload(payload) {
    if (reviewSubmitting.value || uploadPreparing.value || uploadChecklistOpen.value || uploadRecoveryRequired.value) return
    const checklistAction = uploadChecklistActionFor(payload)
    if (checklistAction) {
      pendingSwitchUpload = payload
      uploadChecklistName.value = payload.system?.display_name || payload.system?.system_name || payload.systemName || ''
      replacementScope.value = checklistAction === 'switch_domain' ? {
        systemId: payload.system?.id, source: payload.sourceDomain, target: payload.domain,
        base: domainBasisRunId(payload.system, payload.sourceDomain),
      } : null
      uploadChecklistDomain.value = payload.domain
      uploadChecklistAction.value = checklistAction
      uploadChecklistSourceDomain.value = checklistAction === 'switch_domain' ? payload.sourceDomain : ''
      uploadChecklistOpen.value = true
      return
    }
    await startUploadRequest(payload)
  }

  async function startUploadRequest({ file, mode, contacts, domain, system, systemName, domainAction = '', sourceDomain = '', incremental = false }) {
    if (lifetime.signal.aborted || reviewSubmitting.value || uploadPreparing.value) return
    uploadNotice.value = ''
    const targetSystem = mode === 'new' ? null : system || uploadSystem.value || selectedSystem.value
    const targetSystemId = targetSystem?.id || null
    const requestedDomain = String(domain || '')
    // 基准按所选材料域取：更新已有域用目标域最新轮次；新增/切换不带目标基准。
    const domainBase = domainBasisRunId(targetSystem, requestedDomain)
    // 旧调用没有显式 action 时按目标域是否有轮次推断；新弹窗始终显式给出。
    let requestedAction = mode === 'full' ? String(domainAction || '') : ''
    if (mode === 'full' && !requestedAction) requestedAction = domainBase ? 'update_domain' : 'add_domain'
    const requestedSource = requestedAction === 'switch_domain' ? String(sourceDomain || '') : ''
    let targetBaseRunId = null
    if (mode === 'recheck') targetBaseRunId = domainBase
    else if (requestedAction === 'update_domain') targetBaseRunId = domainBase
    const sourceBaseRunId = requestedAction === 'switch_domain' ? domainBasisRunId(targetSystem, requestedSource) : null
    if (targetSystem) uploadSystem.value = targetSystem
    uploadPreparing.value = true
    try {
      if (readUploadSession()?.id) {
        await recoverUploadSession()
      }
      if (uploadConfirmation.value) return
      if (readUploadSession()?.id) {
        uploadError.value = '上次上传尚未结束或状态未确认，请先处理上次上传，再提交材料。'
        return
      }
    } finally {
      uploadPreparing.value = false
    }
    if (mode !== 'new' && !targetSystemId) {
      uploadError.value = '请先选择要提交的系统。'
      return
    }
    if (mode === 'full') {
      if (!requestedDomain) {
        uploadError.value = '请先选择本次材料对应的审核类别。'
        return
      }
      if (!['update_domain', 'add_domain', 'switch_domain'].includes(requestedAction)) {
        uploadError.value = '请选择本次是更新已有域、新增材料域，还是切换材料域。'
        return
      }
      if (requestedAction === 'update_domain' && !targetBaseRunId) {
        uploadError.value = '目标材料域已有历史但基准缺失，正在刷新，请重新确认后再提交。'
        await refreshLatestBasis(targetSystemId, requestedDomain).catch(() => null)
        return
      }
      if (requestedAction === 'add_domain' && domainBase) {
        uploadError.value = '目标材料域已存在，请改为更新该域，或选择其他目标域。'
        await refreshLatestBasis(targetSystemId, requestedDomain).catch(() => null)
        return
      }
      if (requestedAction === 'switch_domain') {
        if (!requestedSource) {
          uploadError.value = '请选择被替换的源域。'
          return
        }
        if (requestedSource === requestedDomain) {
          uploadError.value = '源域不能与目标域相同。'
          return
        }
        if (domainBase) {
          uploadError.value = '目标材料域已存在，不能切换；请改为更新该域，或选择其他目标域。'
          await refreshLatestBasis(targetSystemId, requestedDomain).catch(() => null)
          return
        }
        if (!sourceBaseRunId) {
          uploadError.value = '源域没有可用的最新轮次，正在刷新，请重新确认后再提交。'
          await refreshLatestBasis(targetSystemId, requestedSource).catch(() => null)
          return
        }
      }
    }
    if (mode === 'recheck' && !targetBaseRunId) {
      uploadError.value = '该系统还没有可复审的轮次，请先投递材料完成一次完整审核。'
      return
    }
    uploadError.value = ''
    uploadInvalidContactIds.value = []
    reviewSubmitting.value = true
    uploadProgress.value = 0
    uploadedBytes.value = 0
    uploadStatus.value = '正在创建上传会话…'
    uploadFileName.value = file.name
    uploadFileSize.value = file.size
    const attempt = { controller: new AbortController(), id: '', systemId: targetSystemId, domain: requestedDomain, domainAction: requestedAction, sourceDomain: requestedSource, cancelRequested: false, cancelled: false, cancelling: null, retryController: null, running: true, awaitingCancellation: false, queued: false }
    uploadAttempt = attempt
    try {
      await runUpload(attempt, { file, mode, contacts, domain: requestedDomain, systemName, systemId: targetSystemId,
        baseRunId: targetBaseRunId, domainAction: requestedAction, sourceDomain: requestedSource, sourceBaseRunId, incremental })
    } catch (error) {
      if (isCancelledError(error)) return
      // 取消期间内容请求必然报错，先等取消结果，只有确认取消成功才不显示上传失败。
      if (attempt.cancelling) await attempt.cancelling
      if (attemptRetired(attempt)) return
      await reportUploadFailure(attempt, error)
      if (attempt.cancelling) await attempt.cancelling
      if (attemptRetired(attempt)) return
      if (uploadError.value && !uploadOpen.value) {
        showToast({
          title: '上传失败或状态未确认',
          message: uploadError.value,
          tone: 'bad',
          icon: CircleX,
          action: { label: '查看上传', handler: () => { clearToast(); uploadOpen.value = true } },
        })
      }
    } finally {
      if (attempt.cancelling) await attempt.cancelling
      attempt.running = false
      if (uploadAttempt === attempt && !attempt.awaitingCancellation) {
        uploadAttempt = null
        reviewSubmitting.value = false
      }
    }
  }

  // 创建会话 → 上传内容 → 自动入队。整个过程复用同一个 attempt，
  // 否则前一次请求的 finally 会把新一次的状态提前清掉。
  async function runUpload(attempt, { file, mode, contacts, domain, systemName, systemId: targetSystemId,
    baseRunId: initialBaseRunId, domainAction = '', sourceDomain = '', sourceBaseRunId: initialSourceBaseRunId = null, incremental }) {
    const taskType = mode === 'recheck' ? 'recheck' : mode === 'full' ? 'existing_full' : 'new_full'
    const requestedDomain = String(domain || '')
    const requestedAction = mode === 'full' ? String(domainAction || '') : ''
    const requestedSource = requestedAction === 'switch_domain' ? String(sourceDomain || '') : ''
    // 新系统不登记系统身份：不带 system_id，改由 system_name 决定是新建还是归入同名系统。
    const payload = { task_type: taskType, file_name: file.name, file_size: file.size }
    if (targetSystemId) payload.system_id = targetSystemId
    if (requestedDomain) payload.domain = requestedDomain
    if (mode === 'new') payload.system_name = systemName
    // 操作意图只在已有系统的完整审核上出现；新系统与复审不能带域操作字段。
    if (requestedAction) payload.material_domain_action = requestedAction
    if (requestedAction === 'switch_domain' && requestedSource) payload.source_review_domain = requestedSource
    // 更新已有域冻结目标域最新轮次；新增/切换不传目标基准。切换另带源域基准。
    const baseRunId = mode === 'new' ? null : initialBaseRunId
    if (requestedAction === 'update_domain' && baseRunId && incremental === true) payload.incremental = true
    const sourceBaseRunId = requestedAction === 'switch_domain' ? initialSourceBaseRunId : null
    let retriesLeft = 1

    let session = null
    while (!session) {
      assertNotCancelled(attempt)
      try {
        const body = { ...payload, contacts: mode === 'new' ? (contacts || []) : [] }
        // 新增/切换必须省略 base_run_id（而不是传 null），服务端据此判断这不是目标域更新。
        if (baseRunId) body.base_run_id = baseRunId
        if (sourceBaseRunId) body.source_base_run_id = sourceBaseRunId
        session = await createReviewUpload(body, lifetime.signal)
      } catch (error) {
        const info = readErrorInfo(error)
        // 替换会移除源域历史。旧确认只对应原轮次，冲突时绝不能换成新基准重试。
        if (requestedAction === 'switch_domain' && info.code === 'REVIEW_SOURCE_BASE_RUN_STALE') {
          await refreshLatestBasis(targetSystemId, requestedSource).catch(() => null)
          throw error
        }
        if (isBasisConflict(info.code)) {
          // 复审范围和完整审核的基准都已经改变。只刷新，不使用新轮次重发旧请求。
          await requireFreshBasis(targetSystemId, requestedDomain)
          throw error
        }
        // 目标域已存在：刷新状态让用户改选，不能自动把切换降级成更新或新增。
        if (info.code === 'REVIEW_DOMAIN_ALREADY_EXISTS') {
          await refreshLatestBasis(targetSystemId, requestedDomain).catch(() => null)
          throw error
        }
        // 源域失效/被删除/基准不再命中：刷新后由用户重新确认。
        if (info.code === 'REVIEW_DOMAIN_SOURCE_INVALID') {
          await refreshLatestBasis(targetSystemId, requestedSource || null).catch(() => null)
          throw error
        }
        if (retriesLeft > 0 && isAdmissionError(info)) {
          retriesLeft -= 1
          await waitBeforeRetry(attempt, info)
          continue
        }
        throw error
      }
    }

    attempt.id = session.upload?.id || ''
    if (lifetime.signal.aborted) return
    if (!attempt.id) throw new Error('服务端未返回上传会话。')
    rememberUploadSession(attempt.id)
    if (attempt.cancelRequested) {
      await cancelUpload()
      attempt.awaitingCancellation = !attempt.cancelled && !attempt.queued
      if (attempt.awaitingCancellation) uploadStatus.value = '取消未确认，请重试取消上传。'
      return
    }

    uploadStatus.value = '正在上传材料…'
    const response = await putUploadContent(attempt, file)
    if (attempt.cancelling) await attempt.cancelling
    if (attemptRetired(attempt)) return
    // 含旧版 Office 文件的 ZIP：服务端暂存会话并列出清单，等用户确认后再入队（会话记录保留供刷新恢复）。
    if (!response.task?.id && response.upload?.status === 'awaiting_confirmation') {
      enterUploadConfirmation(response.upload, null, attempt.domainAction)
      return
    }
    if (!response.task?.id) throw new Error('服务端未返回审核任务。')
    uploadStatus.value = '上传完成，审核已排队。'
    attempt.queued = true
    forgetUploadSession(attempt.id)
    uploadOpen.value = false
    await registerReviewTask(response.task)
    showUploadQueuedToast(response.warning, response.task)
  }

  async function putUploadContent(attempt, file) {
    let retriesLeft = 1
    for (;;) {
      assertNotCancelled(attempt)
      try {
        return await uploadReviewContent(attempt.id, file, {
          signal: attempt.controller.signal,
          onProgress: ({ loaded, total }) => {
            uploadedBytes.value = loaded
            uploadProgress.value = total ? Math.min(100, Math.round((loaded * 100) / total)) : 0
            // 浏览器发完 ≠ 已入队：后面还要等校验和创建审核任务。
            if (total && loaded >= total) uploadStatus.value = '上传完成，正在校验并创建审核任务…'
          },
        })
      } catch (error) {
        if (isCancelledError(error)) throw error
        const info = readErrorInfo(error)
        // 切换在入队阶段发现源域基准变化：只刷新源域，不自动重传整包。
        if (info.code === 'REVIEW_SOURCE_BASE_RUN_STALE' && attempt.sourceDomain) {
          try {
            await refreshLatestBasis(attempt.systemId, attempt.sourceDomain)
          } catch (_error) {
            // 刷新失败不影响展示服务端给的失败原因。
          }
          throw error
        }
        if (info.code === 'REVIEW_DOMAIN_ALREADY_EXISTS' || info.code === 'REVIEW_DOMAIN_SOURCE_INVALID') {
          const refreshDomain = info.code === 'REVIEW_DOMAIN_SOURCE_INVALID' ? attempt.sourceDomain : attempt.domain
          try {
            await refreshLatestBasis(attempt.systemId, refreshDomain)
          } catch (_error) {
            // 刷新失败不影响展示服务端给的失败原因。
          }
          throw error
        }
        if (isBasisConflict(info.code)) {
          await requireFreshBasis(attempt.systemId, attempt.domain)
          throw error
        }
        if (retriesLeft > 0 && info.code === 'UPLOAD_BUSY' && await canResendContent(attempt.id)) {
          retriesLeft -= 1
          await waitBeforeRetry(attempt, info)
          continue
        }
        throw error
      }
    }
  }

  // 名单在提交前核验之后仍可能变动。上传接口的失效 ID 位于业务错误的 context 中。
  function markUploadContactConflict(error) {
    const detail = error?.response?.data?.detail
    if (detail?.code !== 'CONTACT_SELECTION_STALE') return false
    const ids = detail.context?.invalid_ids ?? detail.invalid_ids
    uploadInvalidContactIds.value = Array.isArray(ids) ? ids : []
    return true
  }

  function attemptRetired(attempt) {
    return lifetime.signal.aborted || uploadAttempt !== attempt || attempt.cancelled || attempt.queued
  }

  // 请求失败后的收尾：先查会话，能入队的接着跟踪，有业务原因的优先展示业务原因。
  async function reportUploadFailure(attempt, error) {
    if (lifetime.signal.aborted) return
    markUploadContactConflict(error)
    if (!attempt.id) {
      uploadError.value = readError(error, '未收到上传会话，ZIP 尚未发送。请检查网络后重试。')
      return
    }
    attempt.awaitingCancellation = false
    previousUploadCancellable.value = false
    let upload
    try {
      ({ upload } = await fetchReviewUpload(attempt.id, attempt.controller.signal))
      if (!upload || upload.id !== attempt.id) throw new Error('上传会话与请求不匹配。')
    } catch (lookupError) {
      if (attempt.cancelling) await attempt.cancelling
      if (attemptRetired(attempt)) return
      if (readErrorInfo(lookupError).status === 404) {
        forgetUploadSession(attempt.id)
        uploadError.value = '上传会话已不存在，请重新选择压缩包。'
        return
      }
      syncRecoveryRequired()
      uploadError.value = '上传状态尚未确认。请先核对上次状态，避免重复投递。'
      return
    }
    // 取消可能晚于查询开始、早于回包。已取消或已入队的会话不能被旧结果重新打开。
    if (attempt.cancelling) await attempt.cancelling
    if (attemptRetired(attempt)) return
    if (upload.review_task_id) {
      attempt.queued = true
      await adoptQueuedUpload({ id: attempt.id }, { taskId: upload.review_task_id })
      return
    }
    if (upload.status === 'awaiting_confirmation') {
      enterUploadConfirmation(upload, null, attempt.domainAction)
      return
    }
    if (upload.status === 'failed' || upload.status === 'cancelled') {
      forgetUploadSession(attempt.id)
      uploadError.value = upload.error_message ? `上传失败：${upload.error_message}` : readError(error, '上传未完成，请重新选择压缩包。')
      return
    }
    // 校验或传输还在继续时，只有用户明确取消且 GET 再次确认后才发送 DELETE。
    previousUploadCancellable.value = ACTIVE_UPLOAD_STATUSES.includes(upload.status)
    syncRecoveryRequired()
    uploadError.value = previousUploadCancellable.value
      ? '服务端尚未完成上传处理。可稍后核对状态，或取消上次上传后重选 ZIP。'
      : '上传状态尚未确认。请先核对上次状态，避免重复投递。'
  }

  function showUploadQueuedToast(warning, task, restoredLabel) {
    const count = task?.material_preflight?.issues?.length
    const reminder = count ? '发现 ' + count + ' 条材料提醒。' : ''
    const action = count
      ? { label: '查看明细', handler: () => { clearToast(); showMaterialNotice(task) } }
      : { label: '查看任务', handler: () => { clearToast(); showTasks() } }
    if (warning?.message) {
      // 202 带 warning 不是上传失败：文件和任务都已保存，只是审核服务暂未唤醒。
      showToast({
        title: '材料已上传，审核服务稍后唤醒',
        message: warning.message + reminder,
        tone: 'warn',
        icon: Clock3,
        action,
      })
      return
    }
    const message = restoredLabel ? '《' + restoredLabel + '》已进入审核队列，正在跟踪进度。' : '审核在后台执行，完成后会自动提示结果。'
    showToast({
      title: restoredLabel ? '已恢复上次上传' : '材料已上传，审核已排队',
      message: count ? reminder + '无需确认，审核会自动继续。' : message,
      tone: 'ok',
      icon: CircleCheck,
      action,
    })
  }

  // ---- 待确认上传（旧版 Office 文件确认）----

  // 进入待确认状态：ZIP 已由服务端暂存，会话记录保留到 sessionStorage，刷新后靠 GET 恢复同一份清单。
  function enterUploadConfirmation(upload, saved = null, expectedAction = '') {
    const id = upload?.id || saved?.id || ''
    if (!id) return
    if (uploadConfirmation.value?.id === id) {
      uploadOpen.value = true
      return
    }
    if (saved) {
      uploadMode.value = saved.mode || 'new'
      uploadSystem.value = systems.value.find((system) => system.id === saved.systemId) || null
      uploadSystemName.value = upload.requested_system_name || saved.systemName || ''
      uploadDomain.value = upload.requested_review_domain || saved.domain || ''
      uploadInitialDomainAction.value = upload.material_domain_action || saved.domainAction || ''
      uploadInitialSourceDomain.value = upload.source_review_domain || saved.sourceDomain || ''
    }
    // 以服务端暂存记录为准。不能用当前系统的最新轮次替代当时确认的源轮次。
    const intent = saved || uploadIntent(upload)
    const switching = expectedAction === 'switch_domain' || intent.domainAction === 'switch_domain'
    const replacement = switching && intent.domainAction === 'switch_domain' && intent.systemId
      && intent.sourceDomain && intent.domain && intent.sourceBaseRunId
      ? Object.freeze({ systemId: intent.systemId, source: intent.sourceDomain, target: intent.domain, base: intent.sourceBaseRunId })
      : null
    const basisConflict = switching && !replacement
    uploadConfirmation.value = {
      id,
      incremental: upload.incremental === true,
      replacement,
      basisConflict,
      fileName: upload?.file_name || uploadFileName.value || '材料',
      fileSize: Number(upload?.file_size || uploadFileSize.value) || 0,
      legacyOfficeFiles: Array.isArray(upload?.legacy_office_files) ? upload.legacy_office_files.filter(Boolean) : [],
      canContinue: !basisConflict && upload?.can_continue === true,
      restored: Boolean(saved),
      confirming: false,
      discarding: false,
      error: basisConflict ? '无法核对原始替换范围。' : '',
    }
    uploadError.value = ''
    uploadNotice.value = ''
    uploadStatus.value = ''
    uploadOpen.value = true
  }

  // 会话记录与待确认面板同步：记录还在但面板没开时才提示「取消上次上传」。
  function syncRecoveryRequired() {
    uploadRecoveryRequired.value = Boolean(readUploadSession()?.id) && !uploadConfirmation.value
  }

  // 释放待确认面板：清掉记录并给出后续提示（message 为空则不打扰）；确认入队、取消、过期都走这里。
  function releaseUploadConfirmation(confirmation, message, { notice = false } = {}) {
    forgetUploadSession(confirmation.id)
    if (uploadConfirmation.value?.id === confirmation.id) uploadConfirmation.value = null
    uploadStatus.value = ''
    if (message) {
      if (notice) uploadNotice.value = confirmation.contactConflict
        ? '已取消待确认上传。请重新选择失效的负责人，核对后重新上传。'
        : message
      else uploadError.value = message
    }
    syncRecoveryRequired()
  }

  const discardedUploadNotice = '已取消待确认上传，请重新选择压缩包。'

  // 确认/取消成功后发现任务已存在（幂等重试或响应丢失后接管）：注册任务并只提示一次。
  // 任务若已结束，走与轮询相同的终态入口，避免重复通知。
  // 一旦服务端返回任务编号，上传已经完成。之后任务被移除或暂时查不到都不能重传 ZIP。
  async function adoptQueuedUpload(confirmation, { task = null, taskId = '', warning = null, restoredLabel = '' } = {}) {
    if (lifetime.signal.aborted) return
    forgetUploadSession(confirmation.id)
    if (uploadConfirmation.value?.id === confirmation.id) uploadConfirmation.value = null
    uploadError.value = ''
    uploadNotice.value = ''
    uploadStatus.value = ''
    syncRecoveryRequired()
    uploadOpen.value = false
    if (!task?.id && taskId) {
      try {
        ({ task } = await fetchReviewTask(taskId, lifetime.signal))
        if (task?.id !== taskId) throw new Error('任务编号不匹配。')
      } catch (error) {
        if (lifetime.signal.aborted) return
        const gone = readErrorInfo(error).status === 404
        await refreshTaskLists().catch(() => null)
        showToast({
          title: gone ? '任务记录已变化' : '材料已入队',
          message: gone ? '材料已提交，关联任务已不可用。请在审核任务或系统历史中核对。' : '任务暂时查询失败，请在任务列表中核对，无需重复上传。',
          tone: 'warn', icon: Clock3,
          action: { label: '查看任务', handler: () => { clearToast(); showTasks() } },
        })
        return
      }
    }
    if (lifetime.signal.aborted) return
    if (task?.id && await adoptUploadedTask(task)) return
    showUploadQueuedToast(warning, task, restoredLabel)
  }

  // 「继续预审」：同一 ZIP 入队新任务并跳过旧格式文件；确认幂等，重试返回同一任务。
  async function confirmUploadContinuation(verifiedScope = null) {
    const confirmation = uploadConfirmation.value
    if (!confirmation?.canContinue || confirmation.confirming || confirmation.discarding) return
    const replacement = confirmation.replacement
    if (replacement && verifiedScope !== replacement) {
      if (uploadChecklistOpen.value) return
      pendingSwitchUpload = { confirmation }
      replacementScope.value = replacement
      uploadChecklistDomain.value = replacement.target
      uploadChecklistSourceDomain.value = replacement.source
      uploadChecklistAction.value = 'switch_domain'
      const system = systems.value.find(row => row.id === replacement.systemId)
      uploadChecklistName.value = system?.display_name || system?.system_name || `系统 ID ${replacement.systemId}`
      uploadChecklistOpen.value = true
      return
    }
    confirmation.confirming = true
    confirmation.error = ''
    try {
      const { upload, task, warning } = await confirmReviewUpload(confirmation.id, lifetime.signal)
      const taskId = task?.id || upload?.review_task_id
      if (!taskId) throw new Error('服务端未返回审核任务。')
      await adoptQueuedUpload(confirmation, { task, taskId, warning })
    } catch (error) {
      const { code } = readErrorInfo(error)
      if (code === 'REVIEW_UPLOAD_FILE_MISSING') {
        confirmation.fileMissing = true
        confirmation.canContinue = false
      } else if (isBasisConflict(code) || ['REVIEW_SOURCE_BASE_RUN_STALE', 'REVIEW_DOMAIN_SOURCE_INVALID', 'REVIEW_DOMAIN_ALREADY_EXISTS'].includes(code)) {
        confirmation.basisConflict = true
        confirmation.canContinue = false
        void refreshLatestBasis(replacement?.systemId || uploadSystem.value?.id, replacement?.source || uploadDomain.value).catch(() => null)
      } else if (markUploadContactConflict(error)) {
        // 暂存会话绑定原名单版本，继续预审无法修正负责人，须先释放旧会话。
        confirmation.contactConflict = true
        confirmation.canContinue = false
      }
      await reconcileUploadConfirmation(confirmation, error, '确认继续预审失败，请重试。')
    } finally {
      if (uploadConfirmation.value === confirmation) confirmation.confirming = false
    }
  }

  // 「修改后重新上传」：取消待确认会话并释放 ZIP；成功后表单值保留、清空文件选择，用户重新选包。
  // 防重入：确认或取消进行中时忽略再次触发。
  async function discardUploadConfirmation() {
    const confirmation = uploadConfirmation.value
    if (!confirmation || confirmation.confirming || confirmation.discarding) return
    confirmation.discarding = true
    confirmation.error = ''
    try {
      const { upload } = await cancelReviewUpload(confirmation.id, lifetime.signal)
      if (upload?.status !== 'cancelled') throw new Error('服务端未确认取消。')
      releaseUploadConfirmation(confirmation, discardedUploadNotice, { notice: true })
    } catch (error) {
      await reconcileUploadConfirmation(confirmation, error, '取消待确认上传失败，请重试。')
    } finally {
      if (uploadConfirmation.value === confirmation) confirmation.discarding = false
    }
  }

  // 确认或取消的响应丢失时，以同一个上传会话的状态为准。
  async function reconcileUploadConfirmation(confirmation, error, fallbackMessage) {
    let upload = null
    try {
      ({ upload } = await fetchReviewUpload(confirmation.id, lifetime.signal))
    } catch (lookupError) {
      if (readErrorInfo(lookupError).status === 404) {
        releaseUploadConfirmation(confirmation, '待确认上传已过期或不存在，请重新选择压缩包。')
        return
      }
      confirmation.error = `${readError(error, fallbackMessage)} 状态未确认，请稍后重试。`
      return
    }
    if (upload?.status === 'awaiting_confirmation') {
      // 队列满（429）等可重试错误：清单保留，按钮解除防重入后可再次确认。
      confirmation.error = readError(error, fallbackMessage)
      return
    }
    await settleUploadConfirmation(confirmation, upload)
  }

  async function settleUploadConfirmation(confirmation, upload) {
    if (upload?.review_task_id) {
      await adoptQueuedUpload(confirmation, { taskId: upload.review_task_id })
      return
    }
    if (upload?.status === 'cancelled') {
      releaseUploadConfirmation(confirmation, discardedUploadNotice, { notice: true })
      return
    }
    releaseUploadConfirmation(confirmation, upload?.error_message ? `待确认上传已失效：${upload.error_message}` : '待确认上传已失效，请重新选择压缩包。')
  }

  async function cancelUpload() {
    if (!reviewSubmitting.value) {
      uploadOpen.value = false
      return
    }
    const attempt = uploadAttempt
    if (!attempt || attemptRetired(attempt)) return false
    if (attempt.cancelling) return attempt.cancelling
    attempt.cancelRequested = true
    uploadStatus.value = '正在取消上传…'
    if (!attempt.id) {
      if (attempt.retryController) {
        attempt.cancelled = true
        attempt.retryController.abort()
        uploadOpen.value = false
      }
      return attempt.cancelled
    }
    attempt.cancelling = (async () => {
      try {
        // 先让服务端确认取消，再中止内容请求；重复取消是幂等的。
        const { upload } = await cancelReviewUpload(attempt.id, lifetime.signal)
        if (upload?.status !== 'cancelled') throw new Error('服务端未确认取消。')
        attempt.cancelled = true
        attempt.awaitingCancellation = false
        forgetUploadSession(attempt.id)
        attempt.controller.abort()
        attempt.retryController?.abort()
        uploadOpen.value = false
      } catch (error) {
        uploadError.value = readError(error, '取消上传失败，请重试。')
        try {
          const { upload } = await fetchReviewUpload(attempt.id, lifetime.signal)
          if (upload.review_task_id) {
            attempt.queued = true
            attempt.awaitingCancellation = false
            attempt.controller.abort()
            attempt.retryController?.abort()
            await adoptQueuedUpload({ id: attempt.id }, { taskId: upload.review_task_id })
          } else if (upload.status === 'cancelled' || (upload.status === 'failed' && upload.error_code !== 'UPLOAD_CLIENT_DISCONNECTED')) {
            attempt.cancelled = true
            attempt.awaitingCancellation = false
            forgetUploadSession(attempt.id)
            attempt.controller.abort()
            attempt.retryController?.abort()
            if (upload.status === 'cancelled') uploadOpen.value = false
            else {
              uploadError.value = `上传失败：${upload.error_message || '请重新提交材料。'}`
              uploadOpen.value = true
            }
          }
        } catch (lookupError) {
          if (readErrorInfo(lookupError).status === 404) {
            attempt.cancelled = true
            attempt.awaitingCancellation = false
            forgetUploadSession(attempt.id)
            attempt.controller.abort()
            attempt.retryController?.abort()
            uploadError.value = '上传会话已不存在，请重新提交材料。'
            uploadOpen.value = true
          }
        }
        attempt.cancelRequested = false
        if (!attempt.cancelled && !attempt.queued) {
          uploadStatus.value = attempt.running && !attempt.awaitingCancellation
            ? '取消未确认，正在等待上传结果…'
            : '取消未确认，请重试取消上传。'
        }
      }
    })()
    await attempt.cancelling
    attempt.cancelling = null
    if (!attempt.running && (attempt.cancelled || attempt.queued) && uploadAttempt === attempt) {
      uploadAttempt = null
      reviewSubmitting.value = false
    }
    return attempt.cancelled || attempt.queued
  }

  // 上传流程里查到已有审核任务时统一入口：已结束的沿用原终态通知（不登记，避免轮询再提示一次），
  // 进行中的照常进任务列表继续跟踪。返回 true 表示已按终态处理。
  async function adoptUploadedTask(task) {
    if (!task?.id) return false
    if (task.status === 'succeeded' || task.status === 'failed') {
      await handleTaskTerminal(task)
      return true
    }
    await registerReviewTask(task)
    return false
  }

  async function recoverUploadSession(cancelActive = false) {
    if (lifetime.signal.aborted) return
    if (uploadRecoveryPromise) return uploadRecoveryPromise
    const saved = readUploadSession()
    if (!saved?.id || reviewSubmitting.value) return
    uploadRecoveryRequired.value = true
    checkingPreviousUpload.value = true
    const shouldCancel = cancelActive && previousUploadCancellable.value
    previousUploadCancellable.value = false
    uploadRecoveryPromise = restoreUploadSession(saved, shouldCancel)
    try {
      await uploadRecoveryPromise
    } finally {
      uploadRecoveryPromise = null
      checkingPreviousUpload.value = false
      syncRecoveryRequired()
    }
  }

  async function restoreUploadSession(saved, cancelActive) {
    const confirmation = uploadConfirmation.value
    if (confirmation?.confirming || confirmation?.discarding) return
    let upload = null
    try {
      ({ upload } = await fetchReviewUpload(saved.id, lifetime.signal))
      if (lifetime.signal.aborted) return
      if (!upload || upload.id !== saved.id) throw new Error('返回的上传会话与当前记录不一致，请刷新核对。')
      saved = uploadIntent(upload)
    } catch (error) {
      if (confirmation && (uploadConfirmation.value !== confirmation || confirmation.confirming || confirmation.discarding)) return
      if (readErrorInfo(error).status === 404) {
        if (confirmation?.id === saved.id) {
          releaseUploadConfirmation(confirmation, '待确认上传已过期或不存在，请重新选择压缩包。')
        } else {
          forgetUploadSession(saved.id)
          uploadError.value = ''
          uploadNotice.value = '上次上传会话已过期，请重新选择 ZIP。'
          showToast({ title: '上次上传会话已过期', message: '请重新选择 ZIP 提交材料。', tone: 'warn' })
        }
      } else showUploadRecoveryError(error)
      return
    }

    if (confirmation && (uploadConfirmation.value !== confirmation || confirmation.confirming || confirmation.discarding)) return
    if (upload.status === 'awaiting_confirmation') {
      enterUploadConfirmation(upload, saved)
      return
    }
    if (confirmation?.id === saved.id) {
      await settleUploadConfirmation(confirmation, upload)
      return
    }

    if (cancelActive && (ACTIVE_UPLOAD_STATUSES.includes(upload.status) || upload.error_code === 'UPLOAD_CLIENT_DISCONNECTED')) {
      try {
        ({ upload } = await cancelReviewUpload(saved.id, lifetime.signal))
      } catch (_error) {
        // 多半是已经入队：重新查一次，以服务端状态为准，只重试这一次，不循环。
        try {
          ({ upload } = await fetchReviewUpload(saved.id, lifetime.signal))
        } catch (_error2) {
          showUploadRecoveryError(_error2)
          return
        }
      }
    }

    const label = upload.file_name || '材料'
    const retryAction = saved.mode ? {
      label: '重新提交',
      handler: () => { clearToast(); resumeSavedUpload(saved) },
    } : null

    if (ACTIVE_UPLOAD_STATUSES.includes(upload.status)) {
      previousUploadCancellable.value = true
      uploadError.value = cancelActive
        ? '上次上传尚未确认取消，请重试。'
        : '上次上传仍有未完成的会话。如果其他页面仍在上传，请等待；否则请取消上次上传后重新提交。'
      showToast({
        title: cancelActive ? '取消未确认' : '发现上次上传',
        message: `《${label}》${cancelActive ? '尚未确认取消。' : '仍有未完成的会话。'}如果其他页面仍在上传，请等待；否则可取消后重新提交。`,
        tone: 'warn',
        icon: Clock3,
        action: { label: '取消上次上传', handler: () => recoverUploadSession(true) },
      })
      return
    }

    if (upload.review_task_id) {
      await adoptQueuedUpload(saved, { taskId: upload.review_task_id, restoredLabel: label })
      return
    }

    if (upload.status === 'failed') {
      forgetUploadSession(saved.id)
      uploadError.value = upload.error_message || '上次上传未完成，请重新选择 ZIP。'
      const interrupted = upload.error_code === 'UPLOAD_INTERRUPTED'
      showToast({
        title: interrupted ? '上次上传被中断' : '上次上传失败',
        message: `《${label}》${upload.error_message || '上传未完成。'} 请重新选择 ZIP。`,
        tone: 'bad',
        icon: CircleX,
        action: retryAction,
      })
      return
    }

    if (upload.status === 'cancelled') {
      forgetUploadSession(saved.id)
      uploadError.value = ''
      uploadNotice.value = '上次上传已取消，请重新选择 ZIP。'
      showToast({
        title: '上次上传没有传完',
        message: `《${label}》已取消，请重新提交。`,
        tone: 'warn',
        icon: Clock3,
        action: retryAction,
      })
    }
  }

  function showUploadRecoveryError(error) {
    uploadError.value = readError(error, '上次上传状态查询失败，请稍后重试。')
    showToast({
      title: '上次上传状态查询失败',
      message: readError(error, '请稍后重试，上传记录已保留。'),
      tone: 'warn',
      icon: Clock3,
      action: { label: '重试查看', handler: () => recoverUploadSession() },
    })
  }

  // 恢复提示里的“重新提交”：先把系统选回来，复审才能取到最新基准；并把当时的审核类别带回去。
  async function resumeSavedUpload(saved) {
    if (saved.mode === 'new' || !saved.systemId) {
      openUpload('new', saved.domain, saved.systemName || '')
      return
    }
    try {
      // 只要把系统选回来供投递使用，不预取详情。
      selectSystemOnly(saved.systemId)
    } catch (_error) {
      // 系统已不存在时仍按原类型打开弹窗，由提交时的校验给出提示。
    }
    // 恢复当时的操作意图；源域已不存在时弹窗会要求重新选择，不静默改成新增。
    openUpload(saved.mode, saved.domain, '', {
      action: saved.domainAction || '',
      sourceDomain: saved.sourceDomain || '',
    })
  }

  return {
    uploadOpen, uploadChecklistOpen, uploadChecklistDomain, uploadChecklistAction, uploadChecklistSourceDomain,
    openTemplates, uploadTemplateDomain, uploadChecklistName, replacementScope, staleReplacement,
    uploadTemplateOpen, uploadMode, uploadDomain, uploadSystemName, uploadInitialDomainAction, uploadInitialSourceDomain,
    changedBasis, uploadError, uploadInvalidContactIds, uploadNotice, reviewSubmitting, uploadPreparing, uploadRecoveryRequired,
    previousUploadCancellable, checkingPreviousUpload,
    uploadProgress, uploadedBytes, uploadStatus, uploadFileName, uploadFileSize, uploadSystem, uploadConfirmation,
    uploadAwaitingConfirmation, openUpload, confirmUploadChecklist, handleUpload, cancelUpload, recoverUploadSession,
    confirmUploadContinuation, discardUploadConfirmation,
  }
}
