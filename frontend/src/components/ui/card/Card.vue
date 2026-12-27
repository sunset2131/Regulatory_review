<script setup>
import { cn } from "@/lib/utils";

const props = defineProps({
  as: { type: String, default: "div" },
  class: {
    type: [String, Object, Array],
    required: false,
    skipCheck: true,
  },
  size: { type: String, required: false, default: "default" },
});
</script>

<template>
  <component
    :is="as"
    data-slot="card"
    :data-size="size"
    :class="
      cn(
        'bg-card text-card-foreground gap-5 overflow-hidden rounded-xl border border-border py-5 text-sm shadow-[var(--shadow-card)] has-[>img:first-child]:pt-0 data-[size=sm]:gap-4 data-[size=sm]:py-4 group/card flex min-w-0 flex-col',
        props.class,
      )
    "
  >
    <slot />
  </component>
</template>
