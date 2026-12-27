<template>
  <ul class="divide-hair" aria-label="各域最新有效审核">
    <li v-for="run in runs" :key="run.review_domain" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <span class="font-medium">{{ reviewDomainLabel(run.review_domain) }}</span>
        <span class="muted num text-xs">{{ roundLabel(run) }}</span>
        <StatusBadge :status="run.status" />
        <span v-if="run.review_type === 'force_pass'" class="muted text-xs">人工确认</span>
      </div>
      <span class="num text-xs">原始未通过 {{ run.failed ?? '未知' }}<template v-if="run.total != null"> / {{ run.total }}</template></span>
      <span class="run-score num text-xs">均分 {{ formatScore(run.average_score) }}</span>
      <span class="muted num text-xs">{{ formatFullDate(run.created_at) }}</span>
      <Button
        v-if="run.run_id" variant="outline" size="sm" class="ml-auto"
        :data-progress-id="systemId" data-action="report" :data-domain="run.review_domain"
        :aria-label="reviewDomainLabel(run.review_domain) + ' ' + roundLabel(run) + ' 查看报告'"
        @click="$emit('report', run)"
      >查看报告</Button>
    </li>
  </ul>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import StatusBadge from '../ui/StatusBadge.vue'
import { formatFullDate, formatScore, reviewDomainLabel } from '../../lib/format'
import { roundLabel } from './milestoneData'

defineProps({ runs: { type: Array, required: true }, systemId: { type: Number, required: true } })
defineEmits(['report'])
</script>

<style scoped>
.current-runs { container-type: inline-size; }
.current-runs > li {
  display: grid;
  grid-template-columns: minmax(15rem, 1.5fr) minmax(9rem, 1fr) minmax(6.5rem, .8fr) minmax(9rem, 1fr) 5.75rem;
  padding: .75rem 1rem;
}
@container (max-width: 53rem) {
  .current-runs > li { grid-template-columns: minmax(0, 1fr) auto; column-gap: .75rem; row-gap: .5rem; }
  .current-runs > li > div { grid-column: 1 / -1; }
  .current-runs .run-score { justify-self: end; }
}
@container (max-width: 16rem) {
  .current-runs > li { grid-template-columns: minmax(0, 1fr); }
  .current-runs .run-score { justify-self: start; }
  .current-runs > li > button { margin-left: 0; }
}
</style>
