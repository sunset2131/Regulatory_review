<template>
  <div v-if="modes.length && (label || modes.length > 1)" class="reader-modes flex flex-wrap gap-1" role="group" aria-label="阅读方式">
    <Button
      v-for="option in modes"
      :key="option.key"
      type="button"
      :variant="option.key === mode ? 'default' : 'secondary'" :size="label ? 'sm' : 'default'"
      :class="label ? 'px-2' : 'max-md:px-2'"
      :aria-label="label ? option.label + '：' + label : option.label"
      :title="option.hint"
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
  { key: 'native', label: '预览原文件', hint: '按原文件的版式查看，方便核对图表和签章' },
  { key: 'markdown', label: '渲染 Markdown', hint: '将提取的正文重新排版，方便阅读和搜索' },
  { key: 'comparison', label: '对比两轮', hint: '对照本轮和复审基准轮次，查看正文有哪些改动' },
].filter(option => props[option.key]))
</script>

<style scoped>
@media (max-width: 40rem), (pointer: coarse) {
  .reader-modes [data-slot="button"] { min-height: 44px; }
}
</style>
