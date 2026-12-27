<template>
  <div ref="register" class="register flex min-w-0 flex-auto flex-col gap-4">
    <div>
      <h1 class="page-title">系统登记簿</h1>
      <p class="mt-1 text-sm text-muted-foreground">按业务域、类型和审核结论查找系统。</p>
    </div>
    <TableFrame
      ref="tableFrame"
      label="系统登记簿"
      :loading="loading"
      :error="error"
      :empty="!ordered.length"
      table-class="min-w-[60rem] table-fixed"
      @retry="retry"
    >
      <template #toolbar>
        <SystemListToolbar :items="ordered" :status-of="overallStatus" :can-reset="canReset"
          :loading="loading" :error="error" @reset="reset" @refresh="$emit('refresh')">
          <template #search>
            <SearchField
              id="system-search" ref="search" v-model="query"
              label="筛选系统名称" clear-label="清除搜索词" placeholder="系统名称、别名或域"
            />
          </template>
          <NativeSelect v-for="group in filters" :key="group.key" class="w-full"
            :aria-label="'筛选' + group.label" :model-value="state[group.key]"
            @update:model-value="$emit('change', { [group.key]: $event })">
            <NativeSelectOption value="all">全部{{ group.label }}</NativeSelectOption>
            <NativeSelectOption v-for="value in group.options" :key="value" :value="value">{{ value }}</NativeSelectOption>
          </NativeSelect>
          <template #last>
            <NativeSelect class="w-full" aria-label="筛选审核结论" :model-value="state.status" @update:model-value="$emit('change', { status: $event })">
              <NativeSelectOption value="all">全部结论</NativeSelectOption>
              <NativeSelectOption value="passed">通过</NativeSelectOption>
              <NativeSelectOption value="failed">未通过</NativeSelectOption>
            </NativeSelect>
          </template>
          <template #sort>
            <NativeSelect class="w-full" aria-label="系统排序" :model-value="state.sortBy + '-' + state.sortDir" @update:model-value="selectSort">
              <NativeSelectOption v-for="option in mobileSorts" :key="option.value" :value="option.value">{{ option.label }}</NativeSelectOption>
            </NativeSelect>
          </template>
          <template #conditions>
            <Button v-if="state.reviewDomain !== 'all'" type="button" variant="outline" size="sm" @click="$emit('change', { reviewDomain: 'all' })">
              {{ reviewDomainLabel(state.reviewDomain) }} <X data-icon="inline-end" aria-hidden="true" /><span class="sr-only">移除材料域筛选</span>
            </Button>
            <Button v-if="state.scoreBand !== 'all'" type="button" variant="outline" size="sm" @click="$emit('change', { scoreBand: 'all' })">
              {{ scoreLabels[state.scoreBand] }} <X data-icon="inline-end" aria-hidden="true" /><span class="sr-only">移除分数筛选</span>
            </Button>
          </template>
        </SystemListToolbar>
      </template>

      <template #empty>
        <EmptyState
          :icon="Layers"
          :title="systems.length ? '没有匹配的系统' : '还没有系统'"
          :hint="systems.length ? '请调整筛选条件或搜索词。' : '投递交维材料后即可建立登记簿。'"
        >
          <Button v-if="canReset && systems.length" type="button" variant="outline" @click="reset">清空条件</Button>
          <Button v-if="!systems.length" type="button" @click="$emit('upload')">投递材料</Button>
        </EmptyState>
      </template>

      <template #mobile>
        <div class="divide-hair">
          <article v-for="row in entries" :key="row.system.id" :data-system-id="row.system.id" class="space-y-2 py-3">
            <div class="flex items-center justify-between gap-2">
              <Button variant="link" size="sm" type="button" class="system-name min-w-0 whitespace-normal break-all px-0 text-left text-sm" @click="$emit('open-system', row.system)">{{ row.name }}</Button>
              <StatusBadge :status="row.status" />
            </div>
            <p class="muted break-words text-xs">{{ row.domains }} · {{ row.types }} · {{ row.rounds }}</p>
            <div class="num muted flex flex-wrap justify-between gap-2 text-xs">
              <span>整体均分 {{ row.score }}</span>
              <span>最近审核 {{ row.date }}</span>
            </div>
            <div class="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" @click="$emit('quick-view', row.system)">快览</Button>
              <Button v-if="row.status === 'failed'" type="button" variant="outline" @click="$emit('open-rectification', row.system)">去整改</Button>
              <Button type="button" variant="outline" @click="$emit('open-system', row.system)">查看报告</Button>
            </div>
          </article>
        </div>
      </template>

      <thead class="sticky top-0 z-10">
        <tr>
          <th scope="col">系统名称</th>
          <th scope="col" class="w-[clamp(8rem,13cqi,14rem)]">业务域 / 类型</th>
          <th
            v-for="column in columns"
            :key="column.label"
            scope="col"
            :class="column.width"
            :aria-sort="column.key === state.sortBy ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : undefined"
          >
            <Button variant="link" size="sm"
              v-if="column.key"
              type="button"
              class="gap-1 px-0 font-semibold text-muted-foreground enabled:hover:text-primary"
              @click="$emit('change', nextRegisterSort(state, column.key))"
            >
              {{ column.label }}
              <component :is="sortIcon(column.key)" :size="14" :class="state.sortBy === column.key && 'text-[color:var(--color-primary)]'" aria-hidden="true" />
            </Button>
            <template v-else>{{ column.label }}</template>
          </th>
          <th scope="col" class="w-56 text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in entries"
          :key="row.system.id"
          :data-system-id="row.system.id"
          class="cursor-pointer"
          @click="$emit('open-system', row.system)"
        >
          <td>
            <Button variant="link" size="sm" type="button" class="system-name block w-full truncate px-0 text-left text-sm" :title="row.name" @click.stop="$emit('open-system', row.system)">
              {{ row.name }}
            </Button>
          </td>
          <td>
            <p>{{ row.domains }}</p>
            <p class="muted text-xs">{{ row.types }}</p>
          </td>
          <td class="num">{{ row.rounds }}</td>
          <td><StatusBadge :status="row.status" fixed /></td>
          <td class="num text-right font-medium">{{ row.score }}</td>
          <td class="num muted whitespace-nowrap">{{ row.date }}</td>
          <td class="text-right">
            <div class="inline-flex items-center justify-end gap-1">
              <Button type="button" variant="outline" size="sm" @click.stop="$emit('quick-view', row.system)">快览</Button>
              <Button v-if="row.status === 'failed'" type="button" variant="outline" size="sm" @click.stop="$emit('open-rectification', row.system)">去整改</Button>
              <Button type="button" variant="outline" size="sm" @click.stop="$emit('open-system', row.system)">查看报告</Button>
            </div>
          </td>
        </tr>
      </tbody>

      <template #pagination>
        <AppPagination
          v-if="ordered.length && !loading"
          label="系统分页"
          unit="个系统"
          :page="state.page"
          :page-size="state.pageSize"
          :total="ordered.length"
          @update:page="$emit('change', { page: $event })"
          @update:page-size="$emit('change', { pageSize: $event })"
        />
      </template>
    </TableFrame>
  </div>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import SystemListToolbar from './SystemListToolbar.vue'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import SearchField from '@/components/ui/SearchField.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, ArrowUpDown, Layers, X } from 'lucide-vue-next'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import TableFrame from '../ui/TableFrame.vue'
import { REGISTER_DEFAULTS, nextRegisterSort, systemFacets } from '../../composables/useSystemRegister'
import { formatDate, formatScore, overallScore, overallStatus, reviewDomainLabel } from '../../lib/format'

const props = defineProps({
  systems: { type: Array, required: true },
  state: { type: Object, required: true },
  rows: { type: Array, required: true },
  ordered: { type: Array, required: true },
  loading: Boolean,
  error: { type: String, default: '' },
  restoreTarget: { type: Number, default: null },
})
const emit = defineEmits(['change', 'refresh', 'restored', 'open-system', 'quick-view', 'open-rectification', 'upload'])
const register = ref(null)
const search = ref(null)
const query = computed({
  get: () => props.state.query,
  set: value => emit('change', { query: value }),
})
const filters = [
  { key: 'domain', label: '业务域', options: ['B', 'M', 'S'] },
  { key: 'type', label: '类型', options: ['应用系统', 'OS纳管'] },
]
const columns = [
  { key: 'runs', label: '审核轮次', width: 'w-[clamp(7rem,9cqi,10rem)]' },
  { label: '整体状态', width: 'w-[clamp(7rem,9cqi,10rem)]' },
  { key: 'score', label: '整体均分', width: 'w-[clamp(7rem,9cqi,10rem)] text-right' },
  { key: 'latest', label: '最近审核时间', width: 'w-[clamp(9rem,13cqi,14rem)]' },
]
const mobileSorts = [
  { value: 'latest-desc', label: '最近审核' },
  { value: 'latest-asc', label: '最早审核' },
  { value: 'score-asc', label: '均分升序' },
  { value: 'score-desc', label: '均分降序' },
  { value: 'runs-desc', label: '轮次降序' },
  { value: 'runs-asc', label: '轮次升序' },
]
const scoreLabels = { low: '低于 80 分', mid: '80 至不足 90 分', high: '90 分及以上' }
const canReset = computed(() => Object.keys(REGISTER_DEFAULTS).some(key =>
  key !== 'page' && key !== 'pageSize' && props.state[key] !== REGISTER_DEFAULTS[key],
))

const entries = computed(() => props.rows.map(system => {
  const { domains, types, reviews } = systemFacets(system)
  return {
    system,
    name: system.display_name || system.system_name,
    domains: domains.length ? domains.join('/') + ' 域' : '—',
    types: types.join('/') || '—',
    rounds: (system.run_count || 0) + ' 轮' + (reviews.length > 1 ? ' · ' + reviews.length + ' 域' : ''),
    status: overallStatus(system) || '',
    score: formatScore(overallScore(system)),
    date: formatDate(system.latest_review_at),
  }
}))

function sortIcon(column) {
  if (props.state.sortBy !== column) return ArrowUpDown
  return props.state.sortDir === 'asc' ? ArrowUp : ArrowDown
}

function selectSort(value) {
  const [sortBy, sortDir] = value.split('-')
  emit('change', { sortBy, sortDir })
}

function reset() {
  emit('change', { ...REGISTER_DEFAULTS, pageSize: props.state.pageSize })
  search.value?.focus()
}

function retry() {
  search.value?.focus()
  emit('refresh')
}

const tableFrame = ref(null)
watch(() => [props.state, props.state.page], () => tableFrame.value?.scrollToTop(), { flush: 'post' })

// 两种布局共用同一页。只把焦点交给当前可见的那一行。
watch(() => [props.restoreTarget, props.rows, props.loading, props.error], async () => {
  const id = props.restoreTarget
  if (!id || props.loading || props.error) return
  await nextTick()
  if (!register.value || id !== props.restoreTarget || props.loading || props.error) return
  const targets = register.value.querySelectorAll('[data-system-id="' + id + '"] .system-name')
  const target = [...targets].find(node => node.getClientRects().length)
  if (!target) return
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'center', inline: 'nearest' })
  if (document.activeElement === target) emit('restored', id)
}, { immediate: true, flush: 'post' })
</script>

<style scoped>
.register { container: register / inline-size; }
.system-name {
  font-weight: 500;
  color: var(--color-primary-dark);
}
</style>
