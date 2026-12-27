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
    data-slot="item-content"
    :class="
      cn(
        'gap-1 group-data-[size=xs]/item:gap-0 flex flex-1 flex-col [&+[data-slot=item-content]]:flex-none',
        props.class,
      )
    "
  >
    <slot />
  </div>
</template>
