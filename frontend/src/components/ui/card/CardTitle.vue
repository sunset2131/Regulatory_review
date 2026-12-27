<script setup>
import { cn } from "@/lib/utils";

const props = defineProps({
  class: {
    type: [String, Object, Array],
    required: false,
    skipCheck: true,
  },
});
</script>

<template>
  <h2
    data-slot="card-title"
    :class="
      cn(
        'text-base leading-normal font-semibold group-data-[size=sm]/card:text-sm',
        props.class,
      )
    "
  >
    <slot />
  </h2>
</template>
