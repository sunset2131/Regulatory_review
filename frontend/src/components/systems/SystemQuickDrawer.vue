<template>
  <Teleport to="body">
      <div
        v-if="open && system"
        ref="panel"
        tabindex="-1"
        class="overlay-enter fixed inset-0 z-[65] flex justify-end"
        role="dialog"
        aria-modal="true"
        :aria-label="`${systemTitle} 快速预览`"
      >
        <!-- 半透明遮罩 -->
        <div class="absolute inset-0 bg-[color:var(--color-overlay)]" @click="$emit('close')" />

        <!-- 右侧滑出面板 -->
        <aside class="quick-drawer-panel relative z-10 flex h-full w-full max-w-[560px] flex-col border-l border-slate-200/80 bg-white shadow-2xl">
          <!-- 头部 -->
          <header class="quick-heading grid shrink-0 items-center gap-x-2 gap-y-1 border-b border-border bg-slate-50/70 px-3 py-2 sm:px-5 sm:py-4">
            <div class="quick-name flex min-w-0 flex-wrap items-center gap-2">
              <h2 class="truncate text-base font-bold" :title="systemTitle">{{ systemTitle }}</h2>
              <StatusBadge v-if="summary" :status="summary.status || overallStatus(system)" />
            </div>
            <p class="quick-meta min-w-0 text-xs text-muted-foreground">
              <template v-if="metadataChanged">审核记录已更新<template v-if="latestRound"> · 最新第 {{ latestRound }} 轮</template></template>
              <template v-else>{{ domainLabel(system) }} · {{ systemTypeLabel(system) }} · 已审核 {{ system.run_count || 0 }} 轮 · 最近 {{ formatDate(system.latest_review_at) }}</template>
            </p>
            <div
              v-if="systems.length > 1 && currentIndex >= 0"
              class="quick-pager inline-flex items-center justify-self-end rounded-lg border border-border bg-card p-0.5 text-xs text-muted-foreground"
            >
              <Button
                variant="ghost"
                size="icon-sm"
                :disabled="currentIndex <= 0"
                title="上一个系统 (←)"
                aria-label="上一个系统"
                @click="goRelative(-1)"
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <span class="num px-1.5 font-medium">{{ currentIndex + 1 }}/{{ systems.length }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                :disabled="currentIndex >= systems.length - 1"
                title="下一个系统 (→)"
                aria-label="下一个系统"
                @click="goRelative(1)"
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              class="quick-close"
              aria-label="关闭快览"
              @click="$emit('close')"
            >
              <X aria-hidden="true" />
            </Button>
          </header>

          <!-- 主体 -->
          <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
            <div v-if="loading && !summary" class="flex flex-col gap-3" role="status" aria-label="正在加载系统快览">
              <div class="grid grid-cols-3 gap-2.5">
                <Skeleton v-for="idx in 3" :key="idx" class="h-16 rounded-xl" />
              </div>
              <Skeleton class="h-20 rounded-xl" />
              <Skeleton v-for="idx in 4" :key="`item-${idx}`" class="h-20 rounded-xl" />
            </div>

            <Alert v-else-if="error" variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription class="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <span class="[overflow-wrap:anywhere]">{{ error }}</span>
                <Button variant="outline" size="sm" @click="loadData">重新加载</Button>
              </AlertDescription>
            </Alert>

            <div v-else class="flex flex-col gap-4">
              <!-- 核心指标摘要 -->
              <div class="grid grid-cols-3 gap-2.5">
                <Card class="gap-0 bg-muted px-3 py-2.5 shadow-none max-[420px]:px-2">
                  <p class="text-xs font-medium text-slate-400">整体均分</p>
                  <p class="num mt-1 text-lg font-bold sm:text-xl">
                    {{ formatScore(summary?.average_score) }}
                    <span class="text-xs font-normal text-slate-400">分</span>
                  </p>
                </Card>
                <Card class="gap-0 bg-muted px-3 py-2.5 shadow-none max-[420px]:px-2">
                  <p class="text-xs font-medium text-slate-400">通过项</p>
                  <p class="num mt-1 text-lg font-bold sm:text-xl">
                    {{ summary?.passed ?? '—' }}
                    <span class="text-xs font-normal text-slate-400">/ {{ summary?.total ?? '—' }}</span>
                  </p>
                </Card>
                <Card class="gap-0 bg-muted px-3 py-2.5 shadow-none max-[420px]:px-2">
                  <p class="text-xs font-medium text-slate-400">材料覆盖率</p>
                  <p class="num mt-1 text-lg font-bold sm:text-xl">
                    {{ formatPercent(summary?.coverage_rate) }}
                  </p>
                </Card>
              </div>

              <!-- 各材料域最新状态 -->
              <section v-if="domainRuns.length" class="flex flex-col gap-2">
                <div class="flex items-center justify-between">
                  <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-500">各材料域最新结论</h3>
                  <span class="text-xs text-slate-400">点击直达对应轮次报告</span>
                </div>
                <div class="flex flex-col gap-1.5">
                  <Button
                    v-for="run in domainRuns"
                    :key="run.id"
                    variant="outline"
                    class="group w-full flex-wrap justify-between gap-x-2 gap-y-1.5 rounded-xl px-3 py-2 text-left font-normal whitespace-normal shadow-none enabled:hover:border-primary enabled:hover:bg-accent"
                    @click="$emit('open-detail', { system, runId: run.id, tab: 'report' })"
                  >
                    <span class="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="secondary">{{ materialDomainLabel(run) }}</Badge>
                      <span class="num whitespace-nowrap text-xs font-semibold text-slate-800">第 {{ run.run_no }} 轮</span>
                      <StatusBadge :status="run.status" />
                    </span>
                    <span class="ml-auto flex shrink-0 items-center gap-2.5 text-xs text-slate-500 max-[359px]:w-full max-[359px]:justify-end">
                      <span>均分 <strong class="num text-slate-800">{{ formatScore(run.average_score) }}</strong></span>
                      <span>{{ run.passed ?? 0 }}/{{ run.total ?? 0 }}</span>
                      <ChevronRight data-icon="inline-end" class="text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                    </span>
                  </Button>
                </div>
              </section>

              <!-- 检查项快速核查 -->
              <section class="flex flex-col gap-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-500">最新检查项</h3>
                    <span v-if="itemsLoading" class="text-xs text-slate-400">加载中…</span>
                  </div>
                  <SegmentedControl
                    v-model="itemFilter"
                    label="快览检查项筛选"
                    :options="quickFilters"
                  />
                </div>

                <div v-if="moreItems" class="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--color-muted)]">
                  <span role="status">已加载 {{ items.length }} / {{ itemsTotal }} 项，筛选仅限已加载内容</span>
                  <Button type="button" variant="outline" size="sm" :disabled="itemsLoading" @click="loadMore">
                    {{ itemsLoading ? '加载中…' : '加载更多检查项' }}
                  </Button>
                </div>
                <Alert v-if="moreError" variant="destructive">
                  <CircleAlert aria-hidden="true" />
                  <AlertDescription class="[overflow-wrap:anywhere]">{{ moreError }}</AlertDescription>
                </Alert>
                <Empty v-if="!displayedItems.length" class="border border-border bg-muted px-4 py-8">
                  <EmptyDescription>
                    {{ itemFilter === 'issues' ? (moreItems ? '已加载部分没有未通过或预警检查项。' : '没有未通过或预警检查项。') : '暂无检查项记录。' }}
                  </EmptyDescription>
                </Empty>

                <ul v-else class="flex flex-col gap-2">
                  <Card
                    v-for="(item, idx) in displayedItems"
                    as="li"
                    :key="item.id ?? `${item.run_id}-${idx}`"
                    class="gap-0 p-3 shadow-none hover:border-[var(--color-hair-strong)]"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span
                            class="h-2 w-2 shrink-0 rounded-full"
                            :class="itemStatusTone(item)"
                          />
                          <p class="truncate text-sm font-semibold text-slate-800">{{ item.item_name }}</p>
                          <Badge v-if="domainRuns.length > 1" variant="secondary">{{ materialDomainLabel(item) }}</Badge>
                        </div>
                        <p v-if="item.reason" class="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                          {{ item.reason }}
                        </p>
                      </div>
                      <span class="num shrink-0 text-sm font-bold text-slate-800">
                        {{ formatScore(item.score, 0) }}<span class="text-xs font-normal text-slate-400"> 分</span>
                      </span>
                    </div>

                    <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <span class="text-xs text-slate-400">
                        {{ itemStatusText(item) }}
                        <template v-if="item.run_no"> · 第 {{ item.run_no }} 轮</template>
                      </span>
                      <div class="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline" size="sm"
                          @click="$emit('open-fields', item)"
                        >
                          <TableProperties data-icon="inline-start" class="text-slate-500" />
                          <span>检查结果</span>
                        </Button>
                        <Button
                          v-if="item.review_item_id"
                          type="button"
                          variant="outline" size="sm"
                          @click="$emit('open-item', item)"
                        >
                          <FileSearch data-icon="inline-start" class="text-slate-500" />
                          <span>源文件</span>
                        </Button>
                      </div>
                    </div>
                  </Card>
                </ul>
              </section>
            </div>
          </div>

          <!-- 底部操作栏 -->
          <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/80 px-3 py-2 sm:px-5 sm:py-3">
            <div class="flex flex-wrap items-center gap-2">
              <Button
                v-if="firstFailedRun"
                type="button"
                variant="destructive"
                @click="$emit('open-detail', { system, runId: firstFailedRun.id, tab: 'rectification' })"
              >
                <ListTodo data-icon="inline-start" />
                <span>整改清单</span>
              </Button>
              <Button
                v-if="singleFailedDomain && !metadataChanged"
                type="button"
                variant="outline"
                @click="$emit('recheck', { system, domain: singleFailedDomain })"
              >
                <RefreshCw data-icon="inline-start" class="text-slate-500" />
                <span>复审 {{ reviewDomainLabel(singleFailedDomain) }}</span>
              </Button>
            </div>

            <Button
              type="button"
              @click="$emit('open-detail', { system, tab: 'report' })"
            >
              <span>进入完整详情</span>
              <ArrowRight data-icon="inline-end" />
            </Button>
          </footer>
        </aside>
      </div>
  </Teleport>
</template>

<script setup>
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { Button } from '@/components/ui/button'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowRight, ChevronLeft, ChevronRight, CircleAlert, FileSearch,
  ListTodo, RefreshCw, TableProperties, X,
} from 'lucide-vue-next'
import StatusBadge from '../ui/StatusBadge.vue'
import { useModalFocus } from '../../composables/useModalFocus'
import { fetchSystemReviewItems, fetchSystemReviewSummary } from '../../api'
import { changedReview, sameReviewSnapshot } from '../../lib/reviewSnapshot'
import {
  domainLabel, formatDate, formatPercent, formatScore, materialDomainLabel,
  overallStatus, readError, reviewDomainLabel, systemTypeLabel,
} from '../../lib/format'

const props = defineProps({
  open: { type: Boolean, default: false },
  system: { type: Object, default: null },
  systems: { type: Array, default: () => [] },
  suspended: { type: Boolean, default: false },
})

const emit = defineEmits(['close', 'select-system', 'open-detail', 'open-item', 'open-fields', 'recheck', 'history-changed'])
const panel = ref(null)
useModalFocus(panel, () => props.open && Boolean(props.system), () => emit('close'))

const summary = ref(null)
const items = ref([])
const itemsTotal = ref(0)
const moreItems = computed(() => itemsTotal.value > items.value.length)
const moreError = ref('')
const loading = ref(false)
const itemsLoading = ref(false)
const error = ref('')
const itemFilter = ref('issues')

let requestSeq = 0
let activeController = null

const systemTitle = computed(() => props.system?.display_name || props.system?.system_name || '系统快览')
const currentIndex = computed(() => {
  if (!props.system) return -1
  return props.systems.findIndex((item) => item.id === props.system.id)
})

const domainRuns = computed(() => summary.value?.domains || [])
const metadataChanged = computed(() => {
  const mapped = props.system?.latest_runs_by_domain
  return Boolean(summary.value && mapped && (
    Object.keys(mapped).length !== domainRuns.value.length
    || domainRuns.value.some(run => mapped[run.review_domain || run.domain] !== run.id)
  ))
})
const latestRound = computed(() => Math.max(0, ...domainRuns.value.map(run => run.run_no || 0)))
const failedRuns = computed(() => domainRuns.value.filter((run) => run.status === 'failed'))
const firstFailedRun = computed(() => failedRuns.value[0] || null)
const singleFailedDomain = computed(() => {
  if (failedRuns.value.length !== 1) return ''
  return failedRuns.value[0].review_domain || failedRuns.value[0].domain || ''
})

function isPassed(item) {
  if (item?.review_status === 'failed') return false
  if (item?.review_status === 'passed' || item?.review_status === 'warning') return true
  return (item?.pass ?? item?.passed) === true
}

function isWarning(item) {
  return item?.review_status === 'warning' || item?.score_level === 'warning'
}

function isIssue(item) {
  return !isPassed(item) || isWarning(item)
}

const issueItems = computed(() => items.value.filter(isIssue))
const quickFilters = computed(() => [
  { value: 'issues', label: moreItems.value ? '已加载的问题' : '问题与预警', count: issueItems.value.length },
  { value: 'all', label: moreItems.value ? '已加载' : '全部', count: items.value.length },
])
const displayedItems = computed(() => (itemFilter.value === 'issues' ? issueItems.value : items.value))

function itemStatusTone(item) {
  if (!isPassed(item)) return 'bg-rose-500'
  if (isWarning(item)) return 'bg-amber-400'
  return 'bg-emerald-500'
}

function itemStatusText(item) {
  if (!isPassed(item)) return '未通过'
  if (isWarning(item)) return '预警通过'
  return '已通过'
}

async function loadMore() {
  if (!moreItems.value || itemsLoading.value || !props.system?.id) return
  const controller = activeController
  const systemId = props.system.id
  const offset = items.value.length
  const current = () => controller === activeController && !controller.signal.aborted && props.system?.id === systemId
  itemsLoading.value = true
  moreError.value = ''
  try {
    const page = await fetchSystemReviewItems(systemId, { review_domain: 'all', offset, limit: 100 }, controller.signal)
    if (!current()) return
    const known = new Set(items.value.map(item => item.review_item_id ?? item.id).filter(Boolean))
    if (!sameReviewSnapshot(summary.value, page) || !page.items.length || Number(page.total) !== itemsTotal.value
        || Number(page.offset ?? offset) !== offset || page.items.some(item => known.has(item.review_item_id ?? item.id))) {
      error.value = changedReview
      summary.value = null
      items.value = []
      return
    }
    items.value.push(...page.items)
  } catch (err) {
    if (current()) moreError.value = readError(err, '更多检查项加载失败，请重试。')
  } finally {
    if (current()) itemsLoading.value = false
  }
}

async function loadData() {
  if (!props.open || !props.system?.id) return
  const seq = ++requestSeq
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller

  loading.value = true
  itemsLoading.value = true
  error.value = ''
  summary.value = null
  items.value = []
  itemsTotal.value = 0
  moreError.value = ''

  try {
    const [summaryData, itemsData] = await Promise.all([
      fetchSystemReviewSummary(props.system.id, { review_domain: 'all' }, controller.signal),
      fetchSystemReviewItems(props.system.id, { review_domain: 'all', offset: 0, limit: 100 }, controller.signal),
    ])
    if (seq !== requestSeq || controller.signal.aborted) return
    if (!sameReviewSnapshot(summaryData, itemsData)) {
      error.value = changedReview
      return
    }
    summary.value = summaryData
    if (metadataChanged.value) emit('history-changed')
    items.value = itemsData?.items || []
    itemsTotal.value = Number(itemsData?.total ?? items.value.length)
    // 有问题/预警项时默认聚焦问题，全通过时直接展示全部
    itemFilter.value = items.value.some(isIssue) ? 'issues' : 'all'
  } catch (err) {
    if (seq !== requestSeq || controller.signal.aborted) return
    error.value = readError(err, '系统快览数据加载失败。')
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      itemsLoading.value = false
    }
  }
}

function goRelative(delta) {
  const nextIdx = currentIndex.value + delta
  if (nextIdx < 0 || nextIdx >= props.systems.length) return
  emit('select-system', props.systems[nextIdx])
}

function onKeydown(event) {
  if (!props.open || props.suspended || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return
  const tag = event.target?.tagName?.toLowerCase()
  const inEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable
  // 分段控件使用左右键移动焦点；抽屉其余区域仍可快速切换系统。
  if (inEditable || event.target?.closest?.('[data-slot="toggle-group"]')) return
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    goRelative(-1)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    goRelative(1)
  }
}

watch(
  () => [props.open, props.system?.id],
  ([isOpen, id]) => {
    if (isOpen && id) {
      loadData()
    } else {
      activeController?.abort()
    }
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  activeController?.abort()
})
</script>

<style scoped>
.quick-heading {
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas: "name pager close" "meta pager close";
}
.quick-name { grid-area: name; }
.quick-meta { grid-area: meta; }
.quick-pager { grid-area: pager; }
.quick-close { grid-area: close; }
@media (width < 40rem) {
  .quick-heading {
    grid-template-areas: "name name close" "meta pager pager";
  }
  .quick-heading:not(:has(.quick-pager)) .quick-meta { grid-column: 1 / -1; }
}
</style>
