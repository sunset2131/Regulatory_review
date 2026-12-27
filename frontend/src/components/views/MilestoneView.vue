<template>
  <section ref="panel" class="progress-detail flex min-w-0 flex-col gap-5 [overflow-wrap:anywhere]" aria-label="系统交维历程">
    <div class="flex min-w-0 flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-base font-semibold">当前审核结论</h3>
          <StatusBadge :status="row.status" />
          <span v-if="row.runs.length > 1" class="num text-xs text-muted-foreground">原始未通过 {{ row.failed ?? '未知' }}</span>
        </div>
        <div class="progress-tools flex min-w-0 flex-wrap items-center gap-2">
          <NativeSelect v-model="domain" aria-label="交维历程材料域">
            <NativeSelectOption value="all">全部材料域</NativeSelectOption>
            <NativeSelectOption v-for="option in DOMAIN_OPTIONS" :key="option.value" :value="option.value">
              {{ reviewDomainLabel(option.value) }}
            </NativeSelectOption>
          </NativeSelect>
          <Button variant="outline" :aria-disabled="loading" @click="!loading && refresh()">
            <RefreshCw aria-hidden="true" data-icon="inline-start" />刷新历程
          </Button>
        </div>
      </div>
      <div class="min-w-0 overflow-hidden rounded-xl border border-border">
        <MilestoneRuns
          v-if="effectiveRuns.length" :runs="effectiveRuns" :system-id="systemId" class="current-runs" @report="openLatest"
        />
        <p v-else class="muted px-4 py-3 text-sm">当前范围暂无有效审核。</p>
        <div v-if="row.tasks.length" class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-muted/50 px-4 py-2.5 text-xs">
          <span class="inline-flex items-center gap-1.5 text-muted-foreground">
            <ListTodo class="size-3.5" aria-hidden="true" />任务处理
          </span>
          <span v-for="task in row.tasks" :key="task.id" class="inline-flex flex-wrap items-center gap-1.5">
            {{ task.label }}
            <Badge :variant="task.status === 'failed' ? 'bad' : task.status === 'succeeded' ? 'outline' : 'info'">
              {{ task.text }}
            </Badge>
          </span>
        </div>
      </div>
    </div>

    <div class="flex min-w-0 flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="flex items-center gap-2 text-base font-semibold">
          <History class="size-4 text-primary" aria-hidden="true" />审核历史
        </h3>
        <p class="muted num inline-flex flex-wrap items-center gap-2 text-xs" role="status">
          <template v-if="!loading && !error">
            <Badge variant="neutral" class="rounded-full">
              <template v-if="items.length !== total">已加载 {{ items.length }} / {{ total }} 条</template>
              <template v-else>共 {{ total }} 条</template>
            </Badge>
            <span v-if="total >= 1000">仅展示最近 1000 条事件</span>
          </template>
        </p>
      </div>
      <div v-if="loading" class="flex flex-col gap-2" role="status">
        <span class="muted text-sm">正在加载审核历史…</span>
        <Skeleton class="h-24 w-full" />
      </div>
      <Alert v-else-if="error" variant="destructive">
        <AlertTitle>审核历史加载失败</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
        <Button variant="outline" class="mt-2 w-fit" @click="load()">重试</Button>
      </Alert>
      <EmptyState v-else-if="!items.length" title="暂无审核历史" hint="当前材料域还没有处理记录。" />
      <template v-else>
        <p v-if="cursorReset" role="status" class="muted text-xs">分页已更新，已重新加载最近的审核历史。</p>
        <Alert v-if="paused" variant="info" role="status">
          <AlertDescription>部分任务或 AI 说明仍在处理，自动刷新已暂停。</AlertDescription>
          <Button variant="outline" class="mt-2 w-fit" @click="resume">继续刷新</Button>
        </Alert>
        <MilestoneEvent
          v-for="event in items" :key="event.event_id" :event="event" :system-id="systemId"
          :history-run="historyById.get(event.review_run_id)"
          :latest-run="effectiveRuns.find(run => run.run_id === event.review_run_id)"
          :retrying="retrying.has(event.review_run_id)" :retry-error="retryErrors.get(event.review_run_id)"
          @open-run="$emit('open-run', $event)" @retry="retry"
        />
      </template>
      <div v-if="cursor" ref="sentinel" class="flex flex-col items-center gap-2">
        <p v-if="moreError" role="alert" class="text-sm text-destructive">{{ moreError }}</p>
        <Button variant="outline" :disabled="loadingMore" @click="load(true)">
          {{ loadingMore ? '加载中…' : moreError ? '重试加载更多' : '加载更多' }}
        </Button>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { History, ListTodo, RefreshCw } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import { DOMAIN_OPTIONS, reviewDomainLabel, reviewDomainOf } from '../../lib/format'
import { useMilestoneHistory } from '../../composables/useMilestoneHistory'
import { progressRow } from './milestoneData'
import MilestoneEvent from './MilestoneEvent.vue'
import MilestoneRuns from './MilestoneRuns.vue'

const props = defineProps({
  system: Object,
  runs: { type: Array, default: () => [] },
  systemId: { type: Number, default: null },
  systemName: { type: String, default: '' },
  isGlobal: { type: Boolean, default: false },
  reviewDomain: { type: String, default: 'all' },
  refreshKey: { type: Number, default: 0 },
})
const emit = defineEmits(['open-run', 'refresh'])
const domain = ref('all')
const system = computed(() => props.system?.id === props.systemId ? props.system : { id: props.systemId })
const row = computed(() => progressRow(system.value, domain.value))
// 登记过的材料域可能还没完成首轮审核，保留其筛选与任务，不创建虚拟轮次。
const effectiveRuns = computed(() => row.value.runs.filter(run => run.run_id))
const historyById = computed(() => new Map(props.runs
  .filter(run => run.system_id === props.systemId)
  .map(run => [run.id, run])))

watch([() => props.systemId, () => props.reviewDomain], () => {
  // 只有一个有效域时也需看到尚未生效的新增域、切换任务。
  domain.value = progressRow(system.value).runs.length > 1 ? reviewDomainOf(props.reviewDomain) || 'all' : 'all'
}, { immediate: true })

const { items, total, cursor, cursorReset, loading, loadingMore, error, moreError, retrying, retryErrors, paused, load, retry, resume }
  = useMilestoneHistory(props, domain, () => emit('refresh'))

// 仅用户主动向下阅读时续页，进入详情、焦点恢复、明细折叠都不自行加载。
const panel = ref(null)
const sentinel = ref(null)
let workspace
let reading = false
function continueReading(event) {
  if (event.type === 'keydown' && !['ArrowDown', 'PageDown', 'End'].includes(event.key)) return
  if (event.type === 'wheel' && event.deltaY <= 0) return
  if (event.type !== 'scroll') reading = true
  if (!reading || !sentinel.value || loadingMore.value || moreError.value || cursorReset.value) return
  if (sentinel.value.getBoundingClientRect().top <= workspace.getBoundingClientRect().bottom + 240) {
    reading = false
    void load(true)
  }
}
const readingEvents = ['wheel', 'touchmove', 'keydown', 'scroll']
watch([loading, loadingMore], () => { reading = false })
onMounted(() => {
  workspace = panel.value?.closest('#workspace')
  for (const type of readingEvents) workspace?.addEventListener(type, continueReading, { passive: true })
})
onBeforeUnmount(() => {
  for (const type of readingEvents) workspace?.removeEventListener(type, continueReading)
})

function openLatest(run) {
  emit('open-run', { system_id: props.systemId, review_run_id: run.run_id })
}

function refresh() {
  emit('refresh')
  void load(false, false)
}
</script>

<style scoped>
.progress-detail { container-type: inline-size; }
@container (max-width: 36rem) {
  .progress-tools { width: 100%; }
  .progress-tools > * { flex: 1 1 auto; }
}
</style>
