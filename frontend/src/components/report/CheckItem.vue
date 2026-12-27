<template>
  <div
    :data-check-item-id="item.review_item_id || undefined"
    :data-check-item-name="item.item_name || ''"
    :class="highlighted ? 'bg-blue-50/75 ring-2 ring-inset ring-blue-400/70' : ''"
  >
    <div class="check-summary cursor-pointer" @click="openFromBody">
      <slot name="round" />
      <div class="row flex-wrap items-start px-3.5 py-3 sm:flex-nowrap sm:px-5">
        <div class="flex min-w-0 flex-1 items-start gap-2.5 sm:gap-3.5">
          <span class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-sm font-bold" :class="scorePill">
            {{ scoreText }}
          </span>

          <div class="min-w-0 flex-1">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="min-w-0 break-words text-sm font-semibold text-[color:var(--color-ink)]">{{ item.item_name || '未命名检查项' }}</span>
              <StatusBadge v-if="item.score_level" kind="level" :value="item.score_level" />
              <StatusBadge :value="conclusionStatus" />
              <span v-if="item.inherited_from_run_no" class="break-words text-xs text-[color:var(--color-muted)]">沿用第 {{ item.inherited_from_run_no }} 轮，未重新审核</span>
              <span
                v-if="reviewStatus === 'warning'"
                class="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 border border-amber-200/60"
              >
                检查通过但存在预警提醒
              </span>
            </div>
            <p
              v-if="item.reason"
              ref="reasonEl"
              class="mt-1 line-clamp-2 break-words text-sm leading-6 text-[color:var(--color-muted)]"
              tabindex="0"
              @focus="showReason"
              @blur="hideReason"
              @keydown.esc.stop="hideReason"
              @mouseenter="showReason"
              @mouseleave="hideReason"
            >{{ item.reason }}</p>
            <p v-else class="mt-1 break-words text-sm leading-6 text-[color:var(--color-muted)]">暂无审核说明。</p>
          </div>
        </div>

        <div class="flex w-full shrink-0 cursor-default flex-wrap items-center justify-end gap-1.5 sm:w-auto sm:gap-2" @click.stop>
          <Button
            ref="resultButton"
            type="button"
            variant="secondary" size="sm"
            @click="openResult"
          >
            <ListTree data-icon="inline-start" /> 检查结果
          </Button>
          <Button
            v-if="item.review_item_id"
            type="button"
            variant="secondary" size="sm"
            @click="$emit('open', item)"
          >
            <FileSearch data-icon="inline-start" /> 源文件
          </Button>
          <Button
            type="button"
            variant="secondary"
            :size="workbookGroups.length ? 'sm' : 'icon-sm'"
            :aria-expanded="expanded"
            :aria-label="(expanded ? '收起' : '展开') + (workbookGroups.length ? '工作簿明细' : '详情')"
            @click="expanded = !expanded"
          >
            <span v-if="workbookGroups.length">工作簿明细</span>
            <ChevronDown data-icon="inline-end" :class="expanded && 'rotate-180'" />
          </Button>
        </div>
      </div>
    </div>

    <CheckResultDetails v-if="expanded" :item="item" />

    <!-- 完整解释：悬停时以浮层展示，避免被卡片裁切 -->
    <Teleport to="body">
      <div
        v-if="reasonVisible" role="tooltip" aria-hidden="true"
        class="pointer-events-none fixed z-[90] max-w-[520px] break-words overflow-hidden rounded-xl border border-slate-200/90 bg-white px-4 py-3 text-sm leading-relaxed text-slate-700 shadow-[var(--shadow-pop)]"
        :style="reasonStyle"
      >
        {{ item.reason }}
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, FileSearch, ListTree } from 'lucide-vue-next'
import StatusBadge from '../ui/StatusBadge.vue'
import CheckResultDetails from './CheckResultDetails.vue'
import { workbookReviewGroups } from '../../lib/workbookReview'

const props = defineProps({
  item: { type: Object, required: true },
  index: { type: Number, default: 0 },
  expandCommand: { type: Object, default: null },
  highlighted: { type: Boolean, default: false },
})

const emit = defineEmits(['open', 'open-fields'])

const resultButton = ref(null)

function openFromBody(event) {
  // 拖选审核说明时保留选区，不弹出检查结果。
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return
  openResult()
}

function openResult() {
  hideReason()
  // 弹窗关闭后回到当前检查项，即使这条历史记录没有源文件。
  resultButton.value?.focus({ preventScroll: true })
  emit('open-fields', props.item)
}

const expanded = ref(false)
const workbookGroups = computed(() => workbookReviewGroups(props.item.workbook_validation))
watch(
  () => props.expandCommand?.token,
  (token) => {
    if (!token) return
    expanded.value = Boolean(props.expandCommand?.state)
  },
  { immediate: true },
)
const reasonEl = ref(null)
const reasonVisible = ref(false)
const reasonStyle = ref({})

function showReason() {
  const el = reasonEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const width = Math.min(520, window.innerWidth - 24)
  const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
  const openUp = rect.bottom + 160 > window.innerHeight && rect.top > window.innerHeight - rect.bottom
  const maxHeight = Math.max(64, (openUp ? rect.top : window.innerHeight - rect.bottom) - 18) + 'px'
  reasonStyle.value = openUp
    ? { maxHeight, left: `${left}px`, width: `${width}px`, bottom: `${window.innerHeight - rect.top + 8}px` }
    : { maxHeight, left: `${left}px`, width: `${width}px`, top: `${rect.bottom + 8}px` }
  reasonVisible.value = true
  window.addEventListener('scroll', keepReasonAnchored, true)
  window.addEventListener('resize', hideReason)
}

function keepReasonAnchored() {
  const el = reasonEl.value
  if (!el || !el.matches(':hover, :focus-visible')) return hideReason()
  const rect = el.getBoundingClientRect()
  if (rect.bottom <= 0 || rect.top >= window.innerHeight) return hideReason()
  showReason()
}

function hideReason() {
  reasonVisible.value = false
  window.removeEventListener('scroll', keepReasonAnchored, true)
  window.removeEventListener('resize', hideReason)
}
onBeforeUnmount(hideReason)

const reviewStatus = computed(() => {
  if (props.item.review_status) return props.item.review_status
  return (props.item.pass ?? props.item.passed) === true ? 'passed' : 'failed'
})

// 结论主状态只保留通过/未通过；预警项本质仍是通过，预警信息由评级胶囊与提示条承载。
const conclusionStatus = computed(() => {
  if (props.item.review_status === 'failed') return 'failed'
  if (['passed', 'warning'].includes(props.item.review_status)) return 'passed'
  return (props.item.pass ?? props.item.passed) === true ? 'passed' : 'failed'
})

const scoreText = computed(() => (props.item.score === undefined || props.item.score === null ? '—' : String(props.item.score)))
const scorePill = computed(() => {
  if (reviewStatus.value === 'passed') return 'bg-[color:var(--color-ok-soft)] text-[color:var(--color-ok)]'
  if (reviewStatus.value === 'warning') return 'bg-[color:var(--color-warn-soft)] text-[color:var(--color-warn)] border border-[color:var(--color-warn-border)]'
  return 'bg-[color:var(--color-bad-soft)] text-[color:var(--color-bad)]'
})

</script>

<style scoped>
.check-summary:is(:hover, :focus-within) {
  background-color: var(--table-hover);
  box-shadow: inset 3px 0 var(--color-primary);
}
</style>
