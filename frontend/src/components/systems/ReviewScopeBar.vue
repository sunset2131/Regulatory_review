<template>
  <Card class="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 overflow-visible px-3.5 py-2.5 sm:px-4 sm:py-3">
    <div class="flex min-w-0 flex-wrap items-center gap-2.5">
      <template v-if="hasChoices">
        <span class="label shrink-0">查看范围</span>
        <!-- 历史单轮中再次选择同域，回到该域最新轮次。单选组的取消事件仍指向当前范围。 -->
        <ToggleGroup
          type="single"
          orientation="horizontal"
          roving-focus
          loop
          :spacing="1"
          size="sm"
          aria-label="查看范围"
          :model-value="scope"
          class="segmented max-w-full flex-wrap gap-0.5 border border-transparent bg-muted p-0.5"
          @update:model-value="$emit('select', $event ?? scope)"
        >
          <ToggleGroupItem
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            class="flex-auto px-3 text-muted-foreground"
          >
            {{ option.label }}
          </ToggleGroupItem>
        </ToggleGroup>
      </template>

      <Badge v-if="!aggregate" variant="info" class="max-w-full whitespace-normal">
        <History data-icon="inline-start" aria-hidden="true" />
        {{ roundLabel || '历史单轮快照' }}
      </Badge>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <span v-if="loading" role="status" class="text-xs text-muted-foreground">统计更新中…</span>
      <Button v-if="!aggregate" variant="secondary" size="sm" @click="$emit('aggregate')">
        <Layers data-icon="inline-start" aria-hidden="true" />
        {{ hasChoices ? '回到全部域汇总' : '回到最新一轮汇总' }}
      </Button>
    </div>
  </Card>
</template>

<script setup>
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Button } from '@/components/ui/button'
import { computed } from 'vue'
import { History, Layers } from 'lucide-vue-next'

const props = defineProps({
  scope: { type: String, default: 'all' },
  // 只列系统实际存在的材料域（多于一个时才含「全部域」）。
  options: { type: Array, default: () => [] },
  aggregate: { type: Boolean, default: true },
  roundLabel: { type: String, default: '' },
  loading: { type: Boolean, default: false },
})

defineEmits(['select', 'aggregate'])

const hasChoices = computed(() => props.options.length > 1)
</script>
