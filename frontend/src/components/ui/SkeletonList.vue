<template>
  <div class="flex flex-col gap-2 p-4" role="status">
    <p class="text-sm text-[color:var(--color-muted)]">正在加载…</p>
    <Skeleton
      v-for="n in rows"
      :key="n"
      :style="{ height }"
      aria-hidden="true"
    />
  </div>
</template>

<script setup>
import { Skeleton } from '@/components/ui/skeleton'

defineProps({
  rows: { type: Number, default: 4 },
  height: { type: String, default: '3rem' },
})
</script>
