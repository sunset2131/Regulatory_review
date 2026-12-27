<script setup>
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    required: false,
  },
});
</script>

<template>
  <div
    data-slot="item-header"
    :class="
      cn('gap-2 flex basis-full items-center justify-between', props.class)
    "
  >
    <slot />
  </div>
</template>
