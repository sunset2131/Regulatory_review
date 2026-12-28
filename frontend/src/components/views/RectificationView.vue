<template>
  <div class="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
    <AppCard body-class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <template #header>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="label text-foreground">整改清单</h2>
            <Badge v-if="runId" :variant="context.manual ? 'info' : run?.status === 'failed' ? 'bad' : 'neutral'">{{ context.status }}</Badge>
            <Badge v-if="runId && !isLatest" variant="neutral">历史只读</Badge>
          </div>
          <p v-if="runId" class="mt-1 text-xs text-muted-foreground">
            {{ context.name }} · {{ context.domain }} · {{ context.round }}
            <template v-if="isLatest"> · 本域最新</template>
          </p>
          <p v-if="context.manual" class="mt-1 text-xs text-muted-foreground">{{ context.manualNote }}，不计入待整改。</p>
        </div>
      </template>
      <template v-if="items.length || (runId && run && system)" #actions>
        <Button v-if="runId && run && system" variant="secondary" size="sm"
          :aria-expanded="historyOpen" :aria-controls="historyOpen ? historyId : undefined"
          @click="historyOpen = !historyOpen">
          <History data-icon="inline-start" aria-hidden="true" />
          跨轮追踪
          <component :is="historyOpen ? ChevronUp : ChevronDown" data-icon="inline-end" aria-hidden="true" />
        </Button>
        <Button v-if="items.length" variant="outline" size="sm" class="max-w-full whitespace-normal" :disabled="!filteredItems.length || feedback?.state === 'pending'"
          @click="copyList('filtered')"
        >
          <component :is="copied('filtered') ? Check : Copy" data-icon="inline-start" />
          {{ copied('filtered') ? '已复制' : '复制' }}当前筛选的 {{ filteredItems.length }} 项
        </Button>
        <Button v-if="items.length" variant="outline" size="sm" class="max-w-full whitespace-normal" :disabled="feedback?.state === 'pending'" @click="copyList('all')">
          <component :is="copied('all') ? Check : Copy" data-icon="inline-start" />
          {{ copied('all') ? '已复制' : '复制' }}本轮全部 {{ items.length }} 项
        </Button>
      </template>
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <SegmentedControl v-model="priorityFilter" label="整改优先级" :options="priorityOptions" />
        <span class="num text-xs text-muted-foreground" role="status">{{ filteredItems.length }} / {{ items.length }} 项</span>
      </div>
      <Button v-if="canRecheck && isLatest && !context.manual && items.length" class="max-w-full whitespace-normal" @click="$emit('recheck')">
        <RefreshCw data-icon="inline-start" />
        发起本轮复审（全部 {{ items.length }} 项）
      </Button>
      <Alert v-if="feedback?.state === 'failed'" variant="warning" class="min-w-0 gap-2">
        <span>复制失败，请选中下方清单手动复制。</span>
        <Textarea readonly :model-value="feedback.text" aria-label="手动复制整改清单" rows="5" @focus="$event.target.select()" />
      </Alert>
    </AppCard>

    <RectificationHistory v-if="historyOpen && run && system" :id="historyId" :key="runId"
      :run="run" :system-id="system.id"
      @open-item="$emit('open-item', $event)" @open-fields="$emit('open-fields', $event)" />

    <EmptyState v-if="!runId" title="选择审核历史后查看整改项。" />
    <EmptyState v-else-if="missingDetails"
      title="未取得本轮整改明细" hint="请重新加载报告后再查看。" />
    <EmptyState v-else-if="!items.length" :icon="Check" title="本轮暂无整改项" hint="可以在审核报告中查看检查项的详细结论。" />
    <EmptyState v-else-if="!filteredItems.length" title="当前优先级筛选下没有整改项。">
      <Button variant="outline" @click="priorityFilter = 'all'">查看全部优先级</Button>
    </EmptyState>
    <div v-else class="flex flex-col gap-4">
      <AppCard v-for="item in filteredItems" :key="item.key" :data-rectification-key="item.key" body-class="p-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-[1_1_16rem]">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-base font-semibold text-foreground">{{ item.item_name || '未命名检查项' }}</h3>
              <StatusBadge kind="priority" :value="item.priority" />
            </div>
            <p class="mt-1 text-xs leading-5" :class="item.check ? 'text-muted-foreground' : 'text-warning'">
              来源 · {{ sourceLabel(item.check) }}
            </p>
            <p class="mt-2 text-sm leading-6 text-secondary-foreground">{{ item.reason || '暂无审核说明。' }}</p>
          </div>

          <div class="flex max-w-full flex-wrap items-center gap-2.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <Button
                v-if="hasFields(item.check)"
                type="button"
                variant="secondary" size="sm"
                @click="$emit('open-fields', item.check)"
              >
                <ListTree data-icon="inline-start" />
                <span>证据</span>
              </Button>
              <Button
                v-if="item.check?.review_item_id"
                type="button"
                variant="secondary" size="sm"
                @click="$emit('open-item', item.check)"
              >
                <FileSearch data-icon="inline-start" />
                <span>源文件</span>
              </Button>
            </div>

            <div class="rounded-[var(--radius-ctl)] border border-border bg-muted px-4 py-2 text-center">
              <p class="text-xs text-muted-foreground">评分</p>
              <p class="num text-xl font-bold text-foreground">{{ formatScore(item.score) }}</p>
            </div>
          </div>
        </div>

        <CheckResultDetails :item="item" class="mt-4 rounded-xl border" />
      </AppCard>
    </div>
  </div>
</template>

<script setup>
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { Textarea } from '@/components/ui/textarea'
import { computed, ref, useId, watch } from 'vue'
import { Check, ChevronDown, ChevronUp, Copy, FileSearch, History, ListTree, RefreshCw } from 'lucide-vue-next'
import CheckResultDetails from '../report/CheckResultDetails.vue'
import RectificationHistory from './RectificationHistory.vue'
import AppCard from '../ui/AppCard.vue'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import { useCopyFeedback } from '../../composables/useCopyFeedback'
import { formatScore, priorityMeta } from '../../lib/format'
import { rectificationContext, rectificationItems, rectificationText, sourceLabel } from '../../lib/rectification'

const props = defineProps({
  report: { type: Object, default: null },
  system: { type: Object, default: null },
  run: { type: Object, default: null },
  runId: { type: [Number, String], default: null },
  isLatest: Boolean,
  canRecheck: Boolean,
})

defineEmits(['open-item', 'open-fields', 'recheck'])

const priorityFilter = ref('all')
const historyId = useId()
const historyOpen = ref(false)
const { feedback, copy, resetCopy } = useCopyFeedback()
const context = computed(() => rectificationContext(props.system, props.run, props.report, props.isLatest))
const items = computed(() => rectificationItems(props.report))
const missingDetails = computed(() => {
  const report = props.report
  if (!Array.isArray(report?.check_results) && !Array.isArray(report?.rectification_items)) return true
  return !items.value.length && (props.run?.failed > 0 || report.summary?.failed > 0)
})
const priorityOptions = [
  { label: '全部', value: 'all' },
  { label: '高优先级', value: 'high' },
  { label: '中优先级', value: 'medium' },
  { label: '低优先级', value: 'low' },
]
const filteredItems = computed(() => priorityFilter.value === 'all'
  ? items.value
  : items.value.filter(item => item.priority === priorityFilter.value))

watch([() => props.system?.id, () => props.runId], () => {
  priorityFilter.value = 'all'
  historyOpen.value = false
})
watch([context, items, priorityFilter], resetCopy)

function hasFields(check) {
  const fields = check?.fields
  return Boolean(fields && typeof fields === 'object' && !Array.isArray(fields) && Object.keys(fields).length)
}

function copied(key) {
  return feedback.value?.key === key && feedback.value.state === 'done'
}

function copyList(key) {
  const list = key === 'filtered' ? filteredItems.value : items.value
  if (!list.length) return
  const selection = key === 'all' ? '本轮全部'
    : '当前筛选 · ' + (priorityFilter.value === 'all' ? '全部优先级' : priorityMeta(priorityFilter.value).text)
  return copy(key, rectificationText(context.value, list, selection))
}
</script>
