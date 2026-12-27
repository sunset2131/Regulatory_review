<template>
  <TableFrame
    ref="tableFrame"
    class="progress-overview"
    label="材料域审核" table-class="progress-table"
    :class="{ 'filtered-domain': scopedDomain }"
    :loading="loading" :error="error" :empty="!ordered.length" @retry="$emit('refresh')"
  >
    <template #toolbar>
      <SystemListToolbar :items="rows" :task-failures="taskFailures" :can-reset="filtered"
        :loading="loading" :error="error" @reset="reset" @refresh="$emit('refresh')">
        <template v-if="scopedDomain" #conditions>
          <Badge variant="info">仅统计 {{ reviewDomainLabel(state.domain) }}</Badge>
        </template>
        <template #search>
          <SearchField
            ref="search" class="w-full" data-progress-search label="搜索审核系统" placeholder="系统名称或别名"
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
        :hint="systems.length ? '请调整材料域、结论、任务状态或搜索词。' : '完成首次审核后可在这里查看各域结论。'"
      >
        <Button v-if="filtered" variant="outline" @click="reset">清空条件</Button>
      </EmptyState>
    </template>

    <thead class="sticky top-0 z-10">
      <tr>
        <th scope="col" class="name-col">系统名称</th>
        <th v-for="domain in domains" :id="'register-domain-' + domain" :key="domain" scope="col" class="domain-col">{{ reviewDomainLabel(domain) }}</th>
        <th v-if="scopedDomain" scope="col">均分</th>
        <th scope="col">{{ scopedDomain ? '原始未通过' : '整体结论' }}</th>
        <th scope="col" aria-sort="descending">任务处理 / 最近更新</th>
        <th scope="col" class="text-right">操作</th>
      </tr>
    </thead>
    <tbody>
      <template v-for="row in visible" :key="row.id">
        <tr class="progress-row" :data-progress-row="row.id" :class="{ 'single-domain': scopedDomain }">
          <td class="progress-name">
            <Button
              variant="link" size="sm" class="max-w-full justify-start whitespace-normal break-all px-0 text-left text-sm"
              :aria-label="'快览 ' + row.name" :title="'快览 ' + row.name" :data-progress-id="row.id" data-action="quick"
              @click="quick(row)"
            >
              <span class="line-clamp-2">{{ row.name }}</span>
              <Eye data-icon="inline-end" aria-hidden="true" />
            </Button>
            <p class="muted num text-xs">
              <time v-if="row.reviewed" :title="formatFullDate(row.reviewed)">审核 {{ formatDate(row.reviewed) }}</time>
              <template v-else-if="row.runs.some(run => run.run_id)">审核时间未知</template>
              <template v-else>暂无有效审核</template>
            </p>
          </td>
          <td
            v-for="cell in row.cells" :key="cell.domain" class="domain-col" :class="{ 'empty-domain': !cell.run }"
            :headers="'register-domain-' + cell.domain" :data-review-domain="cell.domain"
          >
            <span :aria-hidden="cell.run?.run_id ? 'true' : undefined" class="domain-label">{{ reviewDomainLabel(cell.domain) }}</span>
            <DomainReportCell :row-id="row.id" :name="row.name" :run="cell.run" @report="open(row, 'cell', $event)" />
          </td>
          <td v-if="scopedDomain" data-label="均分" class="num">{{ formatScore(row.single?.average_score) }}</td>
          <td class="progress-status">
            <span v-if="!scopedDomain" class="font-medium">{{ statusMeta(row.status).text }}</span>
            <div class="original-count num" :class="{ 'muted text-xs': !scopedDomain }">
              <span>原始未通过 </span><span class="whitespace-nowrap" data-label="原始未通过">{{ row.failed ?? '未知' }}</span>
            </div>
          </td>
          <td class="progress-task">
            <div class="flex flex-col gap-1 text-xs">
              <p v-for="task in row.tasks" :key="task.id" :title="formatFullDate(task.updated_at)">
                <span class="font-medium" :class="{ 'text-destructive': task.status === 'failed' }">{{ task.text }}</span>
                <span v-if="task.label" class="muted"> · {{ task.label }}</span>
              </p>
              <span v-if="!row.tasks.length" class="muted">暂无任务</span>
              <time class="muted num" :title="formatFullDate(row.updated)">更新 {{ formatDate(row.updated) }}</time>
            </div>
          </td>
          <td class="progress-actions">
            <div class="flex flex-wrap items-center justify-end gap-2">
              <Button
                v-if="!scopedDomain && row.runs.length" variant="outline" size="sm"
                :aria-expanded="expanded(row)" :aria-controls="expanded(row) ? 'progress-runs-' + row.id : undefined"
                :aria-label="(expanded(row) ? '收起 ' : '展开 ') + row.runs.length + ' 域明细'"
                @click="toggle(row.id)"
              >{{ expanded(row) ? '收起' : '明细' }}
                <ChevronUp v-if="expanded(row)" data-icon="inline-end" aria-hidden="true" />
                <ChevronDown v-else data-icon="inline-end" aria-hidden="true" />
              </Button>
              <Button
                variant="outline" size="sm" :data-progress-id="row.id" data-action="history"
                @click="open(row, 'history')"
              >查看历程</Button>
            </div>
          </td>
        </tr>
        <Transition v-if="!scopedDomain && row.runs.length" name="runs" @before-leave="el => { el.inert = true }">
          <tr v-if="expanded(row)" :id="'progress-runs-' + row.id" class="progress-runs bg-muted">
            <td :colspan="domains.length + 4">
              <div class="runs-reveal">
                <div class="min-h-0 overflow-hidden">
                  <MilestoneRuns
                    class="py-[var(--table-cell-y)]" :system-id="row.id" :runs="row.runs"
                    @report="open(row, 'report', $event)"
                  />
                </div>
              </div>
            </td>
          </tr>
        </Transition>
      </template>
    </tbody>
    <template #pagination>
      <AppPagination
        v-if="ordered.length && !loading" label="材料域审核分页" unit="个系统" :page="state.page"
        :page-size="state.pageSize" :total="ordered.length"
        @update:page="change({ page: $event })" @update:page-size="change({ pageSize: $event })"
      />
    </template>
  </TableFrame>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Eye } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import SearchField from '../ui/SearchField.vue'
import DomainReportCell from './DomainReportCell.vue'
import TableFrame from '../ui/TableFrame.vue'
import SystemListToolbar from '../systems/SystemListToolbar.vue'
import { DOMAIN_OPTIONS, formatDate, formatFullDate, formatScore, reviewDomainLabel, statusMeta } from '../../lib/format'
import { progressRows } from './milestoneData'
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
const scopedDomain = computed(() => state.domain !== 'all')
const domains = computed(() => scopedDomain.value ? [state.domain] : DOMAIN_OPTIONS.map(option => option.value))
const visible = computed(() => {
  const start = (state.page - 1) * state.pageSize
  return rows.value.slice(start, start + state.pageSize).map(row => ({
    ...row,
    cells: domains.value.map(domain => ({ domain, run: row.runs.find(run => run.review_domain === domain) })),
  }))
})
const taskFailures = computed(() => rows.value.filter(row => row.tasks.some(task => task.status === 'failed')).length)

function expanded(row) {
  return !scopedDomain.value && row.runs.length > 0 && state.expanded.includes(row.id)
}

function quick(row) {
  mark('quick')
  emit('quick-view', { system: row.system, ordered: ordered.value })
}

function open(row, action, run) {
  mark(action, run?.review_domain)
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
.progress-overview :deep(.progress-table) {
  --table-cell-x: .5rem;
  table-layout: fixed;
}
th.name-col { width: 17%; }
th.domain-col { width: 10.25%; }
th:last-child { width: 11rem; }
th[aria-sort] { width: 14.5%; }
.domain-col { text-align: center; }
td.domain-col { padding-inline: .125rem; }
.domain-label { display: none; }
.progress-name, .progress-task { overflow-wrap: anywhere; }
.progress-name, th.name-col { padding-left: 1rem; }
.progress-actions, th:last-child { padding-right: 1rem; }
.progress-overview.filtered-domain th.name-col { width: 28%; }
.progress-overview.filtered-domain th.domain-col { width: 16%; }
.progress-overview.filtered-domain th:last-child { width: 7rem; }
/* 单元格的上下留白随内容一起收起，行高由实际域数和换行决定。 */
.progress-runs td { padding-block: 0; }
@media (prefers-reduced-motion: no-preference) {
  .runs-reveal { display: grid; grid-template-rows: 1fr; }
  .runs-enter-active, .runs-leave-active {
    --runs-duration: 160ms;
    transition: opacity var(--runs-duration) ease-out;
  }
  .runs-leave-active { --runs-duration: 130ms; }
  :is(.runs-enter-active, .runs-leave-active) .runs-reveal {
    transition: grid-template-rows var(--runs-duration) ease-out;
  }
  .runs-enter-from, .runs-leave-to { opacity: 0; }
  :is(.runs-enter-from, .runs-leave-to) .runs-reveal { grid-template-rows: 0fr; }
}
@container (59rem <= width <= 65rem) {
  th.name-col { width: 15%; }
  th[aria-sort] { width: 14%; }
}
@container (min-width: 59rem) {
  .single-domain .original-count > span:first-child { display: none; }
}
@container (width < 59rem) {
  :deep(.progress-table), tbody, .progress-runs, .progress-runs td { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .progress-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    align-items: center;
    gap: .75rem .5rem;
    padding: .75rem;
  }
  .progress-row:not(:first-child) { border-top: 1px solid var(--table-rule); }
  .progress-row td {
    min-width: 0;
    border: 0;
    padding: 0;
    font-size: .875rem;
  }
  .progress-name, .progress-task, .progress-actions { grid-column: 1 / -1; }
  .progress-name { grid-row: 1; grid-column: 1 / 4; }
  .progress-row:not(.single-domain) .progress-status { grid-row: 1; grid-column: 4; text-align: right; }
  .domain-label { display: block; color: var(--color-muted); font-size: .75rem; }
  .progress-row .domain-col { align-self: stretch; padding: .25rem; background: var(--table-head); border-radius: var(--radius-ctl); }
  .single-domain .progress-name { grid-column: 1 / -1; }
  .single-domain .progress-status { grid-column: span 2; text-align: right; }
  td[data-label]::before { content: attr(data-label); display: block; color: var(--color-muted); font-size: .75rem; }
  .progress-task > div { flex-direction: row; align-items: center; flex-wrap: wrap; gap: .25rem .75rem; }
  .progress-task time { margin-left: auto; }
}
@container (max-width: 35rem) {
  .progress-row { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }
  .progress-overview :deep(.table-scroll) { min-height: 20rem; }
  .progress-row:not(.single-domain) .progress-name { grid-column: 1; }
  .progress-row:not(.single-domain) .progress-status { grid-column: 2; }
  .single-domain .progress-status { grid-column: 1 / -1; }
  .single-domain td[data-label] { text-align: right; }
  .progress-row .domain-col { display: flex; align-items: center; justify-content: space-between; gap: .125rem; padding-inline: .5rem; }
  .progress-row .empty-domain { display: none; }
  .progress-row .domain-col :deep(button) { flex-shrink: 1; width: auto; }
  .domain-label { flex-shrink: 0; }
}
@container (max-width: 20rem) {
  .progress-row .domain-col { flex-direction: column; justify-content: flex-start; }
}
</style>
