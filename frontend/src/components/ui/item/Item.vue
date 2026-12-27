<script setup>
import { cn } from "@/lib/utils";
import { Primitive } from "reka-ui";
import { itemVariants } from ".";

const props = defineProps({
  asChild: { type: Boolean, required: false },
  as: { type: [String, Object, Function], required: false, default: "div" },
  class: {
    type: [String, Object, Array],
    required: false,
  },
  variant: { type: null, required: false, default: "default" },
  size: { type: null, required: false, default: "default" },
});
</script>

<template>
  <Primitive
    data-slot="item"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :class="cn(itemVariants({ variant, size }), props.class)"
  >
    <slot />
  </Primitive>
</template>
