<template>
  <AppModal
    :model-value="modelValue" width="md" :layer-class="inline ? 'z-[100]' : 'z-[85]'"
    :title="record ? '编辑负责人' : '新增负责人'" @update:model-value="requestClose"
  >
    <form
      :id="formId" class="flex flex-col gap-4" novalidate
      @compositionstart="composing = true" @compositionend="composing = false" @focusout="composing = false"
      @submit.prevent="submit"
    >
      <Alert v-if="record?.systems?.length" variant="info" role="status">
        <AlertTitle>修改将同步至 {{ record.systems.length }} 个关联系统</AlertTitle>
        <AlertDescription class="max-h-28 overflow-y-auto break-all">{{ record.systems.map(item => item.display_name).join('、') }}</AlertDescription>
      </Alert>
      <FormField v-for="field in fields" :key="field.key" v-slot="{ control }"
        :label="field.label" :control-id="prefix + field.key" :hint="field.hint" :error="issues[field.key]" :required="field.key !== 'phone'"
      >
        <Input
          v-bind="control" v-model="form[field.key]" :type="field.type" :maxlength="field.limit"
          :data-initial-focus="field.key === 'name' || undefined" autocomplete="off"
          :disabled="sending" @input="delete issues[field.key]"
        />
      </FormField>
      <Label v-if="!inline && !record" class="flex min-h-9 items-center gap-2">
        <Checkbox v-model="form.enabled" :disabled="sending" /> 启用后可选为系统负责人
      </Label>
      <div v-if="message" ref="notice" tabindex="-1">
        <Alert variant="destructive">{{ message }}</Alert>
        <Button v-if="stale" variant="outline" class="mt-2" :disabled="sending" @click="refresh">
          重新载入当前资料
        </Button>
        <p v-if="stale" class="muted mt-1 text-xs">重新载入将放弃本次修改。</p>
      </div>
    </form>
    <template #footer>
      <Button variant="outline" :disabled="sending" @click="requestClose">取消</Button>
      <Button type="submit" :form="formId" :disabled="sending || stale">{{ sending ? '保存中…' : '确认保存' }}</Button>
    </template>
  </AppModal>

  <AppModal :model-value="discard" title="放弃本次修改？" width="sm" layer-class="z-[110]" @update:model-value="discard = false">
    <p class="text-sm">尚未保存的负责人资料将丢失。</p>
    <template #footer>
      <Button variant="outline" data-initial-focus @click="discard = false">继续编辑</Button>
      <Button variant="destructive" @click="cancel">放弃修改</Button>
    </template>
  </AppModal>
</template>

<script setup>
import { useBeforeUnloadGuard } from '../../composables/useWorkspaceNavigation'
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import AppModal from '../ui/AppModal.vue'
import FormField from '../ui/FormField.vue'
import { createAddressBookContact, fetchAddressBookContact, updateAddressBookContact } from '../../api'
import { readErrorInfo } from '../../lib/format'

const props = defineProps({
  modelValue: Boolean,
  contact: { type: Object, default: null },
  inline: Boolean,
})
const emit = defineEmits(['update:modelValue', 'saved', 'refresh'])
const fields = [
  { key: 'name', type: 'text', label: '姓名', limit: 255 },
  { key: 'email', type: 'email', label: '邮箱', limit: 255, hint: '用于接收审核通知，每个邮箱只能登记一次。' },
  { key: 'phone', type: 'tel', label: '联系电话（选填）', limit: 64, hint: '支持手机、座机、分机和值班号。' },
]
const formId = useId()
const prefix = props.inline ? 'picker-contact-' : 'address-book-'
const form = reactive({})
const record = ref(null)
const baseline = ref({})
const issues = ref({})
const sending = ref(false)
const message = ref('')
const composing = ref(false)
const discard = ref(false)
const stale = ref(false)
const notice = ref(null)
const dirty = computed(() => Object.keys(baseline.value).some(key => baseline.value[key] !== form[key]))
useBeforeUnloadGuard(() => props.modelValue && (dirty.value || sending.value))

function reset(contact) {
  record.value = contact
  baseline.value = { name: contact?.name || '', email: contact?.email || '', phone: contact?.phone || '', enabled: contact?.enabled !== false }
  Object.assign(form, baseline.value)
  issues.value = {}
  stale.value = discard.value = composing.value = false
  message.value = ''
}
watch(() => props.modelValue, open => { if (open) reset(props.contact) }, { immediate: true })

function requestClose() {
  if (sending.value || discard.value) return
  if (dirty.value) discard.value = true
  else cancel()
}

function cancel() {
  discard.value = false
  emit('update:modelValue', false)
  if (stale.value || record.value !== props.contact) emit('refresh')
}

async function refresh() {
  if (sending.value) return
  sending.value = true
  try {
    reset(await fetchAddressBookContact(record.value.id))
  } catch (cause) {
    message.value = readErrorInfo(cause, '重新载入失败，请重试。').message
  } finally {
    sending.value = false
    await nextTick()
    if (stale.value) notice.value?.focus()
    else document.getElementById(prefix + 'name')?.focus()
  }
}

async function submit() {
  if (sending.value || composing.value || stale.value || discard.value) return
  const name = form.name.trim()
  const email = form.email.trim().toLowerCase()
  const phone = form.phone.trim()
  issues.value = {}
  message.value = ''
  if (!name) issues.value.name = '请输入姓名。'
  else if (!email) issues.value.email = '请输入邮箱地址。'
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.value.email = '请输入有效的邮箱地址。'
  if (!Object.keys(issues.value).length) {
    sending.value = true
    try {
      const values = { name, email, phone }
      const saved = record.value
        ? await updateAddressBookContact(record.value, values)
        : await createAddressBookContact({ ...values, enabled: form.enabled })
      emit('update:modelValue', false)
      emit('saved', saved)
      return
    } catch (cause) {
      const error = readErrorInfo(cause, '保存失败，请重试。')
      stale.value = ['CONTACT_VERSION_STALE', 'CONTACT_IMPACT_STALE', 'CONTACT_NOT_FOUND'].includes(error.code)
      if (stale.value) message.value = error.message
      else if (error.code === 'CONTACT_EMAIL_EXISTS' || /邮箱/.test(error.message)) issues.value.email = error.message
      else if (/电话|号码/.test(error.message)) issues.value.phone = error.message
      else if (/姓名/.test(error.message)) issues.value.name = error.message
      else message.value = error.message
    } finally {
      sending.value = false
    }
  }
  await nextTick()
  const key = Object.keys(issues.value)[0]
  if (key) document.getElementById(prefix + key)?.focus()
  else notice.value?.focus()
}
</script>
