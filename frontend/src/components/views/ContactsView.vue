<template>
  <section class="min-w-0 space-y-4 p-4" :aria-labelledby="titleId">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 :id="titleId" class="flex items-center gap-2 text-base font-semibold">
          {{ title }} <Badge variant="neutral">{{ rows.length }} 人</Badge>
          <Badge v-if="draft" variant="warning">未保存</Badge>
        </h2>
        <p class="muted mt-1 text-sm">从名单选择至少一位有效负责人。可为每人单独设置邮件通知。</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button v-if="draft" variant="outline" :disabled="busy" @click="discard">放弃修改</Button>
        <Button ref="pickerButton" :variant="saveContacts ? 'outline' : 'default'" :disabled="busy || stale" @click="pickerOpen = true">
          <UserPlus data-icon="inline-start" aria-hidden="true" /> 从负责人列表选择
        </Button>
        <Button v-if="saveContacts" :disabled="busy || stale || !draft || !valid" @click="startSave">
          {{ legacy.length ? '核对负责人' : '保存负责人' }}
        </Button>
      </div>
    </div>
    <Alert v-if="loadError" variant="destructive">
      {{ loadError }}
      <Button class="mt-2 w-fit" variant="outline" @click="$emit('reload')">重新加载</Button>
    </Alert>
    <div v-else-if="loading && !items && !draft" role="status" aria-label="正在加载负责人" class="space-y-2">
      <Skeleton v-for="n in 2" :key="n" class="h-12 w-full" />
    </div>
    <Alert v-if="stale" variant="warning">
      <AlertTitle>当前草稿基于旧版负责人</AlertTitle>
      <AlertDescription>
        <p>修改已保留。请重新加载并核对服务器记录，再放弃旧草稿并重新选择。</p>
        <Button variant="outline" size="sm" :disabled="busy" @click="$emit('reload')">重新加载当前记录</Button>
        <div v-if="items && items.version !== draft.base.version" class="mt-1 break-all">
          <p class="font-medium">服务器当前记录</p>
          <p v-for="row in items.items" :key="row.id">{{ row.name }} · {{ contactDetails(row) }} · {{ row.enabled ? '接收邮件' : '不接收邮件' }}</p>
          <p v-if="!items.items.length">暂无负责人</p>
        </div>
      </AlertDescription>
    </Alert>
    <section v-if="legacy.length" class="rounded-lg border border-border" aria-label="历史待核对">
      <div class="space-y-1 border-b border-border bg-muted/40 px-3 py-3">
        <h3 class="font-medium">历史待核对 · {{ legacy.length }} 条</h3>
        <p class="muted text-sm">以下历史资料只读，尚未授权发信。请逐条核对，加入候选或从名单选择，最后确认整组关系。</p>
      </div>
      <ul class="divide-y divide-border">
        <li v-for="row in legacy" :key="row.id" class="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <div class="min-w-0 flex-1 basis-48 break-all">
            <span class="mr-2 font-medium">{{ row.name || '姓名待补充' }}</span>
            <Badge :variant="row.legacy_status === 'candidate' ? 'info' : 'warning'">{{ legacyLabels[row.legacy_status] }}</Badge>
            <p class="muted mt-1">{{ contactDetails(row) }}</p>
            <p v-if="row.candidate" class="mt-1">名单候选 {{ row.candidate.name }} · {{ contactDetails(row.candidate) }}</p>
          </div>
          <Badge v-if="row.candidate && draft?.expiredCandidates?.includes(row.candidate.id)" variant="warning">候选有变动，请从名单重新选择</Badge>
          <Button
            v-else-if="row.candidate" variant="outline" size="sm"
            :disabled="busy || stale || !isSelectable(row.candidate) || linkedIds.includes(row.candidate.id)"
            @click="add([ownerFromContact(row.candidate, row.enabled !== false)])"
          >
            {{ linkedIds.includes(row.candidate.id) ? '已加入' : '加入候选' }}
          </Button>
        </li>
      </ul>
    </section>
    <div v-if="rows.length" class="overflow-hidden rounded-lg border border-border">
      <ul class="divide-y divide-border" aria-label="已关联负责人">
        <li v-for="(row, index) in rows" :key="row.address_book_contact_id" class="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
          <div class="min-w-0 flex-1 basis-52 break-all">
            <span class="font-medium" data-owner-name>{{ row.name || '姓名待补充' }}</span>
            <Badge v-if="!row.selectable" variant="destructive" class="ml-2">已失效</Badge>
            <p class="muted mt-1">{{ contactDetails(row) }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 max-sm:w-full max-sm:justify-between">
            <Label class="flex min-h-10 items-center gap-2">
              <Checkbox
                :model-value="row.enabled" :aria-label="row.name + '接收邮件'"
                :disabled="busy || stale || !row.selectable" @update:model-value="setEmail(index, $event)"
              />
              接收邮件
            </Label>
            <Button variant="ghost" size="sm" class="text-destructive" :disabled="busy || stale"
              :aria-label="'移除' + row.name" @click="remove(index, $event)">移除</Button>
          </div>
        </li>
      </ul>
    </div>
    <p v-else-if="!loading && !loadError" class="muted rounded-lg border border-dashed border-border p-4 text-center text-sm">
      {{ legacy.length ? '尚未选择新的负责人' : '暂未选择负责人' }}
    </p>
    <Alert v-if="rows.length && !valid" variant="warning">请移除失效的负责人，再从名单重新选择。</Alert>
    <Alert v-else-if="allMuted" variant="warning" role="status">所有邮件通知均已关闭，本系统的审核结果将不会发信。</Alert>
    <Alert v-if="!confirmation && (saveError || message)" :variant="saveError || failed ? 'destructive' : 'success'"
      :role="saveError || failed ? 'alert' : 'status'">{{ saveError || message }}</Alert>
    <div v-if="items?.can_restore && !draft" class="flex flex-wrap items-center justify-between gap-2">
      <p class="muted text-sm">在关联关系再次变更前，可撤回本次历史核对。</p>
      <Button variant="outline" size="sm" :disabled="busy" @click="confirmation = 'restore'">撤回历史核对</Button>
    </div>
    <ContactPickerModal v-model="pickerOpen" :existing-emails="rows.map(row => row.email)" :existing-ids="linkedIds" @select="add" />
    <AppModal
      :model-value="!!confirmation" :title="restoring ? '撤回历史核对？' : '确认整组负责人'"
      width="md" layer-class="z-[90]" @update:model-value="cancelConfirmation"
    >
      <div class="space-y-3 break-all text-sm">
        <p v-if="restoring">将恢复至核对前的历史记录。历史负责人恢复为只读待核对状态，不会触发补发。</p>
        <template v-else>
          <p>请确认以下 {{ legacy.length }} 条历史记录将由新名单整组替换。没有选入的人将不再关联本系统。</p>
          <h3 class="font-semibold">原始记录</h3>
          <p v-for="row in legacy" :key="row.id" class="muted">{{ row.name || '姓名待补充' }} · {{ contactDetails(row) }}</p>
          <h3 class="font-semibold">确认后的负责人</h3>
          <p v-for="row in rows" :key="row.address_book_contact_id">{{ row.name }} · {{ contactDetails(row) }} · {{ row.enabled ? '接收邮件' : '不接收邮件' }}</p>
          <Alert v-if="allMuted" variant="warning" role="status">全部关闭，不会发信。</Alert>
        </template>
        <Alert v-if="failed" variant="destructive">{{ saveError || message }}</Alert>
      </div>
      <template #footer>
        <Button variant="outline" data-initial-focus :disabled="busy" @click="cancelConfirmation">取消</Button>
        <Button :disabled="busy || stale || (!restoring && !valid)" @click="save">{{ restoring ? '确认撤回' : '确认替换' }}</Button>
      </template>
    </AppModal>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
import { UserPlus } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import AppModal from '../ui/AppModal.vue'
import ContactPickerModal from '../system/ContactPickerModal.vue'
import { validateAddressBookContacts } from '../../api'
import { checkValidatedContacts, invalidOwnerIds, isSelectable, legacyLabels, ownerFromContact, ownerReferences } from '../../lib/contactSelection'
import { readErrorInfo } from '../../lib/format'

function contactDetails(row) {
  return [row.email || '邮箱待补充', row.phone].filter(Boolean).join(' · ')
}

const props = defineProps({
  title: { type: String, default: '系统负责人' },
  items: { type: [Object, Array], default: null },
  draft: { type: Object, default: null },
  loadError: { type: String, default: '' },
  saveError: { type: String, default: '' },
  loading: Boolean,
  saveContacts: { type: Function, default: null },
  restoreLegacy: { type: Function, default: null },
})
const emit = defineEmits(['edit', 'discard', 'reload'])
const titleId = useId()
const pickerOpen = ref(false)
const pickerButton = ref(null)
const confirmation = ref('')
const restoring = computed(() => confirmation.value === 'restore')
const message = ref('')
const failed = ref(false)
const writing = ref(false)
const busy = computed(() => props.loading || writing.value)
const stored = computed(() => Array.isArray(props.items) ? props.items : props.items?.items || [])
const rows = computed(() => props.draft?.rows || stored.value.filter(row => !row.legacy_status))
const legacy = computed(() => (props.draft?.base.items || stored.value).filter(row => row.legacy_status))
const stale = computed(() => !!props.draft && (props.draft.stale || (props.items && props.items.version !== props.draft.base.version)))
const linkedIds = computed(() => rows.value.map(row => row.address_book_contact_id))
const valid = computed(() => rows.value.length > 0 && rows.value.every(row => row.selectable))
const allMuted = computed(() => valid.value && !rows.value.some(row => row.enabled))

function edit(next) {
  if (busy.value || stale.value) return
  message.value = ''
  failed.value = false
  emit('edit', next)
}

function add(chosen) {
  const ids = new Set(linkedIds.value)
  const emails = new Set(rows.value.map(row => row.email.trim().toLowerCase()))
  const additions = chosen.filter(row => !ids.has(row.address_book_contact_id) && !emails.has(row.email.trim().toLowerCase()))
  if (additions.length) edit([...rows.value, ...additions])
}

function setEmail(index, enabled) {
  edit(rows.value.map((row, i) => i === index ? { ...row, enabled: enabled === true } : row))
}

async function remove(index, event) {
  const list = event.currentTarget.closest('ul')
  edit(rows.value.filter((_, i) => i !== index))
  await nextTick()
  const buttons = list.querySelectorAll('button[aria-label^="移除"]')
  if (list.isConnected && buttons.length) buttons[Math.min(index, buttons.length - 1)].focus()
  else pickerButton.value?.focus()
}

function discard() {
  message.value = ''
  failed.value = false
  const reload = stale.value
  emit('discard')
  if (reload) emit('reload')
  else nextTick(() => pickerButton.value?.focus())
}

function cancelConfirmation() {
  if (!busy.value) confirmation.value = ''
}

function startSave() {
  if (legacy.value.length) confirmation.value = 'replace'
  else save()
}

async function save() {
  if (busy.value || stale.value) return
  writing.value = true
  failed.value = false
  message.value = ''
  try {
    if (restoring.value) {
      await props.restoreLegacy()
      message.value = '已撤回核对，恢复为只读历史记录。'
    } else {
      await props.saveContacts(ownerReferences(rows.value), confirmation.value === 'replace')
      message.value = '负责人已保存。'
    }
    confirmation.value = ''
    nextTick(() => pickerButton.value?.focus())
  } catch (cause) {
    failed.value = true
      const error = readErrorInfo(cause, '保存失败，请重试。')
      message.value = error.message
      if (restoring.value && ['CONTACTS_VERSION_STALE', 'CONTACT_RESTORE_UNAVAILABLE'].includes(error.code)) {
        confirmation.value = ''
        nextTick(() => pickerButton.value?.focus())
      }
  } finally {
    writing.value = false
  }
}

// 上传还需在选择之后、真正开始上传之前再核对一次。
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
async function validate() {
  try {
    const contacts = ownerReferences(rows.value)
    const response = await validateAddressBookContacts(contacts, controller.signal)
    checkValidatedContacts(contacts, response)
    return { ok: true, contacts }
  } catch (cause) {
    const error = readErrorInfo(cause, '负责人核对失败，请重试。')
    if (!controller.signal.aborted && error.code === 'CONTACT_SELECTION_STALE') {
      const invalid = invalidOwnerIds(cause)
      emit('edit', rows.value.map(row => !invalid.size || invalid.has(row.address_book_contact_id)
        ? { ...row, selectable: false } : row))
    }
    return { ok: false, message: error.message }
  }
}
defineExpose({ validate })
</script>
