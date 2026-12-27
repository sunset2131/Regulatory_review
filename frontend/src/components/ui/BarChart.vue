<template>
  <div class="bar-chart text-xs text-[color:var(--color-muted)]">
    <div class="flex gap-2">
      <div class="num flex w-7 shrink-0 flex-col justify-between text-right leading-none" aria-hidden="true">
        <span v-for="tick in [100, 80, 60, 40, 20, 0]" :key="tick">{{ tick }}</span>
      </div>
      <div class="relative min-w-0 flex-1">
        <div class="reference" aria-hidden="true"><span>80 分</span></div>
        <table class="charts-css column multiple show-5-secondary-axes show-primary-axis datasets-spacing-2">
          <caption class="sr-only">各系统平均分与最新一次分数</caption>
          <tbody>
            <tr
              v-for="(item, index) in series"
              :key="index"
              tabindex="0"
              :aria-label="item.text"
              @mouseenter="hovered = index"
              @mouseleave="hovered = null"
              @focus="focused = index"
              @blur="focused = null"
              @keydown.esc="hovered = focused = null"
            >
              <th scope="row">{{ item.label }}</th>
              <td :style="{ '--size': item.average }"><span class="sr-only">平均分 {{ item.averageText }}</span></td>
              <td :style="{ '--size': item.latest }"><span class="sr-only">最新一次 {{ item.latestText }}</span></td>
            </tr>
          </tbody>
        </table>
        <span v-if="selected" aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 mx-auto w-max max-w-full break-words rounded-[var(--radius-ctl)] bg-[color:var(--color-ink)] px-2 py-1 text-white">
          {{ selected.text }}
        </span>
      </div>
    </div>
    <div class="mt-2 flex pl-9" aria-hidden="true">
      <span v-for="(item, index) in series" :key="index" class="min-w-0 flex-1 truncate text-center" :title="item.label">{{ item.label }}</span>
    </div>
    <div class="mt-3 flex justify-center gap-5">
      <span><i class="bg-[color:var(--color-primary)]" />平均分</span>
      <span><i class="bg-[color:var(--color-muted)]" />最新一次</span>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import 'charts.css/dist/charts.css'
import { formatScore, scoreValue } from '../../lib/format'

const props = defineProps({
  items: { type: Array, default: () => [] },
})

const hovered = ref(null)
const focused = ref(null)
const series = computed(() => props.items.map(item => {
  const averageText = item.averageText ?? formatScore(item.average)
  const latestText = item.latestText ?? formatScore(item.latest)
  return {
    label: item.label,
    average: toSize(item.average),
    latest: toSize(item.latest),
    averageText,
    latestText,
    text: item.label + '，平均分 ' + averageText + '，最新一次 ' + latestText,
  }
}))
const selected = computed(() => series.value[hovered.value ?? focused.value])

function toSize(value) {
  return Math.max(0, Math.min(100, scoreValue(value) ?? 0)) / 100
}
</script>

<style scoped>
.bar-chart table.charts-css {
  height: 15rem;
  --color-1: var(--color-primary);
  --color-2: var(--color-muted);
  --chart-bg-color: transparent;
  --secondary-axes-color: var(--color-hair);
  --secondary-axes-width: 1px;
  --primary-axis-color: var(--color-hair-strong);
  --primary-axis-width: 1px;
}
.bar-chart table.charts-css tbody { aspect-ratio: auto; height: 100%; }
.bar-chart table.charts-css tbody tr { justify-content: center; }
.bar-chart table.charts-css tbody tr td { max-width: 2.75rem; transition: none; }
.reference {
  position: absolute;
  inset-inline: 0;
  bottom: 80%;
  border-top: 1px dashed var(--color-warn);
  pointer-events: none;
}
.reference span {
  position: absolute;
  bottom: 0;
  right: 0;
  padding-inline: 0.25rem;
  background: var(--color-card);
  color: var(--color-warn);
}
.bar-chart i {
  display: inline-block;
  width: 0.625rem;
  height: 0.625rem;
  margin-inline-end: 0.375rem;
}
</style>
