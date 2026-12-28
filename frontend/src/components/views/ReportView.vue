<template>
  <div class="flex min-w-0 flex-col gap-4">
    <Card as="section" v-if="run?.review_type === 'force_pass'" class="gap-2 border-[color:var(--color-primary-border)] bg-accent p-4 [overflow-wrap:anywhere]" aria-label="人工确认记录">
      <h2 class="font-semibold">本轮人工确认通过</h2>
      <p>下方保留原始检查项和分数。人工确认仅针对该材料域，现场验收另行记录。</p>
      <dl class="flex flex-wrap gap-x-6 gap-y-1 text-[color:var(--color-muted)]">
        <div class="flex gap-2"><dt>确认人</dt><dd>{{ report?.manual_confirmation?.username || '未记录' }}</dd></div>
        <div class="flex gap-2"><dt>确认时间</dt><dd>{{ run.created_at ? formatFullDate(run.created_at) : '未记录' }}</dd></div>
        <div class="flex w-full gap-2"><dt class="shrink-0">确认说明</dt><dd class="min-w-0 whitespace-pre-wrap">{{ report?.manual_confirmation?.reason || '未记录' }}</dd></div>
      </dl>
    </Card>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Card class="gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">系统 / 域</p>
        <p class="mt-1.5 truncate text-base font-bold text-slate-900">{{ systemTitle }}</p>
        <!-- 按该轮材料展示所属域与类型，避免套用系统当前最新域。 -->
        <p class="mt-0.5 text-xs text-slate-500">{{ materialDomainLabel(run || report || system) }}</p>
      </Card>
      <Card class="gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">检查项结论</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">{{ summary.passed ?? 0 }} <span class="text-base font-normal text-slate-400">/ {{ summary.total ?? checks.length }} 通过</span></p>
        <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-medium">
          <span v-if="summary.failed" class="font-semibold text-rose-500">未通过 {{ summary.failed }} 项</span>
          <span v-else-if="summary.failed === 0 && (summary.total || checks.length)" class="font-semibold text-emerald-600">全部检查项均已通过</span>
          <Badge v-if="warningCount" variant="warn">含 {{ warningCount }} 项预警</Badge>
        </div>
      </Card>
      <Card class="gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">本轮平均分</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">{{ formatScore(summary.average_score) }} <span class="text-sm font-normal text-slate-400">分</span></p>
        <p class="mt-0.5 text-xs text-slate-500">单项通过线 {{ summary.threshold ?? 80 }} 分 · 均分仅供参考</p>
      </Card>
      <Card class="gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">材料覆盖率</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">{{ formatPercent(summary.coverage_rate) }}</p>
        <p class="mt-0.5 text-xs text-slate-500">{{ coverage.total ? `已具备 ${coverage.found} / ${coverage.total} 项材料` : '暂无覆盖统计' }}</p>
      </Card>
    </div>

    <MaterialTrace v-if="report?.material_trace" :key="'trace-' + (run?.id || runId)" :run-id="run?.id || runId"
      :summary="report.material_trace" @inspect="inspectMaterial" />
    <p v-else-if="run?.id" class="text-xs text-muted-foreground">材料解析情况 · {{ run.review_type === 'force_pass' ? '人工确认沿用原审核材料' : '当时未记录' }}</p>
    <IncrementalReview v-if="report?.incremental_review" :key="'incremental-' + run?.id" :review="report.incremental_review" />
    <MaterialNotice :key="run?.id" report :context="report?.system_name" :issues="report?.material_preflight?.issues" @locate="locateCheckItem" />

    <div class="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_320px]">
      <AppCard body-class="p-0">
        <template #header>
          <div class="min-w-0">
            <h2 ref="checkHeading" tabindex="-1" class="label">检查项评分</h2>
            <p class="mt-0.5 text-xs text-[color:var(--color-muted)]">{{ visible.length }}/{{ checks.length }} 项</p>
          </div>
        </template>
        <template #actions>
          <div class="min-w-0 w-44 sm:w-52">
            <SearchField
              v-model="checkQuery"
              label="筛选检查项"
              clear-label="清除检查项关键词"
              placeholder="筛选检查项…"
            />
          </div>
          <SegmentedControl v-model="filter" label="检查项状态" :options="filters" />
          <NativeSelect v-model="sort" aria-label="检查项排序">
            <NativeSelectOption value="default">默认顺序</NativeSelectOption>
            <NativeSelectOption value="asc">评分从低到高</NativeSelectOption>
            <NativeSelectOption value="desc">评分从高到低</NativeSelectOption>
          </NativeSelect>

          <Button
            v-if="visible.length"
            type="button"
            variant="outline"
            @click="toggleExpandAll"
          >
            <component data-icon="inline-start" :is="allExpanded ? ChevronsDownUp : ChevronsUpDown" class="text-slate-500" />
            <span>{{ allExpanded ? '全部收起' : '全部展开' }}</span>
          </Button>
        </template>

        <Alert v-if="locationNotice" variant="warning" role="status" class="rounded-none border-x-0 border-t-0">
          {{ locationNotice }}
        </Alert>
        <div v-if="!visible.length" class="px-5 py-12 text-center text-sm text-[color:var(--color-muted)]">
          当前筛选下没有检查项。
        </div>
        <ul v-else ref="checkListRef" class="divide-hair">
          <li v-for="(item, index) in currentChecks" :key="checkKey(item)" :data-report-key="checkKey(item)">
            <CheckItem
              :item="item"
              :index="index"
              :expand-command="expandCommandFor(checkKey(item))"
              :highlighted="highlightedItemName === checkKey(item)"
              @open="$emit('open-item', $event)"
              @open-fields="$emit('open-fields', $event)"
            />
          </li>
        </ul>
        <AppPagination
          v-if="visible.length > 10" label="检查项分页" unit="项" class="border-t border-[color:var(--color-hair)] px-4 py-3"
          :page="page" :page-size="pageSize" :total="visible.length"
          @update:page="setPage" @update:page-size="setPage(1, $event)"
        />
      </AppCard>

      <div class="flex min-w-0 flex-col gap-4">
        <ScoreTrendCard v-if="trend" :series="trend" />

        <AppCard title="材料覆盖" :subtitle="coverageSubtitle">
          <Progress v-if="coverage.total" aria-label="材料覆盖" :model-value="coverage.found" :max="coverage.total" />
          <ul class="mt-3 max-h-[380px] space-y-1 overflow-auto pr-1">
            <li
              v-for="entry in coverage.entries"
              :key="entry.name"
              class="border-b border-[color:var(--color-hair)] py-1 last:border-0"
            >
              <Button variant="ghost" size="sm"
                v-if="entry.targetCheckItem"
                type="button"
                class="group w-full justify-between gap-2 px-2 text-left text-sm enabled:hover:bg-accent"
                :title="`点击定位到检查项「${entry.targetCheckItem}」`"
                @click="locateCheckItem(entry.targetCheckItem)"
              >
                <span class="min-w-0 truncate text-[color:var(--color-ink-soft)] group-hover:text-blue-700">
                  {{ entry.name }}
                </span>
                <span class="flex shrink-0 items-center gap-1.5">
                  <span class="text-xs font-semibold" :class="entry.found ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-bad)]'">
                    {{ entry.found ? '已覆盖' : '缺失' }}
                  </span>
                  <ArrowUpRight class="h-3.5 w-3.5 text-slate-300 group-hover:text-blue-600" />
                </span>
              </Button>
              <div v-else class="flex items-center justify-between gap-2 px-2 py-1 text-sm">
                <span class="min-w-0 truncate text-[color:var(--color-ink-soft)]">{{ entry.name }}</span>
                <span class="shrink-0 text-xs font-semibold" :class="entry.found ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-bad)]'">
                  {{ entry.found ? '已覆盖' : '缺失' }}
                </span>
              </div>
            </li>
          </ul>
          <p v-if="!coverage.entries.length" class="mt-3 text-sm text-[color:var(--color-muted)]">暂无覆盖率数据。</p>
        </AppCard>
      </div>
    </div>
  </div>
</template>

<script setup>
import MaterialTrace from '../tasks/MaterialTrace.vue'
import MaterialNotice from '../tasks/MaterialNotice.vue'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import SearchField from '@/components/ui/SearchField.vue'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ArrowUpRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-vue-next'
import AppCard from '../ui/AppCard.vue'
import AppPagination from '../ui/AppPagination.vue'
import ScoreTrendCard from '../report/ScoreTrendCard.vue'
import IncrementalReview from '../report/IncrementalReview.vue'
import CheckItem from '../report/CheckItem.vue'
import { compareScores, formatFullDate, formatPercent, formatScore, materialDomainLabel, scoreTrendSeries } from '../../lib/format'
import { resolveCoverageRuleFamily, resolveMappedCheckItem } from '../../lib/coverageMap'

const props = defineProps({
  report: { type: Object, default: null },
  run: { type: Object, default: null },
  runId: { type: [Number, String], default: null },
  rounds: { type: Array, default: () => [] },
  system: { type: Object, default: null },
  focusItem: { type: Object, default: null },
})

const emit = defineEmits(['open-item', 'open-fields'])

function inspectMaterial(name, source) {
  const matches = checks.value.filter(check => check.item_name === name)
  if (matches.length !== 1) return locateCheckItem(name)
  emit(source ? 'open-item' : 'open-fields', matches[0])
}

// 系统名称优先用当前名称（可能是用户改过的别名），报告里的 system_name 只是该轮当时的历史值。
const systemTitle = computed(() => props.system?.display_name
  || props.system?.system_name
  || props.report?.system_name
  || '—')

const filters = [
  { label: '全部', value: 'all' },
  { label: '通过', value: 'pass' },
  { label: '未通过', value: 'fail' },
  { label: '预警项', value: 'warning' },
]
const filter = ref('all')
const sort = ref('default')
const checkQuery = ref('')
const allExpanded = ref(false)
const bulkExpandCommand = ref(null)
const itemExpandCommands = reactive({})
const highlightedItemName = ref('')
const checkListRef = ref(null)
const locationNotice = ref('')
let highlightTimer = null
let commandSeq = 0

const checks = computed(() => props.report?.check_results || [])
const summary = computed(() => props.report?.summary || {})
const warningCount = computed(() => summary.value.warning_count ?? checks.value.filter((item) => item.review_status === 'warning' || item.score_level === 'warning').length)

const visible = computed(() => {
  const q = checkQuery.value.trim().toLowerCase()
  const list = checks.value.filter((item) => {
    const status = item.review_status || ((item.pass ?? item.passed) ? 'passed' : 'failed')
    if (filter.value === 'pass' && status !== 'passed') return false
    if (filter.value === 'fail' && status !== 'failed') return false
    if (filter.value === 'warning' && status !== 'warning') return false
    if (!q) return true
    const haystack = [
      item.item_name,
      item.reason,
      ...(item.missing_fields || []),
      ...(item.critical_missing_fields || []),
    ].filter(Boolean).join(' ').toLowerCase()
    return haystack.includes(q)
  })
  if (sort.value === 'asc' || sort.value === 'desc') {
    list.sort((a, b) => compareScores(a.score, b.score, sort.value))
  }
  return list
})

const page = ref(1)
const pageSize = ref(20)
const checkHeading = ref(null)
const currentChecks = computed(() => visible.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const checkKeys = computed(() => new Map(checks.value.map((item, index) => [
  item, String(item.review_item_id ?? item.id ?? ('row-' + index)),
])))
const checkKey = item => checkKeys.value.get(item)
watch([filter, checkQuery, sort, pageSize], () => {
  page.value = 1
  locationNotice.value = ''
}, { flush: 'sync' })
watch(() => visible.value.length, count => {
  page.value = Math.max(1, Math.min(page.value, Math.ceil(count / pageSize.value)))
})
async function setPage(index, size = pageSize.value) {
  pageSize.value = size
  page.value = index
  await nextTick()
  checkHeading.value?.focus({ preventScroll: true })
  checkHeading.value?.scrollIntoView({ block: 'start' })
}

const reportDomainFamily = computed(() => resolveCoverageRuleFamily(
  props.run?.review_domain
  || props.run?.domain
  || props.report?.review_domain
  || props.report?.domain
  || props.system?.domain,
))

const availableCheckNames = computed(() => checks.value.map((item) => item.item_name).filter(Boolean))

const coverage = computed(() => {
  const map = props.report?.coverage || {}
  const entries = Object.entries(map).map(([name, found]) => ({
    name,
    found: Boolean(found),
    targetCheckItem: resolveMappedCheckItem(reportDomainFamily.value, name, availableCheckNames.value),
  }))
  const s = summary.value
  const total = s.coverage_total ?? entries.length
  const found = s.coverage_found ?? entries.filter((entry) => entry.found).length
  const linkedCount = entries.filter((entry) => entry.targetCheckItem).length
  return { entries, total, found, linkedCount }
})

const coverageSubtitle = computed(() => {
  if (!coverage.value.total) return '暂无覆盖统计'
  const base = `${coverage.value.found}/${coverage.value.total} 项具备`
  return coverage.value.linkedCount ? `${base} · 点击可定位检查项` : base
})

// 均分趋势只看同一材料域的轮次：多域并存后 run_no 是全局编号，混在一起会画成一条假的趋势线。
const trend = computed(() => {
  const domain = props.run?.review_domain || props.run?.domain || 'all'
  const series = scoreTrendSeries(props.rounds, domain)
  return series.length === 1 ? series[0] : null
})

function expandCommandFor(itemName) {
  const specific = itemExpandCommands[itemName]
  const bulk = bulkExpandCommand.value
  if (specific && bulk) return specific.token >= bulk.token ? specific : bulk
  return specific || bulk || null
}

function toggleExpandAll() {
  allExpanded.value = !allExpanded.value
  bulkExpandCommand.value = { state: allExpanded.value, token: ++commandSeq }
}

async function locateCheckItem(targetName, targetId) {
  const name = String(targetName || '').trim()
  if (!name && targetId == null) return
  // 有 ID 时绝不退回到名称。旧轮无 ID 时仅允许唯一名称直接定位。
  const matches = checks.value.filter(item => targetId != null
    ? item.review_item_id === targetId
    : String(item.item_name || '').trim() === name)
  locationNotice.value = ''
  filter.value = 'all'
  const ambiguous = targetId == null && matches.length > 1
  checkQuery.value = ambiguous ? name : ''
  if (matches.length !== 1) {
    page.value = 1
    highlightedItemName.value = ''
    locationNotice.value = ambiguous
      ? `本轮有 ${matches.length} 个同名检查项，已按名称筛选，请核对后展开。`
      : '无法在本轮报告中准确定位该检查项，请核对报告。'
    await nextTick()
    checkHeading.value?.focus({ preventScroll: true })
    checkHeading.value?.scrollIntoView({ block: 'center' })
    return
  }
  const index = visible.value.indexOf(matches[0])
  page.value = Math.floor(index / pageSize.value) + 1
  const key = checkKey(matches[0])
  itemExpandCommands[key] = { state: true, token: ++commandSeq }
  highlightedItemName.value = key
  clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => {
    if (highlightedItemName.value === key) highlightedItemName.value = ''
  }, 1800)

  await nextTick()
  const row = checkListRef.value?.children[index % pageSize.value]
  if (row?.dataset.reportKey !== key) return
  row.querySelector('button[aria-expanded]')?.focus({ preventScroll: true })
  row.scrollIntoView({ behavior: 'instant', block: 'center' })
}

watch(
  [() => props.focusItem, () => props.report],
  ([focus, report]) => {
    if (!report || !focus || focus.runId !== props.runId) return
    locateCheckItem(focus.name, focus.id)
  },
  { immediate: true },
)

onBeforeUnmount(() => clearTimeout(highlightTimer))
</script>
