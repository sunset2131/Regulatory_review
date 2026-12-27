<template>
  <Alert v-if="error" variant="destructive">
    <CircleAlert aria-hidden="true" />
    <AlertDescription class="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <span class="[overflow-wrap:anywhere]">{{ error }}</span>
      <Button variant="outline" size="sm" @click="$emit('refresh')">重新加载汇总</Button>
    </AlertDescription>
  </Alert>
  <div v-else class="flex min-w-0 flex-col gap-4">
    <!-- 整体成绩：由后端按各域最新一轮汇总，均分与覆盖率按各轮检查项数加权 -->
    <div v-if="loading && !summary" class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-label="正在加载审核汇总">
      <Skeleton v-for="n in 4" :key="n" class="h-28 rounded-xl" />
    </div>
    <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Card class="card-hover gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">整体状态</p>
        <div class="mt-1.5 flex flex-wrap items-center gap-2">
          <p class="text-lg font-bold text-slate-900">{{ overallText }}</p>
          <StatusBadge v-if="summary?.status" :status="summary.status" />
        </div>
        <p class="mt-0.5 text-xs text-slate-500">{{ scopeSummary }}</p>
      </Card>
      <Card class="card-hover gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">整体均分</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">
          {{ formatScore(summary?.average_score) }} <span class="text-sm font-normal text-slate-400">分</span>
        </p>
        <p class="mt-0.5 text-xs text-slate-500">按各域检查项数加权</p>
      </Card>
      <Card class="card-hover gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">检查项结论</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">
          {{ summary?.passed ?? '—' }} <span class="text-base font-normal text-slate-400">/ {{ summary?.total ?? 0 }} 通过</span>
        </p>
        <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-medium">
          <span v-if="summary?.failed" class="font-semibold text-destructive">未通过 {{ summary.failed }} 项</span>
          <span v-else-if="summary?.failed === 0 && summary.total > 0 && summary.passed === summary.total" class="font-semibold text-success">全部检查项均已通过</span>
          <span v-else class="text-slate-400">暂无数据</span>
          <Badge v-if="summary?.warning_count" variant="warning">
            含 {{ summary.warning_count }} 项预警
          </Badge>
        </div>
      </Card>
      <Card class="card-hover gap-0 p-4.5">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-400">材料覆盖率</p>
        <p class="num mt-1.5 text-2xl font-bold text-slate-900">{{ formatPercent(summary?.coverage_rate) }}</p>
        <p class="mt-0.5 text-xs text-slate-500">各域最新一轮加权平均</p>
      </Card>
    </div>

    <!-- 列表自带内边距，卡片体不要再留一圈空白，否则首尾两行上方会多出一段空隙 -->
    <AppCard title="各域最新轮次" body-class="p-0">
      <template #actions>
        <Button type="button" variant="outline" size="sm" :disabled="loading" @click="$emit('refresh')">
          <RefreshCw data-icon="inline-start" aria-hidden="true" />
          刷新
        </Button>
      </template>

      <div v-if="loading && !domains.length" class="flex flex-col gap-2 px-5 py-4" role="status" aria-label="正在加载各域轮次">
        <Skeleton v-for="n in 2" :key="n" class="h-14" />
      </div>
      <Empty v-else-if="!domains.length" class="px-5 py-6">
        <EmptyDescription>该系统还没有审核轮次。</EmptyDescription>
      </Empty>

      <ul v-else class="divide-hair">
        <li v-for="run in domains" :key="run.id">
          <Button
            variant="ghost"
            class="w-full flex-wrap items-center justify-start gap-x-3 gap-y-2 px-5 py-2.5 text-left font-normal whitespace-normal"
            @click="$emit('open-run', run.id)"
          >
            <Badge variant="secondary">{{ materialDomainLabel(run) }}</Badge>
            <span class="num text-sm font-semibold text-slate-900">第 {{ run.run_no }} 轮</span>
            <Badge v-if="run.review_type === 'force_pass'" variant="info">人工确认</Badge>
            <span class="text-xs text-slate-400">域内第 {{ run.domain_run_no ?? run.run_no }} 轮</span>
            <StatusBadge :status="run.status" />
            <Badge v-if="run.warning_count" variant="warning">
              含 {{ run.warning_count }} 项预警
            </Badge>

            <span class="ml-auto flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500">
              <span>均分 <span class="num font-semibold text-slate-800">{{ formatScore(run.average_score) }}</span></span>
              <span>覆盖 <span class="num font-semibold text-slate-800">{{ formatPercent(run.coverage_rate) }}</span></span>
              <span>通过 <span class="num font-semibold text-slate-800">{{ run.passed ?? 0 }}/{{ run.total ?? 0 }}</span></span>
              <span class="text-slate-400">{{ reviewTypeText(run.review_type) }} · {{ formatDate(run.created_at) }}</span>
              <ChevronRight data-icon="inline-end" class="text-muted-foreground" aria-hidden="true" />
            </span>
          </Button>
        </li>
      </ul>
    </AppCard>

    <!-- 检查项明细占主栏、轮次均分在右栏；没有趋势数据时右栏不占位，窄屏下自动上下堆叠 -->
    <div class="grid min-w-0 grid-cols-1 gap-4" :class="layoutClass">
      <AppCard body-class="p-0">
      <template #header>
        <div class="min-w-0">
          <h2 data-aggregate-heading tabindex="-1" class="label">检查项评分</h2>
          <p class="mt-0.5 text-xs text-[color:var(--color-muted)]">
            各域最新轮次 · 共 {{ itemsTotal }} 项{{ itemsStatus ? `（已按${statusFilterLabel}筛选）` : '' }}
          </p>
        </div>
      </template>
        <template #actions>
          <SegmentedControl
            :model-value="itemsStatus"
            label="检查项状态"
            :options="filters"
            @update:model-value="$emit('change-status', $event)"
          />
        </template>

        <div v-if="itemsError" class="p-4">
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription class="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <span class="[overflow-wrap:anywhere]">{{ itemsError }}</span>
              <Button variant="outline" size="sm" @click="$emit('change-page', pageIndex)">重试本页</Button>
            </AlertDescription>
          </Alert>
        </div>
        <div v-else-if="itemsLoading" role="status" aria-label="正在加载检查项" class="flex flex-col gap-2 p-5">
          <Skeleton v-for="n in 3" :key="n" class="h-14" />
        </div>
        <Empty v-else-if="!items.length" class="px-5 py-12">
          <EmptyDescription>{{ itemsStatus ? '当前筛选下没有检查项。' : '该系统还没有检查项记录。' }}</EmptyDescription>
        </Empty>

        <ul v-else class="divide-hair">
          <li v-for="(item, index) in items" :key="item.id ?? `${item.run_id}-${index}`">
            <CheckItem
              :item="item"
              :index="index"
              @open="$emit('open-item', item)"
              @open-fields="$emit('open-fields', item)"
            >
              <template #round>
                <!-- 合并范围下每一项都可能来自不同域，逐项标注来源轮次 -->
                <div class="flex flex-wrap items-center gap-2 px-3.5 pt-3 text-xs text-[color:var(--color-muted)] sm:px-5">
                  <Badge variant="secondary">{{ materialDomainLabel(item) }}</Badge>
                  <span class="num">第 {{ item.run_no }} 轮 · 域内第 {{ item.domain_run_no ?? item.run_no }} 轮</span>
                </div>
              </template>
            </CheckItem>
          </li>
        </ul>

        <AppPagination
          v-if="itemsTotal > 10 && !itemsError" class="border-t border-[color:var(--color-hair)] px-4 py-3"
          label="检查项分页" unit="项" :page="pageIndex" :page-size="itemsLimit" :total="itemsTotal" :loading="itemsLoading"
          @update:page="$emit('change-page', $event)" @update:page-size="$emit('change-page', 1, $event)"
        />
      </AppCard>

      <!-- 每个材料域一条均分曲线：run_no 是全局编号，按域分开画才不会得出假的趋势 -->
      <div v-if="trendSeries.length" class="flex min-w-0 flex-col gap-4">
        <ScoreTrendCard v-for="series in trendSeries" :key="series.domain" :series="series" />
      </div>
    </div>
  </div>
</template>

<script setup>
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { computed } from 'vue'
import { ChevronRight, CircleAlert, RefreshCw } from 'lucide-vue-next'
import AppPagination from '../ui/AppPagination.vue'
import AppCard from '../ui/AppCard.vue'
import ScoreTrendCard from './ScoreTrendCard.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import CheckItem from './CheckItem.vue'
import { formatDate, formatPercent, formatScore, materialDomainLabel, reviewDomainLabel, reviewTypeText, scoreTrendSeries } from '../../lib/format'

const props = defineProps({
  scope: { type: String, default: 'all' },
  summary: { type: Object, default: null },
  items: { type: Array, default: () => [] },
  itemsTotal: { type: Number, default: 0 },
  itemsLimit: { type: Number, default: 100 },
  itemsStatus: { type: String, default: '' },
  itemsLoading: { type: Boolean, default: false },
  itemsError: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  pageIndex: { type: Number, default: 1 },
  rounds: { type: Array, default: () => [] },
})

defineEmits(['open-item', 'open-fields', 'open-run', 'change-status', 'change-page', 'refresh'])

const filters = [
  { label: '全部', value: '' },
  { label: '通过', value: 'passed' },
  { label: '预警', value: 'warning' },
  { label: '未通过', value: 'failed' },
]

const aggregate = computed(() => props.scope === 'all')
const scopeLabel = computed(() => reviewDomainLabel(props.scope))
const domains = computed(() => props.summary?.domains || [])
const statusFilterLabel = computed(() => filters.find((option) => option.value === props.itemsStatus)?.label || '')

const overallText = computed(() => {
  if (!props.summary?.status) return '暂无结论'
  return props.summary.status === 'passed' ? '全部域通过' : '存在未通过'
})

const scopeSummary = computed(() => {
  const count = domains.value.length
  if (!count) return `${scopeLabel.value} · 暂无轮次`
  return aggregate.value
    ? `${scopeLabel.value} · 覆盖 ${count} 个材料域`
    : `${scopeLabel.value} · 该域最新一轮`
})

// 均分曲线作为右栏（18rem 够放一张 sparkline），没有可画的曲线时检查项明细直接铺满整行。
const layoutClass = computed(() => (trendSeries.value.length ? 'xl:grid-cols-[minmax(0,1fr)_18rem]' : ''))

const trendSeries = computed(() => scoreTrendSeries(props.rounds, props.scope))
</script>
