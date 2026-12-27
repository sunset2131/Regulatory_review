<template>
  <InputGroup class="bg-background">
    <InputGroupInput
      ref="input"
      v-model="query"
      v-bind="$attrs"
      :type="clearLabel ? 'text' : 'search'"
      :aria-label="label"
      :disabled="disabled"
    />
    <InputGroupAddon aria-hidden="true">
      <Search />
    </InputGroupAddon>
    <InputGroupAddon v-if="clearLabel && query" align="inline-end">
      <InputGroupButton size="icon-sm" :aria-label="clearLabel" :disabled="disabled" @click="clear">
        <X aria-hidden="true" />
      </InputGroupButton>
    </InputGroupAddon>
  </InputGroup>
</template>

<script setup>
import { ref } from 'vue'
import { Search, X } from 'lucide-vue-next'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'

defineOptions({ inheritAttrs: false })
defineProps({
  label: { type: String, required: true },
  clearLabel: String,
  disabled: Boolean,
})
const input = ref(null)
const query = defineModel({ type: String, required: true })
function focus(options) {
  input.value?.focus(options)
}
function clear() {
  query.value = ''
  focus()
}
defineExpose({ focus, element: () => input.value?.element() })
</script>
