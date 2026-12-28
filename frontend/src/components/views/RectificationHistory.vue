<template>
  <AppCard v-bind="$attrs" aria-label="跨轮整改追踪" body-class="p-0">
    <template #header>
      <div class="min-w-0">
        <h3 class="font-semibold">跨轮整改追踪</h3>
        <p class="mt-1 text-xs text-muted-foreground">{{ scope }}</p>
      </div>
      <SegmentedControl v-if="history?.issues.length" v-model="filter" label="跨轮问题状态" :options="options"
        class="max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:[&>button]:whitespace-normal" />
    </template>

    <p v-if="loading" class="p-4 text-muted-foreground" role="status">正在加载整改历史…</p>
    <Alert v-else-if="error" variant="destructive" class="flex flex-wrap items-center justify-between gap-2">
      <AlertDescription>{{ error }}</AlertDescription>
      <Button variant="outline" size="sm" @click="load">重试加载历史</Button>
    </Alert>
    <template v-else-if="history">
      <Alert v-if="history.truncated" role="status" variant="warning">
        <AlertDescription>历史范围已截断或记录不连续。最多展示同域最近 50 轮、300 组问题，首次发现和核验次数仅统计范围内的记录。</AlertDescription>
      </Alert>
      <EmptyState v-if="!history.issues.length" title="所选范围内暂无可追踪的问题" />
      <EmptyState v-else-if="!filtered.length" title="当前状态下没有问题">
        <Button variant="outline" @click="filter = 'all'">查看全部问题</Button>
      </EmptyState>
      <ul v-else class="divide-y divide-border">
        <li v-for="issue in visible" :key="issue.id" class="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
          <div class="min-w-0 flex-[1_1_16rem]">
            <div class="flex flex-wrap items-center gap-2">
              <Badge :variant="statuses[issue.status]?.tone">{{ statuses[issue.status]?.label }}</Badge>
              <h4 class="min-w-0 font-semibold">{{ issue.item_name }}</h4>
            </div>
            <p class="mt-1 text-sm text-muted-foreground">
              <template v-if="issue.severity">{{ ['fixed', 'manual'].includes(issue.status) ? '原' : '' }}{{ statusMeta(issue.severity).text }} · </template>{{ issue.title }}
            </p>
          </div>
          <div class="num flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{{ firstSeen(issue) }}</span>
            <span>实际核验 {{ issue.verified_count }} 次</span>
          </div>
          <Button variant="outline" size="sm" aria-haspopup="dialog" @click="selected = issue">
            查看历程<span class="sr-only">{{ issue.item_name }} {{ issue.title }}</span>
            <ChevronRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </li>
      </ul>
    </template>
    <template v-if="filtered.length > pageSize" #footer>
      <AppPagination v-model:page="page" label="跨轮问题分页" class="w-full" unit="组问题" fixed-size
        :page-size="pageSize" :total="filtered.length" />
    </template>
  </AppCard>

  <!-- 阅读器和检查结果在历程上方打开。关闭时保留原轮次、滚动位置和按键焦点。 -->
  <AppModal :model-value="!!selected" title="整改历程" :subtitle="scope" layer-class="z-[70]" @update:model-value="close">
    <div v-if="selected" class="flex min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 class="font-semibold">{{ selected.item_name }}</h3>
        <span>{{ selected.title }}</span>
      </div>
      <p v-if="selected.detail && selected.detail !== selected.title" class="whitespace-pre-wrap">{{ selected.detail }}</p>
      <div class="flex flex-col gap-1 text-xs leading-5 text-muted-foreground">
        <p class="num flex flex-wrap gap-x-4 gap-y-1">
          <span>{{ firstSeen(selected) }}</span>
          <span v-if="selected.last_run_no && selected.last_run_no !== selected.first_run_no">最近发现于第 {{ selected.last_run_no }} 轮</span>
          <span>出现 {{ selected.occurrences }} 次</span>
          <span>实际核验 {{ selected.verified_count }} 次</span>
        </p>
        <p>工作簿按规则和字段合并同类问题。缺少字段依据时，只能追踪检查项结论。沿用、复用和人工处置不计入核验。</p>
      </div>
      <ol class="divide-y divide-border rounded-xl border border-border">
        <li v-for="(entry, index) in selected.history" :key="index" class="flex flex-wrap items-start gap-3 p-3">
          <div class="min-w-0 flex-[1_1_16rem]">
            <div class="flex flex-wrap items-center gap-2">
              <span class="num font-semibold">第 {{ entry.run_no }} 轮</span>
              <Badge :variant="events[entry.event]?.tone">{{ events[entry.event]?.label }}</Badge>
              <span v-if="entry.severity && entry.event !== 'pending'" class="text-xs text-muted-foreground">
                检查项{{ statusMeta(entry.severity).text }}
              </span>
            </div>
            <p v-if="entry.detail" class="mt-1 whitespace-pre-wrap leading-6">{{ entry.detail }}</p>
            <p v-if="entry.username" class="mt-1 text-muted-foreground">确认人 {{ entry.username }}</p>
            <p v-if="entry.reason" class="mt-1 whitespace-pre-wrap text-muted-foreground">确认原因 {{ entry.reason }}</p>
          </div>
          <div v-if="hasHistorySource(entry)" class="flex flex-wrap gap-2">
            <Button v-for="action in actions" :key="action.event" size="sm" variant="outline"
              aria-haspopup="dialog" :aria-disabled="pending === entry || unavailable.has(entry)"
              @click="open(entry, action.event)">
              <component :is="action.icon" data-icon="inline-start" aria-hidden="true" />
              {{ action.label }}<span class="sr-only">第 {{ entry.run_no }} 轮</span>
            </Button>
          </div>
          <span v-else class="text-xs text-muted-foreground">无法唯一定位检查项</span>
          <p v-if="pending === entry" class="w-full text-xs text-muted-foreground" role="status">正在核对该轮检查项…</p>
          <Alert v-else-if="unavailable.has(entry) || failure?.entry === entry" variant="destructive">
            <AlertDescription>{{ unavailable.has(entry) ? '无法唯一核实该轮检查项，请在对应轮次的审核报告中核对。' : failure.message }}</AlertDescription>
          </Alert>
        </li>
      </ol>
    </div>
  </AppModal>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronRight, FileSearch, ListTree } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AppCard from '../ui/AppCard.vue'
import AppModal from '../ui/AppModal.vue'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import SegmentedControl from '../ui/SegmentedControl.vue'
import { fetchRectificationHistory, fetchReviewRun } from '../../api'
import { readError, reviewDomainLabel, statusMeta } from '../../lib/format'
import { hasHistorySource, historyCheck, historyStatuses as statuses, matchesHistory } from '../../lib/rectificationHistory'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  systemId: { type: Number, required: true },
  run: { type: Object, required: true },
})
const emit = defineEmits(['open-fields', 'open-item'])
const events = {
  ...statuses,
  inherited: { label: '沿用', tone: 'neutral' },
  reused: { label: '复用', tone: 'neutral' },
  reopened: { label: '复发', tone: 'bad' },
}
const actions = [
  { event: 'open-fields', icon: ListTree, label: '检查结果' },
  { event: 'open-item', icon: FileSearch, label: '源文件' },
]
const history = ref(null)
const error = ref('')
const loading = ref(false)
const filter = ref('all')
const page = ref(1)
const pageSize = 5
const scope = computed(() => {
  const label = reviewDomainLabel(props.run.review_domain || props.run.domain) + ' · 截至第 ' + props.run.run_no + ' 轮'
  return history.value ? label + ' · 统计 ' + history.value.round_count + ' 轮' : label
})
const options = computed(() => {
  const issues = history.value.issues
  return [{ value: 'all', label: '全部', count: issues.length }, ...Object.entries(statuses).map(([value, { label }]) => ({
    value, label, count: issues.filter(issue => issue.status === value).length,
  }))]
})
const filtered = computed(() => {
  const issues = history.value?.issues || []
  return filter.value === 'all' ? issues : issues.filter(issue => issue.status === filter.value)
})
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(filter, () => { page.value = 1 })

function firstSeen(issue) {
  if (!issue.first_run_no) return '首次发现轮次待核对'
  return (history.value.truncated ? '范围内首次发现于第 ' : '首次发现于第 ') + issue.first_run_no + ' 轮'
}

const controller = new AbortController()
async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await fetchRectificationHistory(props.run.id, controller.signal)
    if (controller.signal.aborted) return
    if (!matchesHistory(result, props.systemId, props.run)) throw new Error('整改历史与所选系统或轮次不符，请刷新后重试。')
    history.value = result
  } catch (reason) {
    if (!controller.signal.aborted) error.value = readError(reason, '加载整改历史失败，请重试。')
  } finally {
    loading.value = false
  }
}

const selected = ref(null)
const pending = ref(null)
const failure = ref(null)
const unavailable = ref(new Set())
let detailController

function close() {
  detailController?.abort()
  selected.value = pending.value = failure.value = null
  unavailable.value.clear()
}

async function open(entry, action) {
  if (pending.value === entry || unavailable.value.has(entry)) return
  detailController?.abort()
  detailController = new AbortController()
  const { signal } = detailController
  pending.value = entry
  failure.value = null
  try {
    const response = await fetchReviewRun(entry.run_id, { view: 'compact' }, signal)
    if (signal.aborted) return
    const check = historyCheck(response, history.value, selected.value, entry)
    if (!check) unavailable.value.add(entry)
    else emit(action, check)
  } catch (reason) {
    if (!signal.aborted) failure.value = { entry, message: readError(reason, '加载该轮报告失败，请重试。') }
  } finally {
    if (!signal.aborted) pending.value = null
  }
}

onBeforeUnmount(() => {
  controller.abort()
  detailController?.abort()
})
load()
</script>
