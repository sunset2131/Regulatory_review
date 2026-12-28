<template>
  <!-- 容器托管的只读字段：不渲染任何编辑控件，避免误入草稿或 .env 保存 -->
  <SettingsManagedField v-if="readOnly" :field="field" />

  <Field
    v-else-if="type === 'checkbox'"
    orientation="horizontal"
    :data-invalid="Boolean(error)"
    :id="`${inputId}-field`"
    tabindex="-1"
    class="settings-checkbox-row md:col-span-2"
    :class="[
      error && 'is-error',
      isDirty && !error && 'is-dirty',
      field.status === 'deprecated' && 'opacity-65',
    ]"
  >
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-1.5">
        <FieldLabel :for="inputId" class="min-w-0 [overflow-wrap:anywhere]">
          {{ field.label || field.key }}
        </FieldLabel>
        <Badge :variant="sourceVariant">{{ source }}</Badge>
        <Badge v-if="isDirty" variant="info">未保存</Badge>
        <Badge v-if="statusText" variant="warn">{{ statusText }}</Badge>
      </div>
      <p :id="`${inputId}-hint`" class="settings-field__hint mt-0.5">
        <code class="font-mono text-xs text-slate-400">{{ field.key }}</code>
        <span v-if="live && isDirty && !processSource"> · 当前生效值 {{ displayValue(field.value) }}</span>
        <template v-if="!viewer && processSource"> · 现用值由部署环境控制，保存将更新 .env 备用值</template>
        <template v-if="restoring">
          · <span class="font-medium text-blue-600">保存时将恢复文件配置</span>
          <Button :id="`${inputId}-undo`" type="button" variant="link" size="sm" class="ml-1.5 h-auto px-0 text-xs" :disabled="busy" @click="undo">撤销恢复</Button>
        </template>
        <template v-else-if="canRestore">
          · <Button type="button" variant="link" size="sm" class="h-auto px-0 text-xs" :disabled="disabled" @click="restoreFile">清除设置覆盖</Button>
        </template>
      </p>

      <!-- 非热生效或部署覆写时的当前/待生效对比 -->
      <dl v-if="!viewer && (!live || processSource)" class="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
        <div class="settings-mini-tile">
          <dt class="text-xs text-slate-500">当前生效值</dt>
          <dd class="mt-0.5 font-semibold text-slate-800">{{ displayValue(field.value) }}</dd>
        </div>
        <div class="settings-mini-tile" :class="pending && 'is-pending'">
          <dt class="text-xs" :class="pending ? 'text-amber-700' : 'text-slate-500'">{{ processSource ? '文件备用值' : '待生效值' }}</dt>
          <dd class="mt-0.5 font-semibold" :class="pending ? 'text-amber-900' : 'text-slate-700'">{{ processSource ? standbyDisplay : nextDisplay }}</dd>
        </div>
      </dl>

      <FieldError v-if="error" :id="errorId" class="[overflow-wrap:anywhere]">{{ error }}</FieldError>
    </div>

    <Checkbox
      :id="inputId"
      class="mx-2 size-5"
      :model-value="editableValue ?? 'indeterminate'"
      :aria-describedby="describedBy"
      :aria-invalid="Boolean(error)"
      :disabled="disabled || restoring"
      @update:model-value="update"
    />
  </Field>

  <Field
    v-else
    :id="`${inputId}-field`"
    tabindex="-1"
    class="min-w-0 gap-1.5"
    :data-invalid="Boolean(error)"
    :class="[
      fullWidth && 'md:col-span-2',
      field.status === 'deprecated' && 'opacity-65',
    ]"
  >
    <div class="flex flex-wrap items-center gap-1.5">
      <FieldLabel :for="inputId" class="min-w-0 [overflow-wrap:anywhere]">
        {{ field.label || field.key }}
      </FieldLabel>
      <Badge :variant="sourceVariant">{{ source }}</Badge>
      <Badge v-if="isDirty" variant="info">未保存</Badge>
      <Badge v-if="statusText" variant="warn">{{ statusText }}</Badge>
    </div>

    <Input v-if="viewer && (field.masked || field.secret)"
      :id="inputId" model-value="********" readonly :aria-describedby="describedBy" />
    <template v-else-if="field.secret">
      <div class="relative flex items-center">
        <Input
          :id="inputId"
          :type="showSecret ? 'text' : 'password'"
          autocomplete="new-password"
          spellcheck="false"
          class="pr-11"
          :class="[error && 'is-error', isDirty && !error && 'is-dirty']"
          :aria-describedby="describedBy"
          :aria-invalid="Boolean(error)"
          :disabled="disabled || restoring"
          :model-value="editableValue"
          :placeholder="secretPlaceholder"
          @update:model-value="onSecretInput"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          class="absolute right-0.5 text-muted-foreground max-sm:right-0"
          :aria-label="showSecret ? '隐藏输入内容' : '显示输入内容'"
          :disabled="disabled || restoring"
          @click="showSecret = !showSecret"
        >
          <EyeOff v-if="showSecret" aria-hidden="true" />
          <Eye v-else aria-hidden="true" />
        </Button>
      </div>
    </template>

    <!-- 下拉选项框（自定义弹层样式，支持预设枚举 & 可选自定义输入） -->
    <div v-else-if="selectConfig" class="space-y-1.5">
      <SettingsSelect
        :id="!customMode ? inputId : ''"
        :aria-label="customMode ? (field.label || field.key) + '预设选项' : ''"
        :model-value="selectDisplayValue"
        :options="dropdownOptions"
        :numeric="type === 'number'"
        :error="Boolean(error)"
        :dirty="isDirty"
        :aria-describedby="describedBy"
        :aria-invalid="Boolean(error)"
        :disabled="disabled || restoring"
        @change="onSelectChange"
      />

      <Input
        v-if="customMode"
        :id="inputId"
        type="text"
        :class="[type === 'number' && 'num', error && 'is-error', isDirty && !error && 'is-dirty']"
        spellcheck="false"
        :inputmode="type === 'number' ? 'decimal' : undefined"
        :model-value="editableValue"
        :placeholder="selectConfig.customPlaceholder || '输入自定义值'"
        :aria-describedby="describedBy"
        :aria-invalid="Boolean(error)"
        :disabled="disabled || restoring"
        @update:model-value="update"
      />
    </div>

    <!-- 多行列表 -->
    <Textarea
      v-else-if="type === 'list'"
      :id="inputId"
      class="resize-y font-mono leading-relaxed"
      :class="[error && 'is-error', isDirty && !error && 'is-dirty']"
      rows="2"
      spellcheck="false"
      :model-value="editableValue"
      :aria-describedby="describedBy"
      :aria-invalid="Boolean(error)"
      :disabled="disabled || restoring"
      placeholder="每行填写一项"
      @update:model-value="update"
    />

    <!-- 单行文本 / URL / 路径 / 数字 -->
    <Input
      v-else
      :id="inputId"
      type="text"
      :class="[
        type === 'number' && 'num',
        isWideText && 'font-mono',
        error && 'is-error',
        isDirty && !error && 'is-dirty',
      ]"
      spellcheck="false"
      :inputmode="type === 'number' ? 'decimal' : undefined"
      :model-value="editableValue"
      :aria-describedby="describedBy"
      :aria-invalid="Boolean(error)"
      :disabled="disabled || restoring"
      @update:model-value="update"
    />

    <p :id="`${inputId}-hint`" class="settings-field__hint flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <KeyRound v-if="field.secret" :size="11" class="shrink-0 text-slate-400" />
      <template v-if="field.secret">
        <span v-if="viewer">凭据已隐藏</span>
        <span v-else-if="locked">由部署环境维护，页面不会回显。</span>
        <span v-else-if="!viewer && processSource">仅修改文件备用值，留空保留现有配置。</span>
        <span v-else>{{ field.secret_configured ? '服务端已保存密钥，页面不会回显。' : '尚未保存密钥。' }}</span>
        <code class="font-mono text-xs text-slate-400">{{ field.key }}</code>
      </template>
      <template v-else>
        <code class="font-mono text-xs text-slate-400">{{ field.key }}</code>
        <span v-if="live && isDirty && !processSource" class="[overflow-wrap:anywhere]">当前生效值 {{ displayValue(field.value) }}</span>
        <span v-if="rangeHint" class="num">· {{ rangeHint }}</span>
      </template>
      <span v-if="!viewer && locked && !field.secret">· 由部署环境锁定，不能在此修改</span>
      <span v-else-if="!viewer && processSource">· 现用值由部署环境控制，保存将更新 .env 备用值</span>
      <template v-if="restoring">
        <span class="font-medium text-blue-600">· 保存时将恢复文件配置</span>
        <Button :id="`${inputId}-undo`" type="button" variant="link" size="sm" class="h-auto px-0 text-xs" :disabled="busy" @click="undo">撤销恢复</Button>
      </template>
      <Button v-else-if="canRestore" type="button" variant="link" size="sm" class="h-auto px-0 text-xs" :disabled="disabled" @click="restoreFile">
        清除设置覆盖
      </Button>
      <Button v-if="field.secret && isDirty && !restoring" type="button" variant="link" size="sm" class="h-auto px-0 text-xs" :disabled="busy" @click="undo">
        清空输入
      </Button>
    </p>

    <!-- 非热生效或部署覆写时的当前/待生效对比 -->
    <dl v-if="!viewer && (!live || processSource)" class="mt-1 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
      <div class="settings-mini-tile">
        <dt class="text-xs text-slate-500">当前生效值</dt>
        <dd class="mt-0.5 font-semibold text-slate-800 [overflow-wrap:anywhere]" :class="isWideText && 'font-mono text-xs'">
          {{ field.secret ? secretStatus : displayValue(field.value) }}
        </dd>
      </div>
      <div class="settings-mini-tile" :class="pending && 'is-pending'">
        <dt class="text-xs" :class="pending ? 'text-amber-700' : 'text-slate-500'">{{ processSource ? '文件备用值' : '待生效值' }}</dt>
        <dd class="mt-0.5 font-semibold [overflow-wrap:anywhere]" :class="[pending ? 'text-amber-900' : 'text-slate-700', isWideText && 'font-mono text-xs']">
          {{ processSource ? standbyDisplay : nextDisplay }}
        </dd>
      </div>
    </dl>

    <!-- 字段错误 -->
    <FieldError v-if="error" :id="errorId" class="[overflow-wrap:anywhere]">{{ error }}</FieldError>
  </Field>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { Eye, EyeOff, KeyRound } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import SettingsManagedField from './SettingsManagedField.vue'
import SettingsSelect from './SettingsSelect.vue'
import {
  documentServiceFieldLocked, isDocumentServiceField, settingsFieldReadOnly, settingsFieldSelectConfig,
  settingsFieldStatusLabel, settingsFieldType, settingsFieldValue, settingsPending, settingsSourceLabel,
} from '../../composables/useSettings'

const CUSTOM_OPTION_VALUE = '__custom__'

const props = defineProps({
  field: { type: Object, required: true },
  draft: { type: Object, default: undefined },
  error: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  viewer: Boolean,
  forceLocked: { type: Boolean, default: undefined },
})
const emit = defineEmits(['change'])

const showSecret = ref(false)
const customMode = ref(false)

const PENDING_LABELS = {
  restart: '待重启生效',
  rebuild: '待重建生效',
  restart_and_rebuild: '待重启并重建',
}

const live = computed(() => props.field.apply_action === 'live')
const inputId = computed(() => `setting-${props.field.key}`)
const errorId = computed(() => `${inputId.value}-error`)
const describedBy = computed(() => props.error ? errorId.value : `${inputId.value}-hint`)
const readOnly = computed(() => settingsFieldReadOnly(props.field))
const locked = computed(() => props.forceLocked ?? documentServiceFieldLocked(props.field))
const type = computed(() => settingsFieldType(props.field))
const source = computed(() => locked.value ? '部署锁定' : settingsSourceLabel(props.field.source))
const selectConfig = computed(() => {
  if (props.field.secret || type.value === 'checkbox' || type.value === 'list') return null
  return settingsFieldSelectConfig(props.field)
})
const isWideText = computed(() => !selectConfig.value && /(?:^|_)(?:URL|PATH|DIR|MAP)(?:_|$)/.test(props.field.key) && type.value === 'text')
const fullWidth = computed(() =>
  Boolean(props.error)
  || isWideText.value
  || type.value === 'list'
  || props.field.key.endsWith('_BASE_URL')
  || props.field.key === 'DATABASE_URL'
  || props.field.key === 'VITE_API_PROXY_TARGET'
  || isDocumentServiceField(props.field),
)
const storedValue = computed(() => props.viewer ? props.field.value : settingsFieldValue(props.field, { editing: true }))
const editableValue = computed(() => props.draft?.action === 'set' && !locked.value ? props.draft.value : storedValue.value)
const processSource = computed(() => source.value === '部署环境')
const disabled = computed(() => props.viewer || props.busy || locked.value || props.field.status === 'deprecated')
const canRestore = computed(() => (
  !props.viewer && live.value && !locked.value && source.value === '页面设置' && props.field.status !== 'deprecated'
))
const restoring = computed(() => props.draft?.action === 'restore_file')
const secretStatus = computed(() => props.field.secret_configured ? '已配置' : '未配置')
const secretPlaceholder = computed(() => {
  if (locked.value) return '由部署环境维护，不能在此修改'
  if (processSource.value) return props.field.file_secret_configured ? '文件备用值已配置' : '未配置文件备用值'
  return props.field.secret_configured ? '已配置，留空表示不修改' : '未配置，输入新密钥或密码'
})
const pending = computed(() => settingsPending(props.field))

const isDirty = computed(() => {
  if (!props.draft) return false
  if (props.draft.action === 'restore_file') return true
  if (props.field.secret) return Boolean(String(props.draft.value || '').trim())
  return props.draft.value !== storedValue.value
})

const sourceVariant = computed(() => {
  if (locked.value) return 'warn'
  if (source.value === '页面设置') return 'info'
  if (source.value === '部署环境') return 'violet'
  return 'neutral'
})

const standbyDisplay = computed(() => {
  if (props.field.file_value_error) return '文件值无效'
  if (props.field.secret) return props.field.file_secret_configured ? '已配置' : '未配置'
  return props.field.file_value == null ? '—' : displayValue(props.field.file_value)
})

const statusText = computed(() => {
  if (pending.value) return PENDING_LABELS[props.field.apply_action]
  return settingsFieldStatusLabel(props.field)
})

const nextDisplay = computed(() => {
  if (!pending.value) return '—'
  if (props.field.secret) {
    if (props.field.next_secret_configured === true) return '下次生效时已配置'
    if (props.field.next_secret_configured === false) return '下次生效时未配置'
    return '凭证变更待生效'
  }
  return displayValue(props.field.next_value)
})

const hasPresetValue = (val) => {
  const cfg = selectConfig.value
  if (!cfg) return false
  return cfg.options.some((opt) => opt.value === String(val ?? ''))
}

const resolvedSelectOptions = computed(() => {
  const cfg = selectConfig.value
  if (!cfg) return []
  const currentStr = String(editableValue.value ?? '')
  if (!cfg.allowCustom && currentStr && !cfg.options.some((opt) => opt.value === currentStr)) {
    return [{ value: currentStr, label: `${currentStr}（当前值）` }, ...cfg.options]
  }
  return cfg.options
})

const dropdownOptions = computed(() => {
  const opts = resolvedSelectOptions.value
  if (!selectConfig.value?.allowCustom) return opts
  return [...opts, { value: CUSTOM_OPTION_VALUE, label: '自定义输入…' }]
})

const selectDisplayValue = computed(() => {
  if (!selectConfig.value) return ''
  const currentStr = String(editableValue.value ?? '')
  if (customMode.value) return CUSTOM_OPTION_VALUE
  if (hasPresetValue(currentStr)) return currentStr
  return selectConfig.value.allowCustom ? CUSTOM_OPTION_VALUE : currentStr
})

const rangeHint = computed(() => {
  if (type.value !== 'number') return ''
  const min = props.field.minimum
  const max = props.field.maximum
  if (typeof min === 'number' && typeof max === 'number') return `${min}–${max}`
  if (typeof min === 'number') return `≥ ${min}`
  if (typeof max === 'number') return `≤ ${max}`
  return ''
})

// 取消整组草稿或保存成功后，新输入的密钥也应默认隐藏。
watch([() => props.draft, locked], ([draft, isLocked]) => {
  if (isLocked || draft?.action !== 'set') showSecret.value = false
})

watch(
  [() => props.field.key, () => props.draft, editableValue],
  ([_key, draft, val], oldValues = []) => {
    const prevDraft = oldValues[1]
    const cfg = selectConfig.value
    if (!cfg || !cfg.allowCustom) {
      customMode.value = false
      return
    }
    const str = String(val ?? '')
    if (!hasPresetValue(str)) {
      customMode.value = true
    } else if (draft === undefined && prevDraft !== undefined) {
      customMode.value = false
    }
  },
  { immediate: true },
)

async function onSelectChange(selected) {
  if (selected === CUSTOM_OPTION_VALUE) {
    customMode.value = true
    await nextTick()
    const input = document.getElementById(inputId.value)
    input?.focus()
    input?.select?.()
    return
  }
  customMode.value = false
  update(selected)
}

function onSecretInput(value) {
  if (!value) {
    emit('change', undefined)
    return
  }
  update(value)
}

function displayValue(value) {
  if (value === true) return '启用'
  if (value === false) return '停用'
  if (value == null || value === '') return '空'
  return Array.isArray(value) ? value.join('、') : String(value)
}

function update(value) {
  emit('change', { action: 'set', value })
}

async function restoreFile() {
  showSecret.value = false
  emit('change', { action: 'restore_file' })
  await nextTick()
  document.getElementById(`${inputId.value}-undo`)?.focus()
}

async function undo() {
  showSecret.value = false
  emit('change', undefined)
  await nextTick()
  document.getElementById(inputId.value)?.focus()
}
</script>

<style scoped>
.settings-field__hint {
  font-size: 0.75rem;
  line-height: 1.55;
  color: var(--color-muted);
  overflow-wrap: anywhere;
}

.is-dirty:not(:focus) {
  border-color: var(--color-primary-border);
}

.is-error {
  background: var(--color-bad-soft);
}

.settings-checkbox-row {
  justify-content: space-between;
  gap: 14px;
  padding: 11px 14px;
  border-radius: var(--radius-card);
  background: var(--color-canvas);
  border: 1px solid var(--color-hair);
}

.settings-checkbox-row.is-dirty {
  background: var(--color-primary-soft);
  border-color: var(--color-primary-border);
}

.settings-checkbox-row.is-error {
  background: var(--color-bad-soft);
  border-color: var(--color-bad-border);
}

.settings-mini-tile {
  min-width: 0;
  border-radius: var(--radius-card);
  border: 1px solid var(--color-hair);
  background: var(--color-canvas);
  padding: 8px 11px;
}

.settings-mini-tile.is-pending {
  border-color: var(--color-warn-border);
  background: var(--color-warn-soft);
}
</style>
