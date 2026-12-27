<template>
  <Card class="gap-0 p-3.5 sm:p-4">
    <div class="mb-3 flex items-center justify-between gap-2">
      <h2 class="label">审核历史</h2>
      <span class="text-xs text-[color:var(--color-muted)]">
        {{ ordered.length }} 轮<template v-if="domainCount > 1"> · {{ domainCount }} 个材料域</template>
      </span>
    </div>

    <div v-if="loading && !ordered.length" role="status" class="text-sm text-[color:var(--color-muted)]">正在读取审核历史…</div>
    <div v-else-if="!ordered.length" class="text-sm text-[color:var(--color-muted)]">暂无审核历史。</div>

    <div v-else ref="strip" class="flex items-stretch gap-2 overflow-x-auto pb-1">
      <button
        v-for="round in ordered"
        :key="round.id"
        type="button"
        :aria-current="round.id === activeId ? 'step' : undefined"
        class="round-card flex min-w-[168px] shrink-0 flex-col rounded-[var(--radius-ctl)] px-3 py-2.5 text-left"
        :class="round.id === activeId
          ? 'bg-[color:var(--color-primary-soft)] ring-2 ring-inset ring-[color:var(--color-primary)]'
          : 'bg-white ring-1 ring-inset ring-[color:var(--color-hair)] hover:bg-[color:var(--color-canvas)] hover:ring-[color:var(--color-primary)]'"
        @click="$emit('select', round.id)"
      >
        <span class="flex items-center justify-between gap-2">
          <span class="num text-sm font-bold text-slate-900">第 {{ round.run_no }} 轮</span>
          <StatusBadge :status="round.status" />
        </span>
        <span class="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
          <span class="truncate">{{ reviewTypeText(round.review_type) }} · {{ materialDomainLabel(round) }}</span>
          <!-- 多域并存时按记录所属的材料域显示域内轮次编号。 -->
          <span
            v-if="round.domain_run_no && round.domain_run_no !== round.run_no"
            class="shrink-0 rounded border border-slate-200/70 bg-slate-50 px-1 text-xs font-medium text-slate-500"
            :title="`${reviewDomainLabel(round.review_domain || round.domain)}的第 ${round.domain_run_no} 轮`"
          >域内第 {{ round.domain_run_no }} 轮</span>
        </span>
        <span class="mt-1 flex items-baseline gap-1">
          <span class="num text-base font-semibold text-slate-900">{{ formatScore(round.average_score) }}</span>
          <span class="text-xs text-slate-400">平均分</span>
        </span>
        <span class="mt-0.5 truncate text-xs text-slate-400">{{ formatDate(round.created_at) }}</span>
      </button>
    </div>
  </Card>
</template>

<script setup>
import { Card } from '@/components/ui/card'
import { computed, ref, watch } from 'vue'
import StatusBadge from '../ui/StatusBadge.vue'
import { formatDate, formatScore, materialDomainLabel, reviewDomainLabel, reviewTypeText } from '../../lib/format'

const props = defineProps({
  rounds: { type: Array, default: () => [] },
  activeId: { type: [Number, String], default: null },
  loading: { type: Boolean, default: false },
})

defineEmits(['select'])

const ordered = computed(() => [...props.rounds].sort((a, b) => (b.run_no || 0) - (a.run_no || 0)))

// 从任务、进度或浏览器历史直达旧轮时，仅在横向容器内露出选中卡片。
const strip = ref(null)
const visibleSelection = computed(() => props.rounds.some(round => round.id === props.activeId) ? props.activeId : null)
watch([strip, visibleSelection], ([list, id]) => {
  if (!list || id == null) return
  const selected = list.querySelector('[aria-current="step"]')
  if (!selected) return
  const card = selected.getBoundingClientRect()
  const area = list.getBoundingClientRect()
  if (card.left < area.left) list.scrollLeft += card.left - area.left
  else if (card.right > area.right) list.scrollLeft += card.right - area.right
}, { flush: 'post' })

// 历史里出现过几个材料域：多域并存时轮次条上给一个提示。
const domainCount = computed(() => new Set(
  props.rounds.map((round) => round.review_domain || round.domain).filter(Boolean),
).size)
</script>
