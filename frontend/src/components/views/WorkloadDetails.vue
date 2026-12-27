<template>
  <div class="min-w-0">
    <h2 class="border-b border-border bg-muted/40 px-4 py-3 text-sm font-medium text-foreground">{{ title }} · {{ count }} 项</h2>
    <p class="px-4 py-2 text-xs text-muted-foreground sm:hidden">左右滑动查看完整表格。</p>
    <slot />
  </div>
</template>

<script setup>
defineProps({
  count: { type: Number, required: true },
  title: { type: String, required: true },
})
</script>
