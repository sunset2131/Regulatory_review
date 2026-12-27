<template>
  <Badge :variant="meta.tone" :class="fixed ? 'min-w-[4.85rem]' : ''">
    <component :is="icon" v-if="icon" data-icon="inline-start" :stroke-width="2.4" aria-hidden="true" />
    <span>{{ meta.text }}</span>
  </Badge>
</template>

<script setup>
import { computed } from 'vue'
import { CircleAlert, CircleCheck, CircleX, Clock3 } from 'lucide-vue-next'
import { levelMeta, priorityMeta, statusMeta } from '../../lib/format'
import { Badge } from '@/components/ui/badge'

const props = defineProps({
  status: { type: String, default: '' },
  kind: { type: String, default: '' }, // level | priority
  value: { type: String, default: '' },
  fixed: { type: Boolean, default: false },
})

const meta = computed(() => {
  if (props.kind === 'level') return levelMeta(props.value)
  if (props.kind === 'priority') return priorityMeta(props.value)
  return statusMeta(props.value || props.status)
})

const icon = computed(() => {
  const key = props.value || props.status
  if (key === 'passed' || key === 'succeeded') return CircleCheck
  if (key === 'failed') return CircleX
  if (key === 'warning') return CircleAlert
  if (['running', 'reviewing', 'queued'].includes(key)) return Clock3
  return null
})
</script>
