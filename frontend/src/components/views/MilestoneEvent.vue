<template>
  <Card as="article" class="event gap-0 py-0" :data-event="event.event_id" :aria-label="title">
    <CardHeader class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
      <div class="event-info flex min-w-0 items-start gap-3">
        <IconChip class="event-icon" :icon="event.review_run_id ? ClipboardList : ListTodo" :tone="latestRun ? 'primary' : 'neutral'" />
        <div class="flex min-w-0 flex-col gap-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <h4 class="text-base font-semibold [overflow-wrap:anywhere]">{{ title }}</h4>
            <StatusBadge v-if="event.review_status" :status="event.review_status" />
            <Badge v-if="latestRun" variant="info">当前有效轮次</Badge>
            <Badge v-if="event.processing_status && event.processing_status !== 'succeeded'" :variant="processing.tone">
              {{ processing.text }}
            </Badge>
          </div>
          <div class="muted flex min-w-0 flex-wrap items-start gap-x-4 gap-y-1 text-xs leading-5">
            <span v-if="reviewType">{{ reviewType === 'force_pass' ? '人工确认' : reviewTypeText(reviewType) }}</span>
            <time class="num inline-flex items-center gap-1.5">
              <Clock3 class="size-3.5 shrink-0" aria-hidden="true" />{{ formatFullDate(event.event_at) }}
            </time>
            <span v-if="event.source_file_name" class="inline-flex min-w-0 items-start gap-1.5">
              <FileArchive class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span class="min-w-0 [overflow-wrap:anywhere]">{{ event.source_file_name }}</span>
            </span>
          </div>
        </div>
      </div>
      <Button v-if="event.review_run_id" class="event-report" variant="outline" size="sm" @click="$emit('open-run', event)">
        <FileText data-icon="inline-start" aria-hidden="true" />查看报告
      </Button>
    </CardHeader>

    <CardContent v-if="event.error?.message && event.summary_status !== 'failed'" class="px-4 pb-3">
      <p class="flex items-start gap-2 text-sm text-destructive [overflow-wrap:anywhere]">
        <CircleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{{ event.error.message }}
      </p>
    </CardContent>
    <CardContent v-if="event.summary_status || event.summary_text" class="border-t border-border px-4 py-3">
      <MilestoneSummary
        :event="event" :current="!!latestRun" :retrying="retrying" :retry-error="retryError"
        @retry="$emit('retry', $event)"
      />
    </CardContent>

    <CardFooter v-if="event.review_run_id && event.has_details !== false" class="block px-0">
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/50 px-4 py-2">
        <div class="flex flex-wrap items-center gap-2">
          <span class="checks-label inline-flex items-center gap-1.5 font-medium">
            <ListChecks class="size-4 text-muted-foreground" aria-hidden="true" />检查项明细
          </span>
          <Badge v-if="showFailed" variant="outline" class="num rounded-full">原始未通过 {{ failed }}</Badge>
          <span v-if="expanded && warnings" class="text-xs text-muted-foreground">预警项计入通过</span>
          <Badge v-else-if="warnings" variant="warn" class="num rounded-full">预警 {{ warnings }}</Badge>
        </div>
        <Button variant="outline" size="sm" :aria-expanded="expanded" :aria-controls="panelId" @click="toggle">
          {{ expanded ? '收起检查项' : '展开检查项' }}
          <ChevronUp v-if="expanded" data-icon="inline-end" aria-hidden="true" />
          <ChevronDown v-else data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
      <div v-show="expanded" :id="panelId" class="border-t border-border p-3 sm:p-4">
        <p v-if="loading" class="muted text-sm" role="status">正在加载检查项…</p>
        <Alert v-else-if="error" variant="destructive">
          <AlertDescription>{{ error }}</AlertDescription>
          <Button variant="outline" size="sm" class="mt-2 w-fit" @click="load">重试检查项</Button>
        </Alert>
        <template v-else-if="detail">
          <p v-if="!groups.some(group => group.items.length)" class="muted text-sm">暂无检查项明细。</p>
          <MilestoneChecks v-else :groups="groups" @select="openCheck" />
        </template>
      </div>
    </CardFooter>
  </Card>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, useId } from 'vue'
import { ChevronDown, ChevronUp, CircleAlert, ClipboardList, Clock3, FileArchive, FileText, ListChecks, ListTodo } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import IconChip from '../ui/IconChip.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import { fetchMilestoneEvent } from '../../api'
import { formatFullDate, processingMeta, readError, reviewDomainLabel, reviewTypeText } from '../../lib/format'
import { checkGroups, roundLabel } from './milestoneData'
import MilestoneChecks from './MilestoneChecks.vue'
import MilestoneSummary from './MilestoneSummary.vue'

const props = defineProps({
  event: { type: Object, required: true },
  systemId: { type: Number, required: true },
  historyRun: Object,
  latestRun: Object,
  retrying: Boolean,
  retryError: String,
})
const emit = defineEmits(['open-run', 'retry'])
const panelId = useId()
const title = computed(() => {
  const event = props.event
  const name = reviewDomainLabel(event.review_domain || event.domain)
  return name + ' · ' + (event.review_run_id ? roundLabel(event) : '处理任务')
})
const processing = computed(() => processingMeta(props.event.processing_status))
const expanded = ref(false)
const error = ref('')
const loading = ref(false)
const detail = ref(null)
const groups = computed(() => checkGroups(detail.value || {}))
const reviewType = computed(() => props.latestRun?.review_type || props.historyRun?.review_type || props.event.review_type)
const warnings = computed(() => groups.value.find(group => group.status === 'warning').items.length)
// 旧报告解析失败也可能返回空数组，只有轮次元数据可以明确给出零项。
const failedCount = computed(() => detail.value?.failed_items?.length || 0)
const failed = computed(() => props.latestRun?.failed ?? props.historyRun?.failed ?? (failedCount.value || null))
const showFailed = computed(() => failed.value != null
  && (!expanded.value || !failedCount.value || failedCount.value !== failed.value))

function openCheck(item) {
  emit('open-run', { ...props.event, focusItemId: item.review_item_id, focusItemName: item.item_name })
}

let controller

function toggle() {
  expanded.value = !expanded.value
  if (expanded.value && !detail.value && !loading.value) void load()
}

async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  controller = new AbortController()
  const signal = controller.signal
  const event = props.event
  try {
    const response = await fetchMilestoneEvent(event.event_id, { system_id: props.systemId }, signal)
    if (signal.aborted) return
    const item = response?.item || response?.event || response
    if (item?.event_id !== event.event_id || item.review_run_id !== event.review_run_id
      || (item.system?.id ?? item.system_id ?? props.systemId) !== props.systemId) {
      throw new Error('检查项与所选系统或轮次不一致，请刷新审核历史。')
    }
    detail.value = item
  } catch (reason) {
    if (!signal.aborted) error.value = readError(reason, '加载检查项失败。')
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.event { container-type: inline-size; }
.event:is(:hover, :focus-within) { border-color: var(--color-primary-border); }
.event-info { flex: 1 1 19rem; }
@container (max-width: 30rem) {
  .event-icon, .checks-label:has(+ *) { display: none; }
  .event-report { width: 100%; }
}
</style>
