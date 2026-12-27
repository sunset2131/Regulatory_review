<template>
  <div v-if="modes.length && (label || modes.length > 1)" class="reader-modes flex flex-wrap gap-1" role="group" aria-label="阅读格式">
    <Button
      v-for="option in modes"
      :key="option.key"
      type="button"
      :variant="option.key === mode ? 'default' : 'secondary'" :size="label ? 'sm' : 'default'"
      :aria-label="label ? option.action + '：' + label : option.label"
      :aria-pressed="option.key === mode"
      :aria-busy="option.key === 'native' && busy || undefined"
      @click="emit('choose', option.key)"
    >{{ option.label }}</Button>
  </div>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import { computed } from 'vue'
const props = defineProps({
  native: Boolean, markdown: Boolean, comparison: Boolean,
  mode: String, busy: Boolean, label: String,
})
const emit = defineEmits(['choose'])
const modes = computed(() => [
  { key: 'native', label: '原件', action: '原生格式展示' },
  { key: 'markdown', label: 'Markdown', action: 'md 格式展示' },
  { key: 'comparison', label: '对比', action: '对比材料' },
].filter(option => props[option.key]))
</script>

<style scoped>
@media (max-width: 40rem), (pointer: coarse) {
  .reader-modes [data-slot="button"] { min-height: 44px; }
}
</style>
