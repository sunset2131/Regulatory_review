<script setup>
import { reactiveOmit } from "@vueuse/core";
import { cn } from "@/lib/utils";
import { Primitive } from "reka-ui";
import { badgeVariants } from ".";

const props = defineProps({
  asChild: { type: Boolean, required: false },
  as: { type: [String, Object, Function], default: "span" },
  variant: { type: String, default: "default" },
  class: {
    type: [String, Object, Array],
    required: false,
    skipCheck: true,
  },
});

const delegatedProps = reactiveOmit(props, "class", "variant");
</script>

<template>
  <Primitive
    data-slot="badge"
    :data-variant="variant"
    :class="cn(badgeVariants({ variant }), props.class)"
    v-bind="delegatedProps"
  >
    <slot />
  </Primitive>
</template>
