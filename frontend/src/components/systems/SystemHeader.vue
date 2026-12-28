<template>
  <Card class="gap-0 py-0">
    <div class="flex flex-col gap-4 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" class="-ml-1" @click="$emit('back')">
          <ArrowLeft data-icon="inline-start" aria-hidden="true" /> 返回{{ sourceLabel }}
        </Button>
        <nav v-if="position.current" aria-label="连续查看系统" class="flex max-w-full flex-wrap items-center gap-1.5 sm:gap-3">
          <Button type="button" variant="outline" size="sm" :disabled="saving || editing || !position.previous" @click="$emit('step', position.previous)">
            <ChevronLeft data-icon="inline-start" class="max-[23rem]:hidden" aria-hidden="true" /> 上一系统
          </Button>
          <span class="num text-xs text-[color:var(--color-muted)]" aria-live="polite">{{ position.current }} / {{ position.total }}</span>
          <Button type="button" variant="outline" size="sm" :disabled="saving || editing || !position.next" @click="$emit('step', position.next)">
            下一系统 <ChevronRight data-icon="inline-end" class="max-[23rem]:hidden" aria-hidden="true" />
          </Button>
        </nav>
      </div>
      <template v-if="unavailable">
        <h1 class="min-w-0 break-words text-2xl font-bold tracking-tight">{{ system.display_name || system.system_name }}</h1>
        <div v-if="resolving" role="status" aria-label="正在加载系统详情" class="space-y-3">
          <Skeleton class="h-5 w-60 max-w-full" />
          <Skeleton class="h-14 w-full" />
        </div>
      </template>
      <template v-else>
        <!-- 标题、元信息与审核结论 -->
        <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div class="min-w-0 max-sm:w-full sm:flex-1">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <template v-if="editing">
                <Input
                  ref="aliasInput"
                  v-model="aliasDraft"
                  type="text"
                  maxlength="255"
                  placeholder="输入显示名称，留空恢复原名称"
                  class="flex-1 sm:max-w-md"
                  :disabled="saving"
                  aria-label="系统显示别名"
                  @compositionstart="composing = true"
                  @compositionend="composing = false"
                  @blur="composing = false"
                  @keydown="aliasKey"
                />
                <Button type="button" size="icon-lg" title="保存别名" aria-label="保存别名" :disabled="saving" @click="commit"><Check data-icon="inline-start" /></Button>
                <Button type="button" variant="outline" size="icon-lg" title="取消" aria-label="取消" :disabled="saving" @click="cancel"><X data-icon="inline-start" /></Button>
              </template>
              <template v-else>
                <h1 class="min-w-0 break-words text-2xl font-bold tracking-tight text-[color:var(--color-ink)]">
                  {{ system.display_name || system.system_name }}
                </h1>
                <Button type="button" variant="ghost" size="icon-sm" title="编辑展示别名" aria-label="编辑展示别名" @click="begin">
                  <Pencil data-icon="inline-start" />
                </Button>
                <Badge v-if="domainLabel(system) !== '—'" variant="neutral">{{ domainLabel(system) }}</Badge>
              </template>
            </div>

            <p class="mt-2 text-sm text-[color:var(--color-muted)]">
              <span class="font-medium text-[color:var(--color-ink-soft)]">{{ aggregate ? '全部域最新结果' : run ? reviewDomainLabel(run.review_domain || run.domain) + ' · 第 ' + run.run_no + ' 轮' + (isLatest ? '（最新）' : '（历史）') : '当前轮次' }}</span>
              <span class="mx-1">·</span> 最近审核 {{ formatDate(system.latest_review_at) }} · 累计 {{ system.run_count ?? runs.length }} 轮
            </p>
            <p v-if="aliasError" role="alert" class="mt-1 text-sm text-[color:var(--color-bad)]">{{ aliasError }}</p>
          </div>

          <!-- 审核结论胶囊：聚合模式看整体结论，单轮模式看该轮结论 -->
          <Badge v-if="sealStatus" :variant="sealStatus === 'passed' ? 'ok' : 'bad'"
            class="h-7.5 px-3 font-semibold"
            :class="sealStatus === 'passed' ? 'border-[var(--color-ok-border)]' : 'border-[var(--color-bad-border)]'">
            <component :is="sealStatus === 'passed' ? CircleCheck : TriangleAlert" data-icon="inline-start" aria-hidden="true" />
            {{ sealStatus === 'passed' ? '审核通过' : '审核未通过' }}
          </Badge>
        </div>

        <!-- 指标与操作按钮同一行；没有轮次时只保留操作入口 -->
        <div class="flex flex-wrap items-center gap-x-6 gap-y-4 border-t border-slate-200/70 pt-4">
          <dl v-if="metrics" aria-label="审核指标"
            class="system-metrics num grid w-full grid-cols-2 gap-x-5 gap-y-3 text-lg font-bold leading-tight text-foreground sm:w-auto sm:grid-cols-[repeat(4,max-content)] sm:gap-x-8 sm:text-xl"
          >
            <div>
              <dt>{{ aggregate ? '整体均分' : '本轮均分' }}</dt>
              <dd>{{ scoreText }} <small v-if="scoreText !== '—'">分</small></dd>
            </div>
            <div>
              <dt>通过 / 未通过</dt>
              <dd>
                <span class="text-success">{{ metrics.passed }}</span>
                <span class="mx-1 text-muted-foreground">/</span>
                <span class="text-destructive">{{ metrics.failed }}</span>
              </dd>
            </div>
            <div>
              <dt>材料覆盖</dt>
              <dd>{{ formatPercent(metrics.coverage) }}</dd>
            </div>
            <div>
              <dt>{{ aggregate ? '材料域' : '审核类型' }}</dt>
              <dd v-if="aggregate">{{ metrics.domainCount ?? '—' }} <small v-if="metrics.domainCount">个</small></dd>
              <dd v-else>{{ metrics.reviewType }}</dd>
            </div>
          </dl>
          <p v-else class="text-sm text-[color:var(--color-muted)]">{{ aggregate ? '该系统还没有审核轮次。' : '该轮还没有可展示的指标。' }}</p>

          <div class="ml-auto flex flex-wrap gap-2">
            <Button
              v-if="showRecheck"
              type="button"
              :disabled="busy || scopedActionDisabled"
              :title="scopedActionTitle"
              @click="$emit('recheck')"
            >
              <RotateCcw data-icon="inline-start" /> 复审未通过项
            </Button>
            <Button type="button" variant="outline" :disabled="busy || fullReviewDisabled" :title="fullReviewTitle" @click="$emit('full-review')">
              <RefreshCw data-icon="inline-start" /> {{ FULL_REVIEW_ACTION_LABEL }}
            </Button>
            <Button
              v-if="showRecheck"
              type="button"
              variant="destructive"
              :disabled="busy || manualPassDisabled"
              :title="manualPassTitle"
              @click="$emit('manual-pass')"
            >
              <ShieldCheck data-icon="inline-start" /> 人工确认通过
            </Button>
          </div>
        </div>
      </template>
    </div>
  </Card>
</template>

<script setup>
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { computed, nextTick, ref } from 'vue'
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, CircleCheck, Pencil, RefreshCw, RotateCcw, ShieldCheck, TriangleAlert, X,
} from 'lucide-vue-next'
import {
  FULL_REVIEW_ACTION_LABEL, domainLabel, formatDate, formatPercent, formatScore, overallCoverage, overallScore, reviewDomainLabel, reviewTypeText,
} from '../../lib/format'

const props = defineProps({
  unavailable: Boolean,
  resolving: Boolean,
  sourceLabel: { type: String, default: '系统登记簿' },
  position: { type: Object, default: () => ({}) },
  system: { type: Object, required: true },
  run: { type: Object, default: null },
  incremental: Boolean,
  runs: { type: Array, default: () => [] },
  // 聚合模式：指标来自各域最新轮次的汇总，操作针对所选材料域而不是某一轮。
  aggregate: { type: Boolean, default: false },
  scope: { type: String, default: 'all' },
  summary: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  saveAlias: { type: Function, required: true },
})

defineEmits(['back', 'step', 'manual-pass', 'full-review', 'recheck'])

const editing = ref(false)
const aliasDraft = ref('')
const aliasInput = ref(null)
const aliasError = ref('')
const saving = ref(false)
const composing = ref(false)

const sealStatus = computed(() => (props.aggregate
  ? props.summary?.status || props.system.overall_status
  : props.run?.status || props.system.latest_status))
// 只有当前查看的轮次是最新轮次时，复审/人工确认等操作才可用。
const isLatest = computed(() => {
  if (!props.run) return false
  const domain = props.run.review_domain || props.run.domain
  const latest = props.system.latest_runs_by_domain?.[domain]
    || props.runs.filter((run) => (run.review_domain || run.domain) === domain)
      .reduce((best, run) => ((run.run_no || 0) > (best?.run_no || 0) ? run : best), null)?.id
    || props.system.latest_run_id
  return props.run.id === latest
})
// 人工确认通过只针对一个具体材料域（后端不接受 all），聚合模式下必须先选单域。
const scopedDomain = computed(() => props.aggregate
  ? (props.scope && props.scope !== 'all' ? props.scope : '')
  : props.run?.review_domain || props.run?.domain || '')

const metrics = computed(() => {
  if (!props.aggregate) {
    const run = props.run
    if (!run) return null
    return {
      score: run.average_score,
      passed: run.passed ?? '—',
      failed: run.failed ?? '—',
      coverage: run.coverage_rate,
      reviewType: props.incremental && run.review_type === 'full' ? '智能增量复审' : reviewTypeText(run.review_type),
    }
  }
  const summary = props.summary
  const system = props.system || {}
  return {
    score: summary ? summary.average_score : (system.review_domains?.length > 1 ? system.overall_score : overallScore(system)),
    passed: summary?.passed ?? system.overall_passed ?? '—',
    failed: summary?.failed ?? system.overall_failed ?? '—',
    coverage: summary?.coverage_rate ?? overallCoverage(system),
    domainCount: (summary?.domains || system.review_domains)?.length || null,
  }
})
const scoreText = computed(() => formatScore(metrics.value?.score))

// 复审与人工确认都只在存在未通过时才有意义。
const showRecheck = computed(() => sealStatus.value === 'failed' && (props.aggregate ? true : isLatest.value))
// 复审与人工确认都要落到一个具体材料域上，所以汇总范围（全部域）下不可用。
const scopedActionDisabled = computed(() => (props.aggregate ? !scopedDomain.value : !isLatest.value))
const scopedActionTitle = computed(() => {
  if (props.aggregate) {
    return scopedDomain.value ? `针对 ${reviewDomainLabel(scopedDomain.value)}` : '请先在上方选择要操作的材料域'
  }
  return isLatest.value ? '' : '仅可对最新一轮操作'
})
// 完整审核的材料域在投递弹窗里选：既可以是已有材料域的新材料，也可以是系统还没有的新域，所以汇总范围下也能直接发起。
const fullReviewDisabled = computed(() => (props.aggregate ? false : !isLatest.value))
const fullReviewTitle = computed(() => {
  if (props.aggregate) {
    return scopedDomain.value
      ? `投递 ${reviewDomainLabel(scopedDomain.value)} 的新材料，或在弹窗里改选其他材料域`
      : '可投递某个已有材料域的新材料，也可以上传一个新材料域的完整材料'
  }
  return isLatest.value ? '' : '仅可对最新一轮操作'
})
const manualPassDisabled = computed(() => props.busy || !scopedDomain.value || (!props.aggregate && !isLatest.value))
const manualPassTitle = computed(() => (scopedDomain.value
  ? `仅给 ${reviewDomainLabel(scopedDomain.value)} 追加一轮人工确认通过`
  : '人工确认按材料域进行，请先在上方选择具体材料域'))

async function begin() {
  aliasError.value = ''
  aliasDraft.value = props.system.system_alias || ''
  editing.value = true
  await nextTick()
  aliasInput.value?.focus()
  aliasInput.value?.select()
}

function aliasKey(event) {
  if (event.isComposing || event.keyCode === 229 || composing.value || saving.value) return
  if (event.key !== 'Enter' && event.key !== 'Escape') return
  event.preventDefault()
  if (event.key === 'Enter') void commit()
  else cancel()
}

function cancel() {
  if (saving.value) return
  editing.value = false
  aliasDraft.value = ''
  aliasError.value = ''
}

async function commit() {
  if (saving.value || composing.value || !editing.value) return
  const alias = aliasDraft.value.trim()
  if (alias.length > 255) {
    aliasError.value = '别名不能超过 255 个字符。'
    return
  }
  saving.value = true
  try {
    await props.saveAlias(alias || null)
    saving.value = false
    editing.value = false
    aliasDraft.value = ''
  } catch (error) {
    aliasError.value = error?.message || '别名保存失败。'
    saving.value = false
  }
}
</script>

<style scoped>
.system-metrics :is(dt, small) {
  font-size: var(--text-xs);
  line-height: var(--text-xs--line-height);
  font-weight: var(--font-weight-medium);
  color: var(--color-muted-foreground);
}
.system-metrics dt { margin-bottom: .25rem; }
</style>
