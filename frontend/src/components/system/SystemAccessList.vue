<script setup>
import { ArrowUpRight, Boxes, SearchX } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Item, ItemGroup } from '@/components/ui/item'
import EmptyState from '@/components/ui/EmptyState.vue'
import IconChip from '@/components/ui/IconChip.vue'

defineProps({
  systems: { type: Array, required: true },
  selectable: Boolean,
  selected: { type: Array, default: () => [] },
  disabled: Boolean,
  empty: { type: String, default: '没有匹配的系统' },
})
defineEmits(['select', 'open'])
</script>

<template>
  <ItemGroup class="system-access-list min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-border"
    :aria-label="selectable ? '可授权系统' : '关联系统'">
    <Item v-for="system in systems" :key="system.id" role="listitem" size="sm"
      :as="selectable ? 'label' : 'div'" class="system-access-entry"
      :data-selected="selectable && selected.includes(system.id)">
      <Checkbox v-if="selectable" :model-value="selected.includes(system.id)" :disabled="disabled"
        :aria-label="system.name" @update:model-value="$emit('select', system.id, $event)" />
      <IconChip v-else :icon="Boxes" size="sm" />
      <span class="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{{ system.display_name || system.name }}</span>
      <span v-if="selectable" class="flex max-w-[40%] flex-wrap items-center justify-end gap-x-2 text-xs text-muted-foreground">
        <span class="break-all">{{ system.owner }}</span>
        <span class="num">#{{ system.id }}</span>
      </span>
      <Button v-else variant="outline" size="sm" :disabled="disabled" @click="$emit('open', system.id)">
        查看系统<ArrowUpRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    </Item>
    <EmptyState v-if="!systems.length" :icon="SearchX" :title="empty" />
  </ItemGroup>
</template>

<style scoped>
.system-access-list {
  gap: 0;
  max-height: clamp(11rem, 38dvh, 24rem);
}
.system-access-entry {
  flex-wrap: nowrap;
  min-height: 3rem;
  border: 0;
  border-radius: 0;
  transition: background-color 140ms ease;
}
.system-access-entry + .system-access-entry { border-top: 1px solid var(--color-hair); }
label.system-access-entry { cursor: pointer; }
.system-access-entry:hover { background: var(--color-canvas); }
.system-access-entry[data-selected="true"] {
  background: var(--color-primary-soft);
  color: var(--color-primary-active);
  box-shadow: inset 3px 0 var(--color-primary);
}
</style>
