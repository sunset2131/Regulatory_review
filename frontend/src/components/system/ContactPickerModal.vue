<template>
  <AppModal
    :model-value="modelValue"
    width="table"
    title="从负责人列表选择"
    subtitle="搜索或翻页后，已勾选的人员会保留。"
    layer-class="z-[90]" @update:model-value="close"
  >
    <TableFrame
      embedded
      :inert="validating"
      label="可选负责人"
      :loading="loading"
      :error="error"
      :empty="!contacts.length"
      table-class="table-fixed"
      @retry="retry"
    >
      <template #toolbar>
        <InputGroup class="h-auto min-h-9 flex-1 max-sm:min-h-11">
          <InputGroupInput
            ref="searchInput"
            v-model="query"
            type="search"
            maxlength="100"
            aria-label="搜索可选负责人"
            placeholder="姓名、邮箱或电话"
            data-initial-focus
            @keydown.enter="!$event.isComposing && $event.keyCode !== 229 && reload()"
          />
          <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
        </InputGroup>
        <Button type="button" variant="outline" aria-label="刷新" :aria-disabled="loading || !!error" @click="!loading && !error && reload()">
          <RefreshCw data-icon="inline-start" aria-hidden="true" /> <span class="hidden sm:inline">刷新</span>
        </Button>
        <Button variant="outline" aria-label="新增负责人" class="max-sm:size-11 max-sm:px-0" @click="creating = true">
          <UserPlus aria-hidden="true" /><span class="hidden sm:inline">新增负责人</span>
        </Button>
      </template>
      <template #empty>
        <EmptyState
          :title="query.trim() ? '没有匹配的负责人' : '暂无可选负责人'"
          :hint="query.trim() ? '请调整搜索词。' : '可在此新增负责人，或到名单中启用。'"
        />
      </template>

      <thead class="sticky top-0 z-10">
        <tr>
          <th scope="col" class="relative h-11 w-12">
            <Label class="absolute inset-0 flex items-center justify-center" :class="{ 'cursor-pointer': selectable.length }">
              <Checkbox
                class="size-5"
                aria-label="全选本页可选负责人"
                :model-value="partiallySelected ? 'indeterminate' : allSelected"
                :disabled="!selectable.length"
                @update:model-value="togglePage"
              />
            </Label>
          </th>
          <th scope="col" class="sm:w-1/5">
            <span class="sm:hidden">负责人</span><span class="hidden sm:inline">姓名</span>
          </th>
          <th scope="col" class="hidden sm:table-cell">邮箱</th>
          <th scope="col" class="hidden w-1/4 sm:table-cell">联系电话</th>
          <th scope="col" class="hidden w-24 text-right sm:table-cell">状态</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.item.id"
          :class="[!row.reason && 'cursor-pointer', row.checked && 'bg-[color:var(--color-primary-soft)]']"
          @click="toggleRow(row)"
        >
          <td class="relative" @click.stop>
            <Label class="absolute inset-0 flex items-center justify-center" :class="{ 'cursor-pointer': !row.reason }">
              <Checkbox
                class="size-5"
                :aria-label="'选择' + (row.item.name || '') + ' ' + row.item.email"
                :model-value="row.checked"
                :disabled="!!row.reason"
                @update:model-value="toggleRow(row)"
              />
            </Label>
          </td>
          <td class="break-all">
            <span class="flex items-start justify-between gap-1">
              {{ row.item.name || '—' }}
              <Badge class="sm:hidden" :variant="row.checked ? 'info' : 'neutral'">{{ row.reason || (row.checked ? '已选' : '可选') }}</Badge>
            </span>
            <span class="muted mt-1 block text-xs sm:hidden">{{ row.item.email }}</span>
            <span v-if="row.item.phone" class="muted mt-1 block text-xs sm:hidden">{{ row.item.phone }}</span>
          </td>
          <td class="hidden break-all sm:table-cell">{{ row.item.email }}</td>
          <td class="hidden break-all sm:table-cell">{{ row.item.phone || '—' }}</td>
          <td class="hidden text-right sm:table-cell">
            <Badge :variant="row.checked ? 'info' : 'neutral'">{{ row.reason || (row.checked ? '已选' : '可选') }}</Badge>
          </td>
        </tr>
      </tbody>

      <template #pagination>
        <AppPagination
          label="可选负责人分页"
          unit="人"
          :page="page"
          :page-size="pageSize"
          :total="total"
          :loading="loading"
          @update:page="goToPage"
          @update:page-size="changePageSize"
        />
      </template>
    </TableFrame>
    <div v-if="validationError || invalid.size || notice" ref="feedback" tabindex="-1" class="mt-3">
      <Alert v-if="validationError || invalid.size" variant="destructive">
        {{ validationError || '已选人员资料有变动，请移除失效选择并重新核对。' }}
      </Alert>
      <Alert v-else variant="info" role="status">{{ notice }}</Alert>
    </div>
    <ul v-if="showChosen && chosen.length && !error" ref="chosenList" class="divide-hair mt-3 max-h-36 shrink-0 overflow-y-auto text-sm" aria-label="已选负责人">
      <li v-for="(item, index) in chosen" :key="item.id" class="flex items-center justify-between gap-3">
        <span class="break-all"><Badge v-if="invalid.has(item.id)" variant="destructive">已失效</Badge> {{ item.name }} {{ item.email }}</span>
        <Button type="button" variant="ghost" :disabled="validating" :aria-label="'移除' + (item.name || item.email)" @click="removeChosen(item.id, index)">移除</Button>
      </li>
    </ul>

    <template #footer>
      <Button
        type="button"
        variant="ghost" class="mr-auto"
        :disabled="!chosen.length || !!error || validating"
        :aria-expanded="showChosen && !!chosen.length && !error"
        @click="toggleChosen"
      >
        <span aria-live="polite">已勾选 {{ chosen.length }} 位负责人</span>
        <span v-if="chosen.length" class="text-[color:var(--color-info)]">{{ showChosen ? '收起' : '查看' }}</span>
      </Button>
      <div class="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" :disabled="validating" @click="close">取消</Button>
        <Button type="button" :disabled="!chosen.length || loading || !!error || validating || !!invalid.size" @click="confirmSelection">
          {{ validating ? '正在核对…' : '导入选中的负责人 (' + chosen.length + ')' }}
        </Button>
      </div>
    </template>
  </AppModal>
  <ContactFormModal v-model="creating" inline @saved="created" />
</template>

<script setup>
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RefreshCw, Search, UserPlus } from 'lucide-vue-next'
import AppModal from '../ui/AppModal.vue'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import TableFrame from '../ui/TableFrame.vue'
import ContactFormModal from './ContactFormModal.vue'
import { fetchAddressBookContacts, validateAddressBookContacts } from '../../api'
import { checkValidatedContacts, invalidOwnerIds, ownerFromContact, ownerReferences } from '../../lib/contactSelection'
import { readErrorInfo } from '../../lib/format'
import { useAddressBookPage, useContactSelection } from '../../composables/useAddressBook'
import { useBeforeUnloadGuard } from '../../composables/useWorkspaceNavigation'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  existingIds: { type: Array, default: () => [] },
  existingEmails: { type: Array, default: () => [] },
})

const emit = defineEmits(['update:modelValue', 'select'])

const isOpen = () => props.modelValue
const { query, contacts, total, page, pageSize, loading, error, reload, goToPage, changePageSize } =
  useAddressBookPage(fetchAddressBookContacts, { enabled: true, isOpen })
const {
  rows, selectable, allSelected, partiallySelected, chosen, invalid, markInvalid, addCreated,
  toggleRow, togglePage, removeContact, clearSelection,
} = useContactSelection(contacts, () => props.existingEmails, () => props.existingIds)
const creating = ref(false)
const validating = ref(false)
const validationError = ref('')
const notice = ref('')
const feedback = ref(null)
let request
onBeforeUnmount(() => request?.abort())
const showChosen = ref(false)
const searchInput = ref(null)
const chosenList = ref(null)
useBeforeUnloadGuard(() => props.modelValue && chosen.value.length > 0)

watch(isOpen, (open) => {
  if (open) return
  request?.abort()
  validationError.value = notice.value = ''
  creating.value = validating.value = false
  clearSelection()
  showChosen.value = false
}, { flush: 'sync' })

function retry() {
  searchInput.value?.focus()
  reload()
}

async function toggleChosen() {
  showChosen.value = !showChosen.value
  if (showChosen.value) {
    await nextTick()
    chosenList.value?.querySelector('button')?.focus()
  }
}

async function removeChosen(id, index) {
  removeContact(id)
  if (!invalid.value.size) validationError.value = ''
  notice.value = ''
  if (!chosen.value.length) showChosen.value = false
  await nextTick()
  const buttons = chosenList.value?.querySelectorAll('button')
  const target = buttons?.length ? buttons[Math.min(index, buttons.length - 1)] : searchInput.value
  target?.focus()
}

function close() {
  if (!validating.value && !creating.value) emit('update:modelValue', false)
}

async function created(item) {
  if (!isOpen()) return
  const added = addCreated(item)
  notice.value = added ? '已新增并勾选。' : '已创建记录，请核对名单后选择。'
  showChosen.value = true
  reload()
  await nextTick()
  await nextTick()
  const target = added ? chosenList.value?.querySelector('li:last-child button') : feedback.value
  target?.focus()
}

async function confirmSelection() {
  if (!chosen.value.length || loading.value || error.value || validating.value || invalid.value.size) return
  validating.value = true
  validationError.value = notice.value = ''
  request = new AbortController()
  const { signal } = request
  try {
    const refs = ownerReferences(chosen.value.map(item => ownerFromContact(item)))
    const data = await validateAddressBookContacts(refs, signal)
    if (signal.aborted || !isOpen()) return
    emit('select', checkValidatedContacts(refs, data).map(item => ownerFromContact(item)))
    emit('update:modelValue', false)
  } catch (cause) {
    if (signal.aborted) return
    const { code, message } = readErrorInfo(cause, '负责人核对失败，请重试。')
    if (code === 'CONTACT_SELECTION_STALE') {
      markInvalid(invalidOwnerIds(cause))
      showChosen.value = true
    }
    validationError.value = message
    await nextTick()
    feedback.value?.focus()
  } finally {
    if (!signal.aborted) validating.value = false
  }
}
</script>
