<script setup>
import { computed, ref } from 'vue'
import { ChevronLeft, ShieldCheck, SlidersHorizontal, UserRound, UserPlus, Users } from 'lucide-vue-next'
import { accountAccess } from '@/api'
import AppModal from '@/components/ui/AppModal.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'

import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Alert } from '@/components/ui/alert'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import IconChip from '@/components/ui/IconChip.vue'
import SearchField from '@/components/ui/SearchField.vue'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import SystemAccessList from '@/components/system/SystemAccessList.vue'

const open = ref(false)
const busy = ref(false)
const error = ref('')
const message = ref('')
const data = ref({ accounts: [], systems: [] })
const mode = ref('list')
const draft = ref({})
const search = ref('')
const owned = (name) => data.value.systems.filter(s => s.owner === name)
const filter = ref('all')
const systemsOwned = computed(() => owned(draft.value.username))
const changed = computed(() => {
  if (mode.value !== 'edit') return true
  const original = data.value.accounts.find(a => a.username === draft.value.username)
  return original.enabled !== draft.value.enabled || original.system_ids.length !== draft.value.system_ids.length
    || original.system_ids.some(id => !draft.value.system_ids.includes(id))
})
const options = computed(() => data.value.systems.filter(s => s.owner !== draft.value.username
  && (filter.value === 'all' || draft.value.system_ids.includes(s.id))
  && s.name.toLowerCase().includes(search.value.trim().toLowerCase())))
const title = computed(() => mode.value === 'create' ? '新增账号'
  : mode.value === 'edit' ? '管理权限' : '账号管理')

function show(view, account) {
  error.value = message.value = search.value = ''
  filter.value = 'all'
  mode.value = view
  draft.value = account ? { ...account, system_ids: [...account.system_ids] } : {}
}
function toggle(id, checked) {
  const ids = new Set(draft.value.system_ids)
  if (checked) ids.add(id)
  else ids.delete(id)
  draft.value.system_ids = [...ids]
}
async function load(notice = '') {
  show('list')
  data.value = { accounts: [], systems: [] }
  busy.value = true
  open.value = true
  try {
    data.value = await accountAccess.list()
    message.value = notice
  } catch {
    error.value = '无法读取账号列表，请重新打开账号管理。'
  } finally {
    busy.value = false
  }
}
async function save() {
  if (busy.value || !changed.value) return
  busy.value = true
  error.value = ''
  const { username, version, enabled, system_ids } = draft.value
  try {
    if (mode.value === 'create') await accountAccess.create(draft.value)
    else await accountAccess.save(username, { version, enabled, system_ids })
    await load('已保存账号 ' + username + ' 的设置。')
  } catch (err) {
    const detail = err.response?.data?.detail
    error.value = detail?.message || (typeof detail === 'string' ? detail : '保存失败，请重新读取账号后重试。')
  } finally {
    busy.value = false
  }
}
function close() {
  if (busy.value) return
  open.value = false
  show('list')
}
</script>

<template>
  <Button type="button" variant="outline" @click="load()"><Users data-icon="inline-start" aria-hidden="true" />账号管理</Button>
  <AppModal :model-value="open" :title="title" :width="mode === 'create' ? 'md' : 'lg'" @update:model-value="close">
    <div class="flex min-w-0 flex-col gap-4">
      <Alert v-if="error" variant="destructive" role="alert">{{ error }}</Alert>
      <Alert v-if="message" variant="info" role="status">{{ message }}</Alert>
      <template v-if="mode === 'list'">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-col gap-1">
            <h3 class="flex items-center gap-2 text-sm font-semibold">
              平台账号<Badge v-if="!busy" variant="secondary">{{ data.accounts.length }}</Badge>
            </h3>
            <p class="text-xs text-muted-foreground">普通账号可维护自建和获授权的系统，所有账号共用负责人名单。</p>
          </div>
          <Button :disabled="busy" @click="show('create')"><UserPlus data-icon="inline-start" aria-hidden="true" />新增账号</Button>
        </div>
        <Skeleton v-if="busy" class="h-32" aria-label="正在读取账号" />
        <ItemGroup v-else class="gap-2" aria-label="平台账号">
          <Item v-for="user in data.accounts" :key="user.username" role="listitem" variant="outline">
            <IconChip :icon="user.admin ? ShieldCheck : UserRound" :tone="user.admin ? 'primary' : 'neutral'" />
            <ItemContent class="min-w-0 basis-40">
              <div class="flex flex-wrap items-center gap-2">
                <strong class="break-all font-semibold">{{ user.username }}</strong>
                <Badge :variant="user.admin ? 'info' : user.enabled ? 'ok' : 'neutral'">
                  {{ user.admin ? '平台管理员' : user.enabled ? '已启用' : '已停用' }}
                </Badge>
              </div>
              <p class="text-xs text-muted-foreground">
                {{ user.admin ? '全部系统 · 可管理账号和设置' : '自建 ' + owned(user.username).length + ' 个 · 额外授权 ' + user.system_ids.length + ' 个' }}
              </p>
            </ItemContent>
            <Button v-if="!user.admin" class="ml-auto" size="sm" variant="outline" @click="show('edit', user)">
              <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />管理权限
            </Button>
          </Item>
        </ItemGroup>
      </template>
      <form v-else id="account-edit" @submit.prevent="save">
        <FieldGroup v-if="mode === 'create'" class="gap-4">
          <Field>
            <FieldLabel for="new-account">账号</FieldLabel>
            <Input id="new-account" v-model="draft.username" required maxlength="32" pattern="[a-z][a-z0-9_.\-]{0,31}" autocomplete="off" />
            <FieldDescription>以小写字母开头，可包含小写字母、数字、点、下划线和连字符。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel for="new-password">初始密码</FieldLabel>
            <Input id="new-password" v-model="draft.password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" />
            <FieldDescription>8 到 128 个字符，须包含大小写英文字母。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel for="confirm-password">确认密码</FieldLabel>
            <Input id="confirm-password" v-model="draft.confirm_password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" />
            <FieldDescription>新账号默认仅可维护自建系统。</FieldDescription>
          </Field>
        </FieldGroup>
        <FieldGroup v-else class="gap-4">
          <Item variant="muted" class="gap-3">
            <IconChip :icon="UserRound" />
            <ItemContent class="min-w-0 basis-32">
              <span class="font-semibold break-all">{{ draft.username }}</span>
              <span class="text-xs text-muted-foreground">自建 {{ systemsOwned.length }} 个 · 额外授权 {{ draft.system_ids.length }} 个</span>
            </ItemContent>
            <Field orientation="horizontal" class="ml-auto w-auto">
              <Checkbox id="account-enabled" v-model="draft.enabled" :disabled="busy" />
              <FieldLabel for="account-enabled">启用账号</FieldLabel>
            </Field>
          </Item>
          <Alert v-if="!draft.enabled" variant="destructive">保存后该账号将立即退出，系统和审核记录保留。</Alert>
          <div v-if="systemsOwned.length" class="flex flex-wrap items-center gap-2 text-sm">
            <span class="font-medium">自建系统</span>
            <Badge v-for="system in systemsOwned" :key="system.id" variant="secondary" class="min-w-0 max-w-full">
              <span class="truncate" :title="system.name">{{ system.name }}</span>
            </Badge>
          </div>
          <FieldSet class="min-w-0 gap-3">
            <FieldLegend class="mb-1">额外授权</FieldLegend>
            <FieldDescription>勾选后可完整维护该系统。取消勾选并保存即可收回权限。</FieldDescription>
            <div class="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <SearchField v-model="search" class="min-w-0" label="搜索可授权系统" placeholder="搜索系统名称" clear-label="清空搜索" />
              <SegmentedControl v-model="filter" label="授权筛选"
                :options="[{ label: '全部', value: 'all' }, { label: '已选', value: 'selected', count: draft.system_ids.length }]" />
            </div>
            <SystemAccessList :key="filter + ':' + search" :systems="options" selectable :selected="draft.system_ids"
              :disabled="busy" :empty="search ? '没有匹配的系统' : filter === 'selected' ? '尚未选择系统' : '暂无可授权系统'"
              @select="toggle" />
          </FieldSet>
        </FieldGroup>
      </form>
    </div>
    <template v-if="mode !== 'list'" #footer>
      <Button type="button" variant="outline" :disabled="busy" @click="load()"><ChevronLeft data-icon="inline-start" aria-hidden="true" />返回列表</Button>
      <Button form="account-edit" type="submit" :disabled="busy || !changed">{{ busy ? '保存中…' : mode === 'create' ? '创建账号' : '保存权限' }}</Button>
    </template>
  </AppModal>
</template>
