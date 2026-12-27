<template>
  <Card
    as="section" class="score-trend gap-3 p-4" :data-domain="series.domain"
    :aria-label="series.label + '轮次均分'"
  >
    <div class="flex items-center gap-2">
      <span class="trend-icon grid size-7 place-items-center rounded-md">
        <ChartLine :size="16" aria-hidden="true" />
      </span>
      <CardTitle class="text-sm">轮次均分</CardTitle>
      <Badge variant="secondary" class="ml-auto rounded-full">{{ series.label }}</Badge>
    </div>

    <div class="num flex flex-wrap items-end justify-between gap-2">
      <div>
        <p class="flex items-baseline gap-1 text-xs text-muted-foreground">
          <strong class="text-[1.75rem] leading-tight font-bold tracking-tight text-foreground">{{ formatScore(latest.value) }}</strong>分
        </p>
        <p class="mt-1 text-xs text-muted-foreground">最近得分 · {{ latest.inDomain ? '域内' : '' }}{{ latest.label }}</p>
      </div>
      <div v-if="previous" class="flex flex-col items-end gap-1.5">
        <Badge :variant="delta > 0 ? 'ok' : delta < 0 ? 'bad' : 'neutral'" class="rounded-full">
          <component :is="delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus" aria-hidden="true" />
          {{ delta ? (delta > 0 ? '+' : '') + formatScore(delta) + ' 分' : '持平' }}
        </Badge>
        <p class="text-xs text-muted-foreground">较{{ previous.label }}</p>
      </div>
      <p v-else class="text-xs text-muted-foreground">仅 1 轮有分数</p>
    </div>

    <Sparkline v-if="previous" :points="series.points" />
  </Card>
</template>

<script setup>
import { computed } from 'vue'
import { ChartLine, Minus, TrendingDown, TrendingUp } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Card, CardTitle } from '@/components/ui/card'
import Sparkline from '../ui/Sparkline.vue'
import { formatScore } from '../../lib/format'
import { scoreChange } from '../../lib/scoreTrend'

const props = defineProps({ series: { type: Object, required: true } })
const latest = computed(() => props.series.points.at(-1))
const previous = computed(() => props.series.points.at(-2))
const delta = computed(() => scoreChange(props.series.points))
</script>

<style scoped>
.score-trend { --trend-color: var(--color-primary); }
.score-trend[data-domain="M"] { --trend-color: var(--color-violet); }
.score-trend[data-domain="S"], .score-trend[data-domain="S-OS"] { --trend-color: var(--color-chart-teal); }
.trend-icon {
  color: var(--trend-color);
  background: color-mix(in srgb, var(--trend-color) 9%, var(--color-card));
}
</style>
