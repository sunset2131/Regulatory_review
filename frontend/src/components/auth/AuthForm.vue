<template>
  <main
    class="flex h-full overflow-y-auto bg-[color:var(--color-canvas)] px-4 py-6 sm:py-10"
    @keydown.esc="onEscape"
  >
    <section class="m-auto w-full max-w-md shrink-0 lg:max-w-[54rem]" aria-labelledby="auth-title">
      <Card class="grid grid-cols-1 gap-0 overflow-hidden p-0 lg:grid-cols-[0.92fr_1.08fr]">
        <header class="flex items-center gap-3 bg-[color:var(--color-primary-soft)] px-5 py-4 text-[color:var(--color-primary-active)] sm:px-8 lg:flex-col lg:items-start lg:gap-6 lg:p-10">
          <div class="flex items-center gap-3">
            <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <ShieldCheck :size="24" aria-hidden="true" />
            </span>
            <p class="text-base font-semibold tracking-wide lg:text-xl">纳管材料预审平台</p>
          </div>
          <svg class="my-auto hidden w-full self-center lg:block" viewBox="0 0 312 258" fill="none" aria-hidden="true">
            <g stroke="var(--color-primary-border)">
              <path d="M0 44H312M0 214H312M36 0V258M276 0V258" stroke-dasharray="4 6" />
              <circle cx="36" cy="44" r="4" fill="var(--color-card)" />
              <circle cx="276" cy="214" r="4" fill="var(--color-card)" />
              <rect x="72" y="39" width="141" height="182" rx="10" fill="var(--color-primary-border)" transform="rotate(-10 142 130)" />
              <rect x="81" y="35" width="141" height="182" rx="10" fill="var(--color-card)" transform="rotate(-5 152 126)" />
              <rect x="92" y="31" width="141" height="182" rx="10" fill="var(--color-card)" />
            </g>
            <g stroke-linecap="round" stroke-linejoin="round">
              <path d="M115 54H155" stroke="var(--color-primary)" stroke-width="7" />
              <path d="M115 70H210" stroke="var(--color-primary-border)" stroke-width="3" />
              <path d="M143 97H204M143 129H192M143 161H170" stroke="var(--color-primary-border)" stroke-width="6" />
              <path d="m114 97 5 5 10-11m-15 38 5 5 10-11m-15 38 5 5 10-11" stroke="var(--color-primary)" stroke-width="3" />
              <circle cx="222" cy="187" r="38" fill="var(--color-primary)" stroke="var(--color-card)" stroke-width="5" />
              <path d="m206 187 11 11 21-23" stroke="var(--color-on-primary)" stroke-width="6" />
            </g>
          </svg>
        </header>

        <div class="min-w-0 self-center p-5 sm:p-8 lg:p-10">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h1 id="auth-title" class="text-2xl font-semibold tracking-tight">{{ title }}</h1>
            <Badge variant="secondary">{{ modeBadge }}</Badge>
          </div>
          <p v-if="subtitle" class="mt-2 text-sm leading-6 break-words text-muted-foreground">{{ subtitle }}</p>

          <Alert
            v-if="notice"
            role="status"
            class="mt-4"
            :variant="noticeTone === 'ok' ? 'success' : 'info'"
          >
            <CheckCircle2 v-if="noticeTone === 'ok'" aria-hidden="true" />
            <Info v-else aria-hidden="true" />
            <AlertDescription class="text-inherit">{{ notice }}</AlertDescription>
          </Alert>

          <form
            class="mt-6 space-y-5"
            novalidate
            @compositionstart="composing = true"
            @compositionend="composing = false"
            @focusout="composing = false"
            @submit.prevent="submit"
          >
            <!-- 账号输入（仅登录态显示） -->
            <Field v-if="mode === 'login'" class="gap-1.5" :data-invalid="fieldError?.key === 'username' || undefined">
              <FieldLabel for="auth-username">账号</FieldLabel>
              <div class="relative flex items-center">
                <UserRound :size="16" class="pointer-events-none absolute left-3 z-10 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="auth-username"
                  ref="usernameInput"
                  v-model="account"
                  class="h-11 w-full pl-10 max-sm:text-base"
                  name="username"
                  placeholder="请输入管理员账号"
                  autocomplete="username"
                  autocapitalize="none"
                  spellcheck="false"
                  :aria-invalid="fieldError?.key === 'username' || undefined"
                  :aria-describedby="fieldError?.key === 'username' ? 'auth-field-error' : undefined"
                  required
                  :disabled="busy"
                  @update:model-value="onFieldInput"
                />
              </div>
              <FieldError v-if="fieldError?.key === 'username'" id="auth-field-error">{{ fieldError.message }}</FieldError>
            </Field>
            <input v-else type="hidden" name="username" autocomplete="username" :value="props.username">

            <!-- 密码字段组 -->
            <Field v-for="field in fields" :key="field.key" class="gap-1.5" :data-invalid="fieldError?.key === field.key || undefined">
              <FieldLabel :for="`auth-${field.key}`">{{ field.label }}</FieldLabel>
              <div class="relative flex items-center">
                <component
                  :is="field.key === 'new_password' || field.key === 'confirm_password' ? KeyRound : Lock"
                  :size="16"
                  class="pointer-events-none absolute left-3 z-10 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  :id="`auth-${field.key}`"
                  :ref="(element) => { inputs[field.key] = element }"
                  v-model="values[field.key]"
                  class="h-11 w-full pr-12 pl-10 max-sm:text-base"
                  :type="shown[field.key] ? 'text' : 'password'"
                  :name="field.key"
                  :placeholder="field.placeholder"
                  :autocomplete="field.auto"
                  :aria-invalid="fieldError?.key === field.key || undefined"
                  :aria-describedby="fieldError?.key === field.key ? 'auth-field-error' : field.key === 'new_password' ? 'auth-password-hint' : undefined"
                  autocapitalize="none"
                  spellcheck="false"
                  required
                  :disabled="busy"
                  @update:model-value="onFieldInput"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="absolute right-1 size-9 text-muted-foreground max-sm:right-0 max-sm:size-11"
                  :aria-label="`${shown[field.key] ? '隐藏' : '显示'}${field.label}`"
                  :disabled="busy"
                  @click="shown[field.key] = !shown[field.key]"
                >
                  <EyeOff v-if="shown[field.key]" :size="16" aria-hidden="true" />
                  <Eye v-else :size="16" aria-hidden="true" />
                </Button>
              </div>

              <FieldError v-if="fieldError?.key === field.key" id="auth-field-error">{{ fieldError.message }}</FieldError>

              <!-- 新密码实时规则校验清单 -->
              <div
                v-else-if="field.key === 'new_password'"
                id="auth-password-hint"
                class="rounded-md bg-muted px-3 py-2"
              >
                <ul class="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  <li
                    v-for="rule in passwordChecks"
                    :key="rule.key"
                    class="inline-flex items-center gap-1"
                    :class="rule.ok ? 'font-medium text-[color:var(--color-ok)]' : 'text-slate-500'"
                  >
                    <CheckCircle2 v-if="rule.ok" :size="12" class="shrink-0" aria-hidden="true" />
                    <Circle v-else :size="12" class="shrink-0 text-slate-300" aria-hidden="true" />
                    <span class="sr-only">{{ rule.ok ? '满足' : '未满足' }}</span>
                    <span>{{ rule.label }}</span>
                  </li>
                </ul>
              </div>

              <!-- 确认密码实时一致反馈 -->
              <p
                v-else-if="field.key === 'confirm_password' && values.confirm_password"
                class="inline-flex items-center gap-1 text-xs font-medium" role="status"
                :class="confirmMatched ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-warn)]'"
              >
                <CheckCircle2 v-if="confirmMatched" :size="13" aria-hidden="true" />
                <AlertCircle v-else :size="13" aria-hidden="true" />
                <span>{{ confirmMatched ? '两次输入的新密码一致' : '两次输入的新密码尚未一致' }}</span>
              </p>
            </Field>

            <Alert v-if="error" variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{{ error }}</AlertDescription>
            </Alert>

            <div class="space-y-2.5 pt-1">
              <Button type="submit" class="h-11 w-full" :disabled="busy">
                {{ busy ? '正在处理…' : submitLabel }}
                <ArrowRight v-if="mode === 'login' && !busy" aria-hidden="true" />
              </Button>
              <Button
                v-if="mode !== 'login'"
                type="button"
                variant="outline"
                class="h-11 w-full"
                :disabled="busy"
                @click="emit(mode === 'initial' ? 'logout' : 'cancel')"
              >
                {{ mode === 'initial' ? '退出登录' : '返回工作台' }}
              </Button>
            </div>
          </form>
        </div>
      </Card>
    </section>
  </main>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import {
  AlertCircle, ArrowRight, CheckCircle2, Circle, Eye, EyeOff, Info, KeyRound, Lock, ShieldCheck, UserRound,
} from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

const props = defineProps({
  mode: { type: String, required: true },
  username: { type: String, default: 'admin' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  notice: { type: String, default: '' },
  noticeTone: { type: String, default: 'info' },
})
const emit = defineEmits(['submit', 'clear-error', 'cancel', 'logout'])

const composing = ref(false)
const account = ref(props.username || 'admin')
const usernameInput = ref(null)
const values = reactive({ password: '', current_password: '', new_password: '', confirm_password: '' })
const shown = reactive({})
const inputs = {}
const fieldError = ref(null)

const title = computed(() => ({
  login: '登录工作台',
  initial: '设置新密码',
  change: '修改管理员密码',
})[props.mode])

const subtitle = computed(() => ({
  login: '',
  initial: '首次登录须修改初始或临时密码后，方可进入工作台。',
  change: `当前账号：${props.username}。保存成功后将退出所有设备并重新登录。`,
})[props.mode])

const modeBadge = computed(() => ({
  login: '安全认证',
  initial: '首次登录',
  change: '账号安全',
})[props.mode])

const submitLabel = computed(() => ({
  login: '登录',
  initial: '保存并进入工作台',
  change: '保存并重新登录',
})[props.mode])

const fields = computed(() => {
  if (props.mode === 'login') {
    return [{ key: 'password', label: '密码', auto: 'current-password', placeholder: '请输入登录密码' }]
  }
  const next = [
    { key: 'new_password', label: '新密码', auto: 'new-password', placeholder: '请输入新密码' },
    { key: 'confirm_password', label: '确认新密码', auto: 'new-password', placeholder: '请再次输入新密码' },
  ]
  if (props.mode === 'change') {
    next.unshift({ key: 'current_password', label: '当前密码', auto: 'current-password', placeholder: '请输入当前密码' })
  }
  return next
})

const passwordChecks = computed(() => {
  const pwd = values.new_password
  const len = Array.from(pwd).length
  const checks = [
    { key: 'len', label: '8–128 位字符', ok: len >= 8 && len <= 128 },
    { key: 'upper', label: '含大写字母', ok: /[A-Z]/.test(pwd) },
    { key: 'lower', label: '含小写字母', ok: /[a-z]/.test(pwd) },
  ]
  if (props.mode === 'change') {
    checks.push({ key: 'diff', label: '不同于当前密码', ok: Boolean(pwd) && pwd !== values.current_password })
  }
  return checks
})

const confirmMatched = computed(() => Boolean(values.confirm_password) && values.new_password === values.confirm_password)

function clearFieldError() {
  fieldError.value = null
}

function onFieldInput() {
  clearFieldError()
  if (props.error) emit('clear-error')
}

function showFieldError(key, message) {
  fieldError.value = { key, message }
  if (key === 'username') {
    usernameInput.value?.focus()
  } else {
    inputs[key]?.focus()
  }
}

function onEscape(event) {
  if (!event.isComposing && event.keyCode !== 229 && !composing.value && props.mode === 'change' && !props.busy) emit('cancel')
}

function submit() {
  if (props.busy || composing.value) return
  clearFieldError()
  if (props.mode === 'login') {
    const trimmed = account.value.trim()
    if (!trimmed) return showFieldError('username', '请输入账号。')
    if (!values.password) return showFieldError('password', '请输入密码。')
    emit('submit', { username: trimmed, password: values.password })
    return
  }
  const { current_password, new_password, confirm_password } = values
  if (props.mode === 'change' && !current_password) {
    return showFieldError('current_password', '请输入当前密码。')
  }
  const length = Array.from(new_password).length
  if (length < 8 || length > 128) return showFieldError('new_password', '请输入 8–128 个字符。')
  if (!/[A-Z]/.test(new_password) || !/[a-z]/.test(new_password)) {
    return showFieldError('new_password', '请输入至少一个大写和一个小写英文字母。')
  }
  if (new_password === 'admin') return showFieldError('new_password', '新密码不能使用默认初始密码。')
  if (props.mode === 'change' && new_password === current_password) {
    return showFieldError('new_password', '新密码不能与当前密码相同。')
  }
  if (new_password !== confirm_password) return showFieldError('confirm_password', '两次输入的新密码不一致。')
  emit('submit', {
    ...(props.mode === 'change' ? { current_password } : {}),
    new_password,
    confirm_password,
  })
}

onMounted(() => {
  if (!window.matchMedia('(pointer: fine)').matches) return
  if (props.mode === 'login' && !account.value.trim()) {
    usernameInput.value?.focus()
    return
  }
  inputs[fields.value[0].key]?.focus()
})

watch(() => props.error, async (message) => {
  if (!message.startsWith('账号或密码错误') && !message.startsWith('当前密码不正确')) return
  const key = props.mode === 'login' ? 'password' : 'current_password'
  shown[key] = false
  await nextTick()
  inputs[key]?.focus()
  inputs[key]?.select()
})
</script>
