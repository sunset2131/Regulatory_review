<template>
  <div class="trend-plot num relative min-w-0 text-xs">
    <div class="axis text-muted-foreground" aria-hidden="true">
      <span v-for="tick in ticks" :key="tick">{{ tick }}</span>
    </div>
    <!-- 滚动起点在右端，图内的轮次仍按从早到晚、从左到右排列。 -->
    <div ref="viewport" class="viewport" dir="rtl" :style="{ '--step': step + 'rem' }">
      <div dir="ltr" class="plot" :style="{ minWidth: (points.length - 1) * step + 'rem' }">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="size-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient :id="fillId" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
              <stop stop-color="currentColor" stop-opacity=".21" />
              <stop offset="1" stop-color="currentColor" stop-opacity=".025" />
            </linearGradient>
          </defs>
          <path d="M0 0 H100 M0 50 H100 M0 100 H100" fill="none" stroke="var(--color-hair)"
            stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
          <polygon :points="'0,100 ' + line + ' 100,100'" :fill="'url(#' + fillId + ')'" />
          <polyline :points="line" fill="none" stroke="currentColor" stroke-width="2.5"
            vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <button
          v-for="(point, index) in points" :key="index" type="button" class="point"
          :class="{ active: selected === point, latest: index === points.length - 1 }"
          :style="{ left: point.x + '%', '--y': point.y + '%' }"
          :aria-label="point.text" :tabindex="index === cursor ? 0 : -1"
          @mouseenter="hovered = index" @mouseleave="hovered = null"
          @focus="select(index)" @click="select(index)" @blur="focused = null"
          @keydown.left.prevent="move($event, index - 1)" @keydown.right.prevent="move($event, index + 1)"
          @keydown.home.prevent="move($event, 0)" @keydown.end.prevent="move($event, points.length - 1)"
        >
          <span class="marker" aria-hidden="true" />
          <span class="round" aria-hidden="true">{{ point.round == null ? '—' : '第' + point.round + '轮' }}</span>
        </button>
      </div>
    </div>
    <span
      v-if="selected" aria-hidden="true" class="pointer-events-none absolute inset-x-0 mx-auto w-max max-w-full rounded-md bg-foreground px-2 py-1 text-center text-white"
      :class="selected.y > 50 ? 'top-0' : 'bottom-7'"
    >{{ selected.text }}</span>
  </div>
</template>

<script setup>
import { computed, ref, useId, watch } from 'vue'
import { formatScore } from '../../lib/format'
import { scoreAxis } from '../../lib/scoreTrend'

const props = defineProps({ points: { type: Array, required: true } })
const fillId = useId()
const viewport = ref(null)
const hovered = ref(null)
const focused = ref(null)
const cursor = ref(0)
const ticks = computed(() => scoreAxis(props.points))
const step = computed(() => Math.max(2.75, 2 + String(props.points.at(-1).round ?? '').length * .5))
const points = computed(() => {
  const [top, , bottom] = ticks.value
  return props.points.map((row, index) => ({
    round: row.round,
    text: [row.label, row.date !== '—' && row.date, row.display].filter(Boolean).join('，'),
    x: index * 100 / (props.points.length - 1),
    y: (top - Number(formatScore(row.value))) * 100 / (top - bottom),
  }))
})
const selected = computed(() => points.value[hovered.value ?? focused.value])
const line = computed(() => points.value.map(point => point.x + ',' + point.y).join(' '))

watch(() => props.points, rows => {
  if (viewport.value) viewport.value.scrollLeft = 0
  cursor.value = rows.length - 1
  hovered.value = focused.value = null
}, { immediate: true })

// 仅悬停时键盘焦点还在图表外。
watch(selected, (point, _, onCleanup) => {
  if (!point) return
  function dismiss(event) {
    if (event.key === 'Escape') hovered.value = focused.value = null
  }
  document.addEventListener('keydown', dismiss)
  onCleanup(() => document.removeEventListener('keydown', dismiss))
})

function select(index) {
  hovered.value = null
  cursor.value = focused.value = index
}

function move(event, index) {
  hovered.value = null
  event.currentTarget.parentElement.querySelectorAll('button')[index]?.focus()
}
</script>

<style scoped>
.trend-plot {
  --height: 5rem;
  display: grid;
  grid-template-columns: 1.5rem minmax(0, 1fr);
  color: var(--trend-color);
}
.axis {
  display: flex;
  height: calc(var(--height) + 1rem);
  flex-direction: column;
  justify-content: space-between;
  line-height: 1rem;
  text-align: right;
}
.viewport { overflow-x: auto; scrollbar-width: thin; overscroll-behavior-inline: contain; }
.plot {
  position: relative;
  height: var(--height);
  margin: .5rem calc(var(--step) / 2) 1.875rem;
}
.point {
  position: absolute;
  top: 0;
  width: var(--step);
  height: 100%;
  transform: translateX(-50%);
  border-radius: var(--radius-ctl);
  cursor: pointer;
}
.point:focus-visible { outline-offset: -2px; }
.point.active::before {
  content: '';
  position: absolute;
  inset: 0 50% 0 auto;
  border-right: 1px dashed currentColor;
  opacity: .5;
}
.marker {
  position: absolute;
  top: var(--y);
  left: 50%;
  transform: translate(-50%, -50%);
  width: .5625rem;
  height: .5625rem;
  border-radius: 50%;
  border: 2px solid currentColor;
  background: var(--color-card);
}
.latest .marker, .active .marker {
  width: .75rem;
  height: .75rem;
  background: currentColor;
  border-color: var(--color-card);
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 15%, transparent);
}
.round {
  position: absolute;
  top: calc(100% + .75rem);
  inset-inline: 0;
  white-space: nowrap;
  color: var(--color-faint);
}
.latest .round, .active .round { color: inherit; font-weight: 600; }
</style>
