<script setup>
import { MoreHorizontalIcon } from "lucide-vue-next";
import { reactiveOmit } from "@vueuse/core";
import { cn } from "@/lib/utils";
import { PaginationEllipsis } from "reka-ui";

const props = defineProps({
  asChild: { type: Boolean, required: false },
  as: { type: [String, Object, Function], required: false },
  class: {
    type: [String, Object, Array],
    required: false,
  },
});

const delegatedProps = reactiveOmit(props, "class");
</script>

<template>
  <PaginationEllipsis
    data-slot="pagination-ellipsis"
    v-bind="delegatedProps"
    :class="
      cn(
        'size-9 [&_svg:not([class*=size-])]:size-4 flex items-center justify-center',
        props.class,
      )
    "
  >
    <slot>
      <MoreHorizontalIcon />
      <span class="sr-only">More pages</span>
    </slot>
  </PaginationEllipsis>
</template>
