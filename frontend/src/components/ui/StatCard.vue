<template>
  <Button
    variant="panel" size="block" class="metric gap-2"
    :title="hint" :disabled="disabled" :data-tone="tone"
  >
    <span class="metric-heading flex min-w-0 items-center gap-3">
      <IconChip :icon="icon" :tone="tone" class="metric-icon" />
      <span class="min-w-0">
        <span class="metric-title block text-sm font-semibold text-secondary-foreground">{{ title }}</span>
        <span class="metric-caption block text-xs font-normal">{{ caption }}</span>
      </span>
      <Badge v-if="badge && !disabled" :variant="tone" class="metric-badge num ml-auto self-start rounded-full">
        <span v-if="badgeLabel" class="sr-only">{{ badgeLabel }}</span>{{ badge }}
      </Badge>
    </span>
    <span class="metric-value flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <span class="num metric-number font-bold leading-tight">{{ value }}</span>
      <span v-if="value !== '—'" class="metric-unit text-sm font-normal">{{ unit }}</span>
    </span>
    <span class="metric-foot flex min-w-0 flex-wrap items-center justify-between gap-1 text-xs font-normal">
      <span v-if="disabled">等待系统数据</span>
      <template v-else>
        <span v-if="badgeLabel && badge" class="metric-compact-rate">{{ badgeLabel }} {{ badge }}</span>
        <span :class="{ 'metric-rate-note': badgeLabel && badge }"><slot /></span>
        <span class="metric-action inline-flex shrink-0 items-center gap-0.5 font-medium">
          {{ action }} <ChevronRight data-icon="inline-end" aria-hidden="true" />
        </span>
      </template>
    </span>
  </Button>
</template>

<script setup>
import { ChevronRight } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import IconChip from './IconChip.vue'

defineProps({
  title: { type: String, required: true },
  caption: String,
  value: { type: [Number, String], required: true },
  unit: { type: String, required: true },
  hint: String,
  action: { type: String, required: true },
  badge: String,
  badgeLabel: String,
  icon: [Object, Function],
  tone: { type: String, default: 'neutral' },
  disabled: Boolean,
})
</script>

<style scoped>
.metric {
  container-type: inline-size;
  padding: 1.125rem 1.25rem;
  overflow-wrap: anywhere;
  background-image: radial-gradient(ellipse 7rem 6rem at 100% 0, var(--metric-tint, transparent), transparent);
}
.metric[data-tone="info"] { --metric-tint: var(--color-info-soft); }
.metric[data-tone="ok"] { --metric-tint: var(--color-ok-soft); }
.metric[data-tone="bad"] { --metric-tint: var(--color-bad-soft); }
.metric[data-tone="violet"] { --metric-tint: var(--color-violet-soft); }
.metric-icon, .metric-badge { border: 1px solid color-mix(in srgb, currentColor 14%, transparent); }
.metric-icon { border-radius: var(--radius-card); box-shadow: var(--shadow-card); }
.metric-value { margin-top: 0.5rem; }
.metric-number { font-size: 2rem; letter-spacing: -0.025em; }
.metric-caption, .metric-unit, .metric-action { color: var(--color-faint); }
.metric-foot { margin-top: auto; color: var(--color-muted); }
.metric-action :deep(svg) { width: 0.875rem; height: 0.875rem; }
.metric:is(:hover, :focus-visible):enabled .metric-action { color: var(--color-primary-dark); }
.metric-compact-rate { display: none; }

@container (max-width: 68rem) {
  .metric { padding: 1rem; }
}
@container (max-width: 13rem) {
  .metric-heading { gap: 0.5rem; }
  .metric-icon { width: 2.125rem; height: 2.125rem; }
  .metric-badge { padding-inline: 0.375rem; }
}
@container (max-width: 26rem) {
  .metric { gap: 0.375rem; padding: 0.75rem; }
}
@container (max-width: 11.5rem) {
  .metric-caption, .metric-badge, .metric-rate-note { display: none; }
  .metric-compact-rate { display: inline; }
  .metric-icon { width: 1.75rem; height: 1.75rem; border-radius: var(--radius-ctl); }
  .metric-number { font-size: 1.625rem; }
  .metric-unit { font-size: 0.75rem; }
  .metric-value { margin-top: 0; }
  .metric-foot { flex-direction: column; align-items: flex-start; flex-grow: 1; text-wrap: balance; }
  .metric-action { margin-top: auto; }
}
@container (max-width: 6rem) {
  .metric-heading { gap: 0.25rem; }
  .metric-title { font-size: 0.8125rem; }
  .metric-icon { width: 1.5rem; height: 1.5rem; }
}
</style>
