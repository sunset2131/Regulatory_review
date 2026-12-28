<template>
  <div class="flex min-w-0 flex-auto flex-col">
    <Alert v-if="warning" variant="warning" role="status" class="mb-3">{{ warning }}</Alert>
    <TableFrame
      label="负责人"
      :loading="loading"
      :error="error"
      :empty="!contacts.length"
      table-class="min-w-[48rem] table-fixed"
      @retry="retry"
    >
      <template #toolbar>
        <div class="flex min-w-0 flex-auto flex-wrap items-center gap-3">
          <div class="flex min-w-0 basis-full items-center gap-2 sm:max-w-md sm:flex-auto">
            <div class="min-w-0 flex-1">
              <SearchField
                ref="searchInput"
                v-model="searchQuery"
                maxlength="100"
                label="搜索负责人"
                placeholder="搜索姓名、邮箱或联系电话"
                :disabled="writing"
                @keydown.enter="!$event.isComposing && reload()"
              />
            </div>
            <Button type="button" variant="outline" :disabled="loading || !!error || writing" @click="reload">
              <RefreshCw data-icon="inline-start" aria-hidden="true" /> 刷新
            </Button>
          </div>
          <SegmentedControl v-model="selectedEnabled" class="w-full sm:w-auto" label="启用状态" :options="statusOptions" :disabled="writing" />
        </div>
        <div class="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <Button class="grow" variant="outline" :disabled="writing" @click="preview = true">
            <History data-icon="inline-start" aria-hidden="true" />历史待核对
          </Button>
          <Button ref="addButton" class="grow" type="button" :disabled="loading || !!error || writing" @click="edit(null)">
            <UserPlus data-icon="inline-start" aria-hidden="true" /> 新增负责人
          </Button>
        </div>
      </template>
      <template #empty>
        <EmptyState
          :icon="BookUser"
          :title="filtered ? '没有找到符合条件的负责人' : '暂无负责人'"
          :hint="filtered ? '请调整搜索词或启用状态筛选。' : '点击上方「新增负责人」录入第一位常用联系人。'"
        />
      </template>

      <template #mobile>
        <div class="divide-hair">
          <article v-for="item in contacts" :key="item.id" class="space-y-1 break-all py-3 text-sm">
            <h2 class="label">{{ item.name || '（未设置姓名）' }}</h2>
            <p>{{ item.email }}</p>
            <p v-if="item.phone">{{ item.phone }}</p>
            <p v-if="notes(item)" class="text-xs text-[var(--color-warn)]">{{ notes(item) }}</p>
            <Button v-if="item.systems?.length" variant="link" class="h-auto p-0" @click="openAction(item, 'systems')">
              {{ item.systems.length }} 个关联系统
            </Button>
            <p class="muted text-xs">更新于 {{ formatDate(item.updated_at || item.created_at) }}</p>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="secondary" class="mr-auto"
                :aria-pressed="item.enabled"
                :disabled="writing"
                title="切换启用状态"
                @click="openAction(item, 'status')"
              >
                {{ item.enabled ? '已启用' : '已停用' }}
              </Button>
              <Button type="button" variant="outline" :disabled="writing" @click="edit(item)">编辑</Button>
              <Button type="button" variant="destructive" :disabled="writing" @click="openAction(item, 'delete')">删除</Button>
            </div>
          </article>
        </div>
      </template>

      <thead class="sticky top-0 z-10">
        <tr>
          <th scope="col" class="w-[15%]">姓名</th>
          <th scope="col">邮箱</th>
          <th scope="col" class="w-[16%]">联系电话</th>
          <th scope="col" class="w-28">名单状态</th>
          <th scope="col" class="w-28">关联系统</th>
          <th scope="col" class="w-36 text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in contacts" :key="item.id">
          <td class="break-all">
            <p class="font-medium">{{ item.name || '（未设置姓名）' }}</p>
            <p v-if="notes(item)" class="mt-1 text-xs text-[var(--color-warn)]">{{ notes(item) }}</p>
          </td>
          <td class="break-all">
            {{ item.email }}
            <p v-if="item.updated_at" class="muted mt-1 text-xs">更新于 {{ formatDate(item.updated_at) }}</p>
          </td>
          <td class="break-all">{{ item.phone || '—' }}</td>
          <td>
            <Button
              type="button"
              variant="secondary" size="sm"
              :aria-pressed="item.enabled"
              :disabled="writing"
              title="切换启用状态"
              @click="openAction(item, 'status')"
            >
              {{ item.enabled ? '已启用' : '已停用' }}
            </Button>
          </td>
          <td>
            <Button v-if="item.systems?.length" variant="link" size="sm" class="px-0"
              :aria-label="item.name + '的关联系统 ' + item.systems.length + ' 个'" @click="openAction(item, 'systems')">
              {{ item.systems.length }} 个系统
            </Button>
            <span v-else class="muted text-xs">未关联</span>
          </td>
          <td>
            <div class="flex justify-end gap-1">
              <Button type="button" variant="ghost" size="sm" :disabled="writing" @click="edit(item)">编辑</Button>
              <Button type="button" variant="destructive" size="sm" :disabled="writing" @click="openAction(item, 'delete')">删除</Button>
            </div>
          </td>
        </tr>
      </tbody>
      <template #pagination>
        <AppPagination
          label="负责人分页"
          unit="人"
          :page="page"
          :page-size="pageSize"
          :total="total"
          :loading="loading"
          :disabled="writing"
          @update:page="goToPage"
          @update:page-size="changePageSize"
        />
      </template>
    </TableFrame>

    <ContactFormModal v-model="modalOpen" :contact="editing" @saved="saved" @refresh="reloadAndFocus()" />
    <LegacyContactsModal v-model="preview" @open-system="openSystem" />
    <AppModal :model-value="!!action" width="md" :title="actionTitle" @update:model-value="closeAction">
      <div v-if="target" class="flex flex-col gap-4 text-sm">
        <Item variant="muted" class="gap-3">
          <IconChip :icon="BookUser" />
          <ItemContent class="min-w-0">
            <span class="font-semibold [overflow-wrap:anywhere]">{{ target.name }}</span>
            <span class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ target.email }}</span>
          </ItemContent>
          <Badge v-if="action !== 'delete' || blocked" variant="info">关联 {{ target.systems?.length || 0 }} 个系统</Badge>
        </Item>
        <p v-if="action === 'delete'">{{ blocked ? '请先在以下系统中解除关联，再删除此人。' : '此人未关联系统。删除后将从负责人名单移除。' }}</p>
        <p v-else-if="action === 'status'">
          {{ target.enabled ? '停用后，此人不能再被选为负责人，也不会接收关联通知。每个系统须保留至少一名有效负责人。' : '启用后，资料完整的负责人可供选择。' }}
        </p>
        <SystemAccessList v-if="target.systems?.length" :systems="target.systems" :disabled="writing" @open="openSystem" />
        <div v-if="actionError" ref="actionAlert" tabindex="-1" role="alert" class="text-destructive">{{ actionError }}</div>
      </div>
      <template #footer>
        <Button variant="outline" data-initial-focus :disabled="writing" @click="closeAction">{{ action === 'systems' ? '返回名单' : '取消' }}</Button>
        <Button v-if="outdated" variant="outline" @click="refreshAction">刷新名单</Button>
        <Button v-else-if="action !== 'systems' && !blocked" :variant="action === 'delete' || target?.enabled ? 'destructive' : 'default'"
          :disabled="writing" @click="confirmAction">
          {{ writing ? '处理中…' : action === 'delete' ? '确认删除' : target?.enabled ? '确认停用' : '确认启用' }}
        </Button>
      </template>
    </AppModal>
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from 'vue'
import { BookUser, History, RefreshCw, UserPlus } from 'lucide-vue-next'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Item, ItemContent } from '@/components/ui/item'
import IconChip from '../ui/IconChip.vue'
import SystemAccessList from '../system/SystemAccessList.vue'
import { Button } from '@/components/ui/button'
import AppModal from '../ui/AppModal.vue'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import SearchField from '../ui/SearchField.vue'
import SegmentedControl from '../ui/SegmentedControl.vue'
import TableFrame from '../ui/TableFrame.vue'
import ContactFormModal from '../system/ContactFormModal.vue'
import LegacyContactsModal from '../system/LegacyContactsModal.vue'
import { deleteAddressBookContact, fetchAddressBookContacts, updateAddressBookContact } from '../../api'
import { formatDate, readErrorInfo } from '../../lib/format'
import { useAddressBookPage } from '../../composables/useAddressBook'

const emit = defineEmits(['notify', 'open-system'])
const {
  contacts, total, page, pageSize, loading, error, query: searchQuery, selectedEnabled, reload, goToPage, changePageSize,
} = useAddressBookPage(fetchAddressBookContacts)
const filtered = computed(() => Boolean(searchQuery.value.trim()) || selectedEnabled.value !== 'all')
const searchInput = ref(null)
const addButton = ref(null)
const preview = ref(false)
const editing = ref(null)
const modalOpen = ref(false)
const writing = ref(false)
const warning = ref('')
const action = ref('')
const target = ref(null)
const actionError = ref('')
const actionAlert = ref(null)
const outdated = ref(false)
const blocked = computed(() => action.value === 'delete' && target.value?.systems?.length)
const actionTitle = computed(() => ({
  delete: '确认删除负责人', status: target.value?.enabled ? '停用负责人' : '启用负责人', systems: '关联系统',
})[action.value] || '')
const statusOptions = [
  { label: '全部', value: 'all' },
  { label: '仅已启用', value: true },
  { label: '仅已停用', value: false },
]

function notes(item) {
  return (item.issues || []).join(' ')
}

function retry() {
  searchInput.value?.focus()
  reload()
}

// 行可能因更新后移出当前筛选范围而消失；若用户已移动焦点，不抢回。
async function reloadAndFocus(preferred) {
  await reload()
  await nextTick()
  const search = searchInput.value?.element()
  if (!search || (document.activeElement !== document.body && document.activeElement !== search.closest('main'))) return
  const focus = preferred && !preferred.disabled ? preferred : search
  focus.focus()
}

function edit(item) {
  editing.value = item
  modalOpen.value = true
}

function saved(item) {
  warning.value = notes(item)
  emit('notify', { title: '负责人名单', message: editing.value ? '已更新负责人资料。' : '已新增负责人。', tone: 'ok' })
  reloadAndFocus(editing.value ? null : addButton.value?.element())
}

function openAction(item, next) {
  target.value = item
  action.value = next
  actionError.value = ''
  outdated.value = false
}

function closeAction() {
  if (!writing.value) action.value = ''
}

function refreshAction() {
  closeAction()
  reloadAndFocus()
}

async function openSystem(id) {
  if (writing.value) return
  preview.value = false
  closeAction()
  await nextTick()
  emit('open-system', id)
}

async function confirmAction() {
  if (writing.value || outdated.value || blocked.value || !['delete', 'status'].includes(action.value)) return
  writing.value = true
  actionError.value = ''
  const item = target.value
  try {
    if (action.value === 'delete') {
      await deleteAddressBookContact(item)
      warning.value = ''
    } else {
      const result = await updateAddressBookContact(item, { enabled: !item.enabled })
      warning.value = notes(result)
    }
    emit('notify', {
      title: '负责人名单', message: action.value === 'delete' ? '已删除负责人。' : item.enabled ? '已停用负责人。' : '已启用负责人。', tone: 'ok',
    })
    action.value = ''
  } catch (cause) {
    const { code, message } = readErrorInfo(cause, '操作失败，请重试。')
    actionError.value = message
    outdated.value = ['CONTACT_VERSION_STALE', 'CONTACT_IMPACT_STALE', 'CONTACT_NOT_FOUND', 'CONTACT_IN_USE'].includes(code)
  } finally {
    writing.value = false
    if (action.value) {
      await nextTick()
      actionAlert.value?.focus()
    } else await reloadAndFocus()
  }
}
</script>
