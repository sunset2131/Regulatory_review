<template>
  <ToggleGroup
    type="single"
    orientation="horizontal"
    roving-focus
    loop
    :spacing="1"
    :size="size"
    :aria-label="label"
    :disabled="disabled"
    :model-value="selected"
    class="segmented max-w-full flex-wrap gap-0.5 border border-transparent bg-muted p-0.5"
    @update:model-value="choose"
  >
    <ToggleGroupItem
      v-for="(option, index) in options"
      :key="option.value"
      :value="String(index)"
      :disabled="option.disabled"
      class="flex-auto px-2.5 text-muted-foreground"
    >
      <slot :option="option">
        {{ option.label }}
        <span v-if="option.count != null" class="num text-xs">({{ option.count }})</span>
      </slot>
    </ToggleGroupItem>
  </ToggleGroup>
</template>

<script setup>
import { computed } from 'vue'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const props = defineProps({
  label: { type: String, required: true },
  options: { type: Array, required: true },
  modelValue: { type: [Boolean, Number, String], required: true },
  disabled: Boolean,
  size: { type: String, default: 'sm' },
})
const emit = defineEmits(['update:modelValue'])

// 空字符串和 false 都可能是合法的业务值。重复点击当前选项不会清空筛选。
const selected = computed(() => String(props.options.findIndex(item => item.value === props.modelValue)))
function choose(key) {
  const option = props.options.find((_, index) => String(index) === key)
  if (props.disabled || !option || option.disabled || option.value === props.modelValue) return
  emit('update:modelValue', option.value)
}
</script>
