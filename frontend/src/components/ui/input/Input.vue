<script setup>
import { useControlRef } from "../controlRef";
import { cn } from "@/lib/utils";

const props = defineProps({
  defaultValue: { type: [String, Number], required: false },
  class: {
    type: [String, Object, Array],
    required: false,
  },
});

const modelValue = defineModel({ type: [String, Number] });
const { control, methods } = useControlRef();
defineExpose(methods);
if (modelValue.value === undefined && props.defaultValue !== undefined) {
  modelValue.value = props.defaultValue;
}
</script>

<template>
  <input
    ref="control"
    v-model="modelValue"
    data-slot="input"
    :class="
      cn(
        'block w-full min-w-0 rounded-md border border-input bg-background text-foreground px-3 text-sm placeholder:text-muted-foreground enabled:hover:border-[var(--color-muted)] focus:border-ring aria-invalid:border-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground min-h-9 py-1.5 file:border-0 file:text-foreground file:text-sm',
        props.class,
      )
    "
  />
</template>
