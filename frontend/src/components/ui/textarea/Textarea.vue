<script setup>
import { useControlRef } from "../controlRef";
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    required: false,
  },
  defaultValue: { type: [String, Number], required: false },
});

const modelValue = defineModel({ type: [String, Number] });
const { control, methods } = useControlRef();
defineExpose(methods);
if (modelValue.value === undefined && props.defaultValue !== undefined) {
  modelValue.value = props.defaultValue;
}
</script>

<template>
  <textarea
    ref="control"
    v-model="modelValue"
    data-slot="textarea"
    :class="
      cn(
        'block w-full min-w-0 rounded-md border border-input bg-background text-foreground px-3 text-sm placeholder:text-muted-foreground enabled:hover:border-[var(--color-muted)] focus:border-ring aria-invalid:border-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground min-h-20 py-2 leading-6',
        props.class,
      )
    "
  />
</template>
