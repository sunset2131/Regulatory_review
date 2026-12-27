<template>
  <div class="system-toolbar flex w-full min-w-0 flex-col gap-2.5">
    <div class="system-filters grid items-center gap-2">
      <div class="search min-w-0"><slot name="search" /></div>
      <slot />
      <div class="last-filter min-w-0" :class="{ 'with-sort': $slots.sort }"><slot name="last" /></div>
      <div v-if="$slots.sort" class="min-w-0 sm:hidden"><slot name="sort" /></div>
      <div class="filter-actions contents">
        <Button variant="outline" :disabled="!canReset" @click="$emit('reset')">重置筛选</Button>
        <Button variant="outline" :aria-disabled="loading" @click="!loading && $emit('refresh')">
          <RefreshCw data-icon="inline-start" aria-hidden="true" />刷新
        </Button>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2 empty:hidden">
      <div v-if="!loading && !error" class="system-summary num flex flex-wrap items-center gap-2 text-xs" role="status" aria-label="筛选结果">
        <span class="mr-1 inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground">
          <Layers class="mr-0.5 size-3.5" aria-hidden="true" />
          共 <strong class="text-sm text-foreground">{{ items.length }}</strong> 个系统
        </span>
        <Badge variant="ok" class="rounded-full">
          <CircleCheck aria-hidden="true" />通过 <strong>{{ counts.passed }}</strong>
        </Badge>
        <Badge :variant="counts.failed ? 'bad' : 'neutral'" class="rounded-full">
          <CircleX aria-hidden="true" />未通过 <strong>{{ counts.failed }}</strong>
        </Badge>
        <Badge v-if="counts.unknown" variant="neutral" class="rounded-full">
          <CircleHelp aria-hidden="true" />未知 <strong>{{ counts.unknown }}</strong>
        </Badge>
        <span v-if="taskFailures != null" class="task-failures inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
          <ListChecks class="size-3.5" aria-hidden="true" />
          最近任务处理失败 <strong :class="taskFailures ? 'text-destructive' : 'text-foreground'">{{ taskFailures }}</strong> 个系统
        </span>
      </div>
      <slot name="conditions" />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { CircleCheck, CircleHelp, CircleX, Layers, ListChecks, RefreshCw } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const props = defineProps({
  items: { type: Array, required: true },
  statusOf: { type: Function, default: row => row.status },
  taskFailures: Number,
  canReset: Boolean,
  loading: Boolean,
  error: String,
})
defineEmits(['refresh', 'reset'])

// 传入筛选后的完整列表，翻页不影响统计。任务执行状态不参与审核结论。
const counts = computed(() => {
  const totals = { passed: 0, failed: 0, unknown: 0 }
  for (const item of props.items) {
    const status = props.statusOf(item)
    if (status === 'passed' || status === 'failed') totals[status]++
    else totals.unknown++
  }
  return totals
})
</script>

<style scoped>
.system-toolbar { container-type: inline-size; }
.system-filters { grid-template-columns: minmax(10rem, 1fr) 8rem 7rem 9rem auto auto; }
.task-failures { margin-left: .25rem; border-left: 1px solid var(--color-hair-strong); padding-left: .75rem; }
@container (max-width: 55rem) {
  .system-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container (max-width: 36rem) {
  .system-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .search, .last-filter { grid-column: 1 / -1; }
  .task-failures { flex-basis: 100%; margin: 0; border: 0; padding: 0; }
  @media (width < 40rem) {
    .last-filter.with-sort { grid-column: auto; }
  }
}
@container (18rem <= width <= 36rem) {
  .last-filter:not(.with-sort) { grid-column: auto; }
  .last-filter:not(.with-sort) + .filter-actions { display: flex; gap: .5rem; }
  .last-filter:not(.with-sort) + .filter-actions button { flex: auto; padding-inline: .25rem; }
  .last-filter:not(.with-sort) + .filter-actions svg { display: none; }
}
@container (max-width: 25rem) {
  .system-summary { gap: .375rem; }
  .system-summary :deep([data-slot="badge"] svg) { display: none; }
}
@container (max-width: 14rem) {
  .system-filters { grid-template-columns: minmax(0, 1fr); }
  .task-failures { flex-wrap: wrap; }
}
</style>
