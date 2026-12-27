<script setup>
import { cn } from "@/lib/utils";
import { Primitive } from "reka-ui";
import { buttonVariants } from ".";
import { useControlRef } from "../controlRef";

const props = defineProps({
  variant: { type: String, default: "default" },
  size: { type: String, default: "default" },
  type: { type: String, default: undefined },
  class: {
    type: [String, Object, Array],
    required: false,
    skipCheck: true,
  },
  asChild: { type: Boolean, required: false },
  as: { type: [String, Object, Function], required: false, default: "button" },
});
const { control, methods } = useControlRef();
defineExpose(methods);
</script>

<template>
  <Primitive
    ref="control"
    :type="type ?? (as === 'button' && !asChild ? 'button' : undefined)"
    data-slot="button"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :class="cn(buttonVariants({ variant, size }), props.class)"
  >
    <slot />
  </Primitive>
</template>
