<template>
  <span v-if="!run" class="text-muted-foreground" title="暂无记录"><span aria-hidden="true">—</span><span class="sr-only">暂无记录</span></span>
  <StatusBadge v-else-if="!run.run_id" status="" />
  <Button
    v-else variant="ghost" size="block" class="domain-report w-full items-center gap-0.5 px-1 py-1"
    :data-progress-id="rowId" data-action="cell" :data-domain="run.review_domain"
    :aria-label="[name, reviewDomainLabel(run.review_domain), roundLabel(run), conclusion, '查看报告'].join(' ')"
    :title="[roundLabel(run), '均分 ' + formatScore(run.average_score), formatFullDate(run.created_at), '查看报告'].join(' · ')"
    @click="$emit('report', run)"
  >
    <Badge v-if="manual" variant="ok" class="px-1">{{ conclusion }}</Badge>
    <Badge v-else-if="run.status === 'failed' && run.failed > 0" variant="bad">
      <CircleX data-icon="inline-start" aria-hidden="true" />{{ conclusion }}
    </Badge>
    <StatusBadge v-else :status="run.status" />
    <span class="num text-xs text-muted-foreground">{{ roundLabel(run) }}</span>
  </Button>
</template>

<script setup>
import { computed } from 'vue'
import { CircleX } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import StatusBadge from '../ui/StatusBadge.vue'
import { formatFullDate, formatScore, reviewDomainLabel, statusMeta } from '../../lib/format'
import { roundLabel } from './milestoneData'

const props = defineProps({
  rowId: { type: Number, required: true },
  name: { type: String, required: true },
  run: { type: Object, default: null },
})
defineEmits(['report'])

const manual = computed(() => props.run?.review_type === 'force_pass' && props.run.status === 'passed')
const conclusion = computed(() => {
  if (manual.value) return '人工确认通过'
  if (props.run.status === 'failed' && props.run.failed > 0) return props.run.failed + ' 项未过'
  return statusMeta(props.run.status).text
})
</script>

<style scoped>
.domain-report { align-items: center; text-align: center; }
.domain-report :deep([data-slot="badge"]) { max-width: 100%; white-space: normal; }
</style>
