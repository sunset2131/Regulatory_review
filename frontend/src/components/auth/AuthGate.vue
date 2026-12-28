<template>
  <App
    v-if="state === 'authenticated'"
    v-show="!changingPassword && !checkingReturn"
    ref="workspace"
    :key="username"
    :interaction-paused="changingPassword"
    :username="username"
    @change-password="openPasswordChange"
    @logout="signOut"
  />
  <AuthForm
    v-if="formMode"
    v-show="!checkingReturn"
    :key="formMode + username"
    :mode="formMode"
    :username="username"
    :busy="Boolean(action)"
    :error="formError"
    :notice="notice"
    :notice-tone="noticeTone"
    @submit="submitForm"
    @clear-error="clearFormError"
    @cancel="closePasswordChange"
    @logout="signOut"
  />
  <component :is="checkingReturn ? 'dialog' : 'main'" v-if="state === 'checking' || checkingReturn"
    ref="sessionStatus" aria-label="校验登录状态" @cancel.prevent @keydown.stop
    class="pointer-events-auto m-0 flex h-dvh max-h-none w-full max-w-none overflow-y-auto border-0 bg-[color:var(--color-canvas)] px-4 py-8 text-foreground">
    <Card class="m-auto w-full max-w-sm items-center gap-4 p-7 text-center" aria-label="登录状态校验">
      <span class="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ShieldCheck :size="24" aria-hidden="true" />
      </span>
      <p class="text-base font-semibold">纳管材料预审平台</p>
      <template v-if="checkError">
        <Alert variant="destructive" class="text-left">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{{ checkError }}</AlertDescription>
        </Alert>
        <Button type="button" class="h-11 w-full" @click="refreshSession(true, checkingReturn)">
          <RefreshCw aria-hidden="true" />
          重新检查连接
        </Button>
      </template>
      <p v-else role="status" class="text-sm text-muted-foreground">正在校验登录状态…</p>
    </Card>
  </component>

  <Alert
    v-if="state === 'authenticated' && !changingPassword && !checkingReturn && formError"
    variant="destructive"
    class="fixed inset-x-3 bottom-4 z-50 w-auto pr-14 shadow-md sm:left-auto sm:right-5 sm:max-w-md"
  >
    <AlertCircle aria-hidden="true" />
    <AlertDescription>{{ formError }}</AlertDescription>
    <Button
      type="button"
      variant="ghost"
      size="icon"
      class="absolute top-1/2 right-1 -translate-y-1/2"
      aria-label="关闭提示"
      @click="clearFormError"
    >
      <X aria-hidden="true" />
    </Button>
  </Alert>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { AlertCircle, RefreshCw, ShieldCheck, X } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  changeAdminPassword, fetchAuthSession, loginAdmin, logoutAdmin, observeBusinessAuthFailure, setDisplayedAccount,
} from '../../api'
import AuthForm from './AuthForm.vue'
import { useDialogKeys } from '../../composables/useModalFocus'

useDialogKeys()

const App = defineAsyncComponent(() => import('../../App.vue'))
const workspace = ref(null)
const sessionStatus = ref(null)
const checkingReturn = ref(false)
const states = ['anonymous', 'password_change_required', 'authenticated']
const state = ref('checking')
const username = ref('admin')
const changingPassword = ref(false)
const formError = ref('')
const checkError = ref('')
const notice = ref('')
const noticeTone = ref('info')
const action = ref('')
let check = null
let timer = null
let errorToastTimer = null
let unobserve = null
let stateBeforeCache = null

const formMode = computed(() => {
  if (state.value === 'anonymous') return 'login'
  if (state.value === 'password_change_required') return 'initial'
  if (state.value === 'authenticated' && changingPassword.value) return 'change'
  return ''
})

function clearErrorToastTimer() {
  if (errorToastTimer !== null) {
    window.clearTimeout(errorToastTimer)
    errorToastTimer = null
  }
}

function clearFormError() {
  clearErrorToastTimer()
  formError.value = ''
}

function setTransientAuthError(message) {
  clearErrorToastTimer()
  formError.value = message
  if (state.value === 'authenticated' && !changingPassword.value && message) {
    errorToastTimer = window.setTimeout(() => {
      formError.value = ''
      errorToastTimer = null
    }, 6000)
  }
}

function applySession(session, { previous = state.value, expiredNotice = true, customNotice = '', customTone = 'info' } = {}) {
  if (!states.includes(session?.state)) throw new Error('Invalid session response')
  // A previous session can leave the address on /settings, including under a proxy prefix.
  // Preserve a deliberate refresh of the current session, but never inherit another login's page.
  const entering = previous === 'anonymous' || previous === 'password_change_required'
    || (previous === 'authenticated' && username.value !== session.username)
  if (entering && session.state === 'authenticated' && /\/settings\/?$/.test(location.pathname)) {
    window.history.replaceState(null, '', location.pathname.replace(/settings\/?$/, ''))
  }
  if (session.state !== previous || (session.username || 'admin') !== username.value) {
    changingPassword.value = false
    clearFormError()
    if (customNotice) {
      notice.value = customNotice
      noticeTone.value = customTone
    } else if (
      expiredNotice
      && session.state === 'anonymous'
      && (previous === 'authenticated' || previous === 'password_change_required')
    ) {
      notice.value = '登录已过期，请重新登录。'
      noticeTone.value = 'info'
    } else {
      notice.value = ''
      noticeTone.value = 'info'
    }
  } else if (customNotice) {
    notice.value = customNotice
    noticeTone.value = customTone
  }
  state.value = session.state
  username.value = session.username || 'admin'
  setDisplayedAccount(session.state === 'authenticated' ? username.value : null)
  checkError.value = ''
  checkingReturn.value = false
}

function stopCheck() {
  check?.controller.abort()
  check = null
}

function refreshSession(strict = false, onReturn = false) {
  if (action.value) return
  // 后台定时检查可能早于其他标签页切换账号。返回前台必须用本次检查的结果。
  if (onReturn && check && !check.onReturn) stopCheck()
  if (check) {
    check.strict ||= strict
    return
  }
  const request = { controller: new AbortController(), strict, onReturn }
  check = request
  if (onReturn) {
    workspace.value?.pauseTaskRefresh()
    checkingReturn.value = true
    // 原生模态层同时遮盖 Teleport 弹层及已打开的历史对话框。失败时仍能操作重试按钮。
    nextTick(() => {
      if (checkingReturn.value && sessionStatus.value && !sessionStatus.value.open) sessionStatus.value.showModal()
    })
  }
  checkError.value = ''
  fetchAuthSession(request.controller.signal).then((session) => {
    if (check !== request) return
    const sameAccount = state.value === 'authenticated' && session.state === 'authenticated'
      && username.value === (session.username || 'admin')
    applySession(session, { previous: stateBeforeCache ?? state.value })
    stateBeforeCache = null
    // 换号后新 App 自行首载，不能让旧实例借新身份刷新。
    if (onReturn && sameAccount && !document.hidden) workspace.value?.resumeTaskRefresh()
  }).catch((error) => {
    if (check !== request || (!request.strict && state.value !== 'checking')) return
    if (!onReturn) {
      stateBeforeCache ??= state.value
      state.value = 'checking'
    }
    checkError.value = error.response?.data?.detail?.code === 'AUTH_HTTPS_REQUIRED'
      ? '请使用 HTTPS 地址访问平台。首次登录请从服务器本机打开。'
      : '暂时无法确认登录状态，请检查网络后重试。'
  }).finally(() => {
    if (check === request) check = null
  })
}

function recheckBusinessSession() {
  refreshSession(true)
}

function checkVisibleSession() {
  if (!document.hidden && !checkingReturn.value && state.value !== 'anonymous') refreshSession()
}

function pauseWorkspace() {
  if (state.value !== 'authenticated') return
  if (check?.onReturn) stopCheck()
  workspace.value?.pauseTaskRefresh()
}

function verifyOnReturn() {
  if (document.hidden) return pauseWorkspace()
  if (state.value === 'authenticated') refreshSession(true, true)
  else checkVisibleSession()
}

function handlePageHide(event) {
  if (!event.persisted) return
  stopCheck()
  checkingReturn.value = false
  stateBeforeCache = state.value
  state.value = 'checking'
  changingPassword.value = false
  clearFormError()
}

function handlePageShow(event) {
  if (event.persisted) refreshSession(true)
}

function openPasswordChange() {
  if (action.value) return
  clearFormError()
  notice.value = ''
  changingPassword.value = true
}

function closePasswordChange() {
  if (action.value) return
  changingPassword.value = false
  clearFormError()
  nextTick(() => document.getElementById('workspace-account')?.focus({ preventScroll: true }))
}

function authError(error, mode) {
  const status = error.response?.status
  const detail = error.response?.data?.detail
  const code = detail?.code
  if (code === 'AUTH_CURRENT_PASSWORD_INVALID') return '当前密码不正确。'
  if (code === 'AUTH_BOOTSTRAP_LOCAL_ONLY') return '请在服务器本机登录并修改初始或临时密码。'
  if (status === 429) return '操作过于频繁，请稍后重试。'
  if (mode === 'login' && status === 401) return '账号或密码错误。'
  if (status === 401) return '登录已过期，请重新登录。'
  if (status === 403) return '当前入口无法执行此操作，请确认使用 HTTPS 和平台页面。'
  if (code === 'AUTH_PASSWORD_REUSED') return '新密码须与初始密码和当前密码不同。'
  if (code === 'AUTH_PASSWORD_LENGTH' || code === 'AUTH_PASSWORD_CASE') return detail.message
  if (status === 400 || status === 422) return mode === 'login' ? '请检查账号和密码。' : '请检查新密码与确认输入。'
  if (status === 503) return '登录服务暂不可用，请联系服务器管理员。'
  return mode === 'logout' ? '退出失败，请检查网络后重试。' : '操作暂未完成，请检查网络后重试。'
}

async function submitForm(payload) {
  const mode = formMode.value
  if (!mode || action.value) return
  stopCheck()
  action.value = mode
  clearFormError()
  notice.value = ''
  let checkAfterError = false
  try {
    const session = mode === 'login' ? await loginAdmin(payload) : await changeAdminPassword(payload)
    applySession(session, {
      expiredNotice: false,
      customNotice: mode === 'change' ? '密码已修改，请使用新密码登录。' : '',
      customTone: mode === 'change' ? 'ok' : 'info',
    })
  } catch (error) {
    formError.value = authError(error, mode)
    checkAfterError = mode !== 'login' && [401, 403].includes(error.response?.status)
  } finally {
    action.value = ''
    if (checkAfterError) refreshSession(true)
  }
}

async function signOut() {
  if (action.value) return
  stopCheck()
  action.value = 'logout'
  clearFormError()
  let checkAfterError = false
  try {
    applySession(await logoutAdmin(), { expiredNotice: false })
  } catch (error) {
    setTransientAuthError(authError(error, 'logout'))
    checkAfterError = true
  } finally {
    action.value = ''
    if (checkAfterError) refreshSession(true)
  }
}

onMounted(() => {
  unobserve = observeBusinessAuthFailure(recheckBusinessSession)
  document.addEventListener('visibilitychange', verifyOnReturn)
  window.addEventListener('blur', pauseWorkspace)
  window.addEventListener('focus', verifyOnReturn)
  window.addEventListener('popstate', checkVisibleSession)
  window.addEventListener('pagehide', handlePageHide)
  window.addEventListener('pageshow', handlePageShow)
  timer = window.setInterval(checkVisibleSession, 30000)
  refreshSession(true)
})

onBeforeUnmount(() => {
  stopCheck()
  clearErrorToastTimer()
  unobserve?.()
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', verifyOnReturn)
  window.removeEventListener('blur', pauseWorkspace)
  window.removeEventListener('focus', verifyOnReturn)
  window.removeEventListener('popstate', checkVisibleSession)
  window.removeEventListener('pagehide', handlePageHide)
  window.removeEventListener('pageshow', handlePageShow)
})
</script>
