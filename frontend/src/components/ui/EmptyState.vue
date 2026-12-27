<template>
  <Empty class="px-4 py-8">
    <EmptyHeader>
      <EmptyMedia v-if="icon" variant="icon"><component :is="icon" aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ title }}</EmptyTitle>
      <EmptyDescription v-if="hint">{{ hint }}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent v-if="$slots.default"><slot /></EmptyContent>
  </Empty>
</template>

<script setup>
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'

defineProps({
  icon: { type: [Object, Function], default: null },
  title: { type: String, default: '暂无数据' },
  hint: { type: String, default: '' },
})
</script>
