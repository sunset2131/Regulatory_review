<script setup>
import { ChevronDownIcon } from "lucide-vue-next";
import { useControlRef } from "../controlRef";
import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });

const props = defineProps({
  class: {
    type: [String, Object, Array],
    required: false,
  },
  size: { type: String, required: false },
});

const modelValue = defineModel();
const { control, methods } = useControlRef();
defineExpose(methods);
</script>

<template>
  <div
    :class="
      cn(
        'group/native-select relative w-fit has-[select:disabled]:opacity-50',
        props.class,
      )
    "
    data-slot="native-select-wrapper"
    :data-size="props.size ?? 'default'"
  >
    <select
      ref="control"
      v-bind="$attrs"
      v-model="modelValue"
      data-slot="native-select"
      class="border-input placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 aria-invalid:border-destructive h-9 w-full min-w-0 appearance-none rounded-md border bg-background text-foreground enabled:hover:border-[var(--color-muted)] py-1 pr-8 pl-2.5 text-sm shadow-xs select-none focus-visible:ring-3 aria-invalid:ring-3 data-[size=sm]:h-8 outline-none disabled:pointer-events-none disabled:cursor-not-allowed"
      :data-size="props.size ?? 'default'"
    >
      <slot />
    </select>
    <ChevronDownIcon
      class="text-muted-foreground top-1/2 right-2.5 size-4 -translate-y-1/2 pointer-events-none absolute select-none"
      aria-hidden="true"
      data-slot="native-select-icon"
    />
  </div>
</template>
