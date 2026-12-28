<template>
  <div class="checks rounded-lg border border-border">
    <section v-for="group in visible" :key="group.status" class="check-group">
      <h5 class="px-3 pt-3">
        <Badge :variant="tones[group.status]" class="num rounded-full">
          <component :is="icons[group.status]" aria-hidden="true" />
          {{ group.label }}（{{ group.items.length }}）
        </Badge>
      </h5>
      <ul class="min-w-0 divide-y divide-border">
        <li v-for="(item, index) in group.items" :key="item.review_item_id ?? index"
          class="min-w-0 rounded-md px-3 py-2 [overflow-wrap:anywhere] hover:bg-muted focus-within:bg-muted"
        >
          <Button
            variant="ghost" size="sm" class="h-auto min-h-8 max-w-full whitespace-normal px-0 text-left max-sm:min-h-11"
            :title="'在报告中查看' + item.item_name" @click="$emit('select', item)"
          >
            <span class="min-w-0 font-medium text-accent-foreground">{{ item.item_name }}</span>
            <ArrowUpRight class="text-primary" data-icon="inline-end" aria-hidden="true" />
          </Button>
          <p v-if="item.reason" class="whitespace-pre-line pb-1 text-sm leading-6 text-secondary-foreground">{{ item.reason }}</p>
          <dl v-for="row in missingFieldRows(item)" :key="row.label" class="flex flex-wrap items-baseline gap-x-2 pb-1 text-xs leading-5">
            <dt class="muted">{{ row.label }}</dt>
            <dd class="min-w-0">{{ row.names.join('、') }}</dd>
          </dl>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { ArrowUpRight, CircleAlert, CircleCheck, CircleX } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { missingFieldRows } from './milestoneData'

const props = defineProps({ groups: { type: Array, required: true } })
defineEmits(['select'])
const visible = computed(() => props.groups.filter(group => group.items.length))
const icons = { failed: CircleX, warning: CircleAlert, passed: CircleCheck }
const tones = { failed: 'bad', warning: 'warn', passed: 'ok' }
</script>

<style scoped>
.checks { container-type: inline-size; }
.check-group + .check-group { border-top: 1px solid var(--color-hair); }
@container (min-width: 38rem) {
  .check-group { display: grid; grid-template-columns: 10rem minmax(0, 1fr); }
}
</style>
