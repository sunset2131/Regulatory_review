<template>
  <TableFrame
    ref="tableFrame"
    class="progress-overview"
    label="交维总进度" table-class="progress-table"
    :loading="loading" :error="error" :empty="!ordered.length" @retry="$emit('refresh')"
  >
    <template #toolbar>
      <SystemListToolbar :items="rows" :task-failures="taskFailures" :can-reset="filtered"
        :loading="loading" :error="error" @reset="reset" @refresh="$emit('refresh')">
        <template #search>
          <SearchField
            ref="search" class="w-full" data-progress-search label="搜索交维系统" placeholder="系统名称或别名"
            clear-label="清空搜索词" :model-value="state.keyword"
            @update:model-value="change({ keyword: $event })"
          />
        </template>
        <NativeSelect class="w-full" aria-label="适用材料域" :model-value="state.domain" @update:model-value="change({ domain: $event })">
          <NativeSelectOption value="all">全部材料域</NativeSelectOption>
          <NativeSelectOption v-for="domain in DOMAIN_OPTIONS" :key="domain.value" :value="domain.value">{{ reviewDomainLabel(domain.value) }}</NativeSelectOption>
        </NativeSelect>
        <NativeSelect class="w-full" aria-label="当前结论" :model-value="state.status" @update:model-value="change({ status: $event })">
          <NativeSelectOption value="all">全部结论</NativeSelectOption>
          <NativeSelectOption value="passed">通过</NativeSelectOption>
          <NativeSelectOption value="failed">未通过</NativeSelectOption>
          <NativeSelectOption value="unknown">未知</NativeSelectOption>
        </NativeSelect>
        <template #last>
          <NativeSelect class="w-full" aria-label="任务处理状态" :model-value="state.task" @update:model-value="change({ task: $event })">
            <NativeSelectOption value="all">全部任务状态</NativeSelectOption>
            <NativeSelectOption value="active">进行中</NativeSelectOption>
            <NativeSelectOption value="failed">最近处理失败</NativeSelectOption>
            <NativeSelectOption value="succeeded">最近处理完成</NativeSelectOption>
          </NativeSelect>
        </template>
      </SystemListToolbar>
    </template>

    <template #empty>
      <EmptyState
        :title="systems.length ? '没有匹配的系统' : '还没有系统'"
        :hint="systems.length ? '请调整材料域、结论、任务状态或搜索词。' : '完成首次审核后可在这里查看交维进度。'"
      >
        <Button v-if="filtered" variant="outline" @click="reset">清空条件</Button>
      </EmptyState>
    </template>

    <thead class="sticky top-0 z-10">
      <tr>
        <th scope="col">系统 / 适用域</th>
        <th scope="col">最近有效审核</th>
        <th scope="col">当前结论</th>
        <th scope="col">原始未通过</th>
        <th scope="col">任务处理</th>
        <th scope="col" aria-sort="descending">最近更新</th>
        <th scope="col" class="text-right">查看</th>
      </tr>
    </thead>
    <tbody>
      <template v-for="row in visible" :key="row.id">
        <tr class="progress-row" :data-progress-row="row.id">
          <td class="progress-name">
            <Button
              variant="link" size="sm" class="max-w-full justify-start whitespace-normal break-all px-0 text-left text-sm"
              :aria-label="'快览 ' + row.name" title="系统快览" :data-progress-id="row.id" data-action="quick"
              @click="quick(row)"
            >{{ row.name }}<Eye aria-hidden="true" /></Button>
            <p class="muted text-xs">{{ row.runs.map(run => reviewDomainLabel(run.review_domain)).join(' · ') || '适用域未知' }}</p>
          </td>
          <td data-label="最近有效审核" class="num">
            <div>
              <time class="text-xs" :title="formatFullDate(row.reviewed)">{{ formatDate(row.reviewed) }}</time>
              <p class="muted text-xs">{{ row.single ? roundLabel(row.single) : row.runs.length ? '各域最新轮次' : '暂无有效审核' }}</p>
            </div>
          </td>
          <td class="progress-status">
            <StatusBadge :status="row.status" />
            <p v-if="row.manual" class="muted mt-1 text-xs">{{ row.single ? '人工确认' : '含人工确认' }}</p>
          </td>
          <td data-label="原始未通过" class="num">{{ row.failed ?? '未知' }}</td>
          <td data-label="任务处理">
            <div class="space-y-1 text-xs">
              <p v-for="task in row.tasks" :key="task.id" :title="formatFullDate(task.updated_at)">
                <span class="font-medium" :class="{ 'text-destructive': task.status === 'failed' }">{{ task.text }}</span>
                <span v-if="task.label" class="muted"> · {{ task.label }}</span>
              </p>
              <span v-if="!row.tasks.length" class="muted">暂无记录</span>
            </div>
          </td>
          <td data-label="最近更新" class="num text-xs">
            <time :title="formatFullDate(row.updated)">{{ formatDate(row.updated) }}</time>
          </td>
          <td class="progress-actions">
            <div class="flex flex-wrap items-center justify-end gap-1">
              <Button
                variant="link" size="sm" :data-progress-id="row.id" data-action="history"
                @click="open(row, 'history')"
              >查看历史</Button>
              <Button
                v-if="row.single?.run_id" variant="outline" size="sm"
                :data-progress-id="row.id" data-action="report" :data-domain="row.single.review_domain"
                @click="open(row, 'report', row.single)"
              >查看报告</Button>
              <Button
                v-else-if="row.runs.length > 1" variant="outline" size="sm"
                :aria-expanded="expanded(row)" :aria-controls="'progress-runs-' + row.id"
                @click="toggle(row.id)"
              >{{ expanded(row) ? '收起' : '展开' }} {{ row.runs.length }} 域
                <ChevronUp v-if="expanded(row)" data-icon="inline-end" aria-hidden="true" />
                <ChevronDown v-else data-icon="inline-end" aria-hidden="true" />
              </Button>
            </div>
          </td>
        </tr>
        <tr v-if="expanded(row)" :id="'progress-runs-' + row.id" class="progress-runs bg-muted">
          <td colspan="7"><MilestoneRuns :system-id="row.id" :runs="row.runs" @report="open(row, 'report', $event)" /></td>
        </tr>
      </template>
    </tbody>
    <template #pagination>
      <AppPagination
        v-if="ordered.length && !loading" label="交维总进度分页" unit="个系统" :page="state.page"
        :page-size="state.pageSize" :total="ordered.length"
        @update:page="change({ page: $event })" @update:page-size="change({ pageSize: $event })"
      />
    </template>
  </TableFrame>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Eye } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import SearchField from '../ui/SearchField.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import TableFrame from '../ui/TableFrame.vue'
import SystemListToolbar from '../systems/SystemListToolbar.vue'
import { DOMAIN_OPTIONS, formatDate, formatFullDate, reviewDomainLabel } from '../../lib/format'
import { progressRows, roundLabel } from './milestoneData'
import MilestoneRuns from './MilestoneRuns.vue'

const props = defineProps({
  systems: { type: Array, default: () => [] },
  loading: Boolean,
  error: { type: String, default: '' },
  navigation: { type: Object, required: true },
})
const emit = defineEmits(['refresh', 'open-system', 'quick-view'])
const { state, pending, change, reset: resetFilters, toggle, mark, locate } = props.navigation
const search = ref(null)
function reset() {
  resetFilters()
  search.value?.focus()
}

const tableFrame = ref(null)
watch(
  () => [state.keyword, state.domain, state.status, state.task, state.page, state.pageSize],
  () => tableFrame.value?.scrollToTop(),
  { flush: 'post' },
)
const filtered = computed(() => Boolean(state.keyword) || [state.domain, state.status, state.task].some(value => value !== 'all'))
const rows = computed(() => progressRows(props.systems, state))
const ordered = computed(() => rows.value.map(row => row.system))
const visible = computed(() => rows.value.slice((state.page - 1) * state.pageSize, state.page * state.pageSize))
const taskFailures = computed(() => rows.value.filter(row => row.tasks.some(task => task.status === 'failed')).length)

function expanded(row) {
  return row.runs.length > 1 && state.expanded.includes(row.id)
}

function quick(row) {
  mark(row.id, 'quick')
  emit('quick-view', { system: row.system, ordered: ordered.value })
}

function open(row, action, run) {
  mark(row.id, action, run?.review_domain)
  const target = { id: row.id, ordered: ordered.value, tab: action === 'history' ? 'progress' : 'report' }
  const runId = run?.run_id || (state.domain !== 'all' && row.single?.run_id)
  if (runId) target.runId = runId
  emit('open-system', target)
}

watch([ordered, pending, () => props.loading, () => props.error], () => {
  if (props.loading || props.error) return
  state.page = Math.min(state.page, Math.max(1, Math.ceil(ordered.value.length / state.pageSize)))
  if (pending.value) void locate(ordered.value)
}, { immediate: true })
</script>

<style scoped>
.progress-overview { container-type: inline-size; }
.progress-overview :deep(.progress-table) { --table-cell-x: .625rem; }
th, .progress-row time { white-space: nowrap; }
.progress-name { width: 22%; min-width: 9rem; }
.progress-actions { width: 12.5rem; }
.progress-runs td { padding-block: .25rem; }
@container (max-width: 57rem) {
  :deep(.progress-table), tbody, .progress-runs, .progress-runs td { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .progress-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: .5rem;
    padding: .75rem;
  }
  .progress-row:not(:first-child) { border-top: 1px solid var(--table-rule); }
  .progress-row td {
    width: auto;
    min-width: 0;
    border: 0;
    padding: 0;
    grid-column: 1 / -1;
    font-size: .875rem;
  }
  .progress-row .progress-name { grid-column: 1; }
  .progress-row .progress-status { grid-row: 1; grid-column: 2; text-align: right; }
  .progress-row [data-label] { display: flex; gap: .75rem; justify-content: space-between; text-align: right; }
  .progress-row [data-label]::before { content: attr(data-label); flex: none; color: var(--color-muted); font-size: .75rem; }
  .progress-row [data-label] time, .progress-row [data-label] time + p { display: inline; margin-left: .25rem; }
}
</style>
