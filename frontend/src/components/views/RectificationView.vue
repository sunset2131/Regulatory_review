<template>
  <div class="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
    <AppCard body-class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <template #header>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="label text-slate-800">整改清单</h2>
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
      <template v-if="items.length" #actions>
        <Button variant="outline" size="sm" class="max-w-full whitespace-normal" :disabled="!filteredItems.length || feedback?.state === 'pending'"
          @click="copyList('filtered')"
        >
          <component :is="copied('filtered') ? Check : Copy" data-icon="inline-start" />
          {{ copied('filtered') ? '已复制' : '复制' }}当前筛选的 {{ filteredItems.length }} 项
        </Button>
        <Button variant="outline" size="sm" class="max-w-full whitespace-normal" :disabled="feedback?.state === 'pending'" @click="copyList('all')">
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
              <h3 class="text-base font-semibold text-slate-900">{{ item.item_name || '未命名检查项' }}</h3>
              <StatusBadge kind="priority" :value="item.priority" />
            </div>
            <p class="mt-1 text-xs leading-5" :class="item.check ? 'text-muted-foreground' : 'text-amber-800'">
              来源 · {{ sourceLabel(item.check) }}
            </p>
            <p class="mt-2 text-sm leading-6 text-slate-600">{{ item.reason || '暂无审核说明。' }}</p>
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

            <div class="rounded-[var(--radius-ctl)] border border-slate-200/60 bg-slate-50/70 px-4 py-2 text-center">
              <p class="text-xs text-muted-foreground">评分</p>
              <p class="num text-xl font-bold text-slate-900">{{ formatScore(item.score) }}</p>
            </div>
          </div>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <!-- 缺失字段与语义审查 -->
          <div class="space-y-3 rounded-xl border border-slate-100 bg-slate-50/50 p-3.5">
            <div>
              <h4 class="text-xs font-semibold text-slate-500">缺失字段</h4>
              <div v-if="item.critical_missing_fields?.length || item.optional_missing_fields?.length || item.missing_fields?.length" class="mt-2 space-y-1.5">
                <div v-if="item.critical_missing_fields?.length" class="flex flex-wrap items-center gap-1">
                  <span class="rounded bg-rose-100 px-1.5 py-0.2 text-xs font-semibold text-rose-700">关键缺失</span>
                  <Badge v-for="field in item.critical_missing_fields" :key="'crit-'+field" variant="bad" class="max-w-full whitespace-normal break-all">{{ field }}</Badge>
                </div>
                <div v-if="item.optional_missing_fields?.length" class="flex flex-wrap items-center gap-1">
                  <span class="rounded bg-amber-100 px-1.5 py-0.2 text-xs font-semibold text-amber-700">普通缺失</span>
                  <Badge v-for="field in item.optional_missing_fields" :key="'opt-'+field" variant="warn" class="max-w-full whitespace-normal break-all">{{ field }}</Badge>
                </div>
                <div v-if="!item.critical_missing_fields?.length && !item.optional_missing_fields?.length && item.missing_fields?.length" class="flex flex-wrap gap-1.5">
                  <Badge v-for="field in item.missing_fields" :key="field" variant="bad" class="max-w-full whitespace-normal break-all">{{ field }}</Badge>
                </div>
              </div>
              <p v-else class="mt-2 text-xs text-muted-foreground">无缺失字段。</p>
            </div>

            <!-- 语义审查问题 -->
            <div v-if="item.semantic_findings?.length || item.critical_semantic_findings?.length" class="border-t border-slate-200/60 pt-2.5">
              <h4 class="text-xs font-semibold text-slate-500">语义问题</h4>
              <ul class="mt-1.5 space-y-1.5">
                <li
                  v-for="(f, fi) in getSemanticFindings(item)"
                  :key="fi"
                  class="rounded border bg-white p-2 text-xs leading-normal"
                  :class="f.is_critical ? 'border-rose-200 text-rose-800' : 'border-slate-200 text-slate-700'"
                >
                  <div class="flex items-center gap-1 font-semibold">
                    <span v-if="f.is_critical" class="rounded bg-rose-100 px-1 text-xs text-rose-700">阻断</span>
                    <span>{{ f.field }}</span>
                  </div>
                  <p class="mt-0.5 text-slate-600">{{ f.issue }}</p>
                </li>
              </ul>
            </div>
          </div>

          <!-- 整改建议 -->
          <div class="rounded-xl border border-blue-100/60 bg-blue-50/30 p-3.5">
            <h4 class="text-xs font-semibold text-blue-900">整改建议</h4>
            <ol v-if="item.suggestions?.length" class="mt-2 space-y-1.5">
              <li v-for="(s, i) in item.suggestions" :key="i" class="flex gap-2 rounded-lg bg-blue-50/80 px-2.5 py-1.5 text-xs leading-5 text-blue-900">
                <span class="shrink-0 font-semibold">{{ i + 1 }}.</span>
                <span class="min-w-0 break-words">{{ s }}</span>
              </li>
            </ol>
            <p v-else class="mt-2 text-xs text-muted-foreground">无整改建议。</p>
          </div>

          <!-- 扣分原因 -->
          <div class="rounded-xl border border-amber-100/60 bg-amber-50/30 p-3.5">
            <h4 class="text-xs font-semibold text-amber-900">扣分原因</h4>
            <ol v-if="item.deductions?.length" class="mt-2 space-y-1.5">
              <li v-for="(d, i) in item.deductions" :key="i" class="flex gap-2 rounded-lg bg-amber-50/80 px-2.5 py-1.5 text-xs leading-5 text-amber-900">
                <span class="shrink-0 font-semibold">•</span>
                <span class="min-w-0 break-words">{{ d.reason || '未给出原因' }}</span>
              </li>
            </ol>
            <p v-else class="mt-2 text-xs text-muted-foreground">无扣分项。</p>
          </div>
        </div>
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
import { computed, ref, watch } from 'vue'
import { Check, Copy, FileSearch, ListTree, RefreshCw } from 'lucide-vue-next'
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

watch([() => props.system?.id, () => props.runId], () => { priorityFilter.value = 'all' })
watch([context, items, priorityFilter], resetCopy)

function hasFields(check) {
  const fields = check?.fields
  return Boolean(fields && typeof fields === 'object' && !Array.isArray(fields) && Object.keys(fields).length)
}

function getSemanticFindings(item) {
  const critical = (item.critical_semantic_findings || []).map((f) => ({ ...f, is_critical: true }))
  const normal = (item.semantic_findings || [])
    .filter((f) => !critical.some((c) => c.field === f.field && c.issue === f.issue))
    .map((f) => ({ ...f, is_critical: false }))
  return [...critical, ...normal]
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
