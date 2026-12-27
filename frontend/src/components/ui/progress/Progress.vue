<script setup>
import { computed } from 'vue';
import { reactiveOmit } from "@vueuse/core";
import { cn } from "@/lib/utils";
import { ProgressIndicator, ProgressRoot } from "reka-ui";

const props = defineProps({
  modelValue: { type: [Number, null], required: false, default: 0 },
  max: { type: Number, required: false },
  getValueLabel: { type: Function, required: false },
  getValueText: { type: Function, required: false },
  asChild: { type: Boolean, required: false },
  as: { type: [String, Object, Function], required: false },
  class: {
    type: [String, Object, Array],
    required: false,
  },
});

const delegatedProps = reactiveOmit(props, "class");
const percent = computed(() => {
  const max = props.max > 0 ? props.max : 100;
  return Math.max(0, Math.min(100, (props.modelValue ?? 0) * 100 / max));
});
</script>

<template>
  <ProgressRoot
    data-slot="progress"
    v-bind="delegatedProps"
    :class="
      cn(
        'bg-muted h-1.5 rounded-full relative flex w-full items-center overflow-x-hidden',
        props.class,
      )
    "
  >
    <ProgressIndicator
      data-slot="progress-indicator"
      class="bg-primary size-full flex-1"
      :style="`transform: translateX(-${100 - percent}%);`"
    />
  </ProgressRoot>
</template>
