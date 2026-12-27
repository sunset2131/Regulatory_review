<script setup>
import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });
const props = defineProps({
  containerClass: { type: [String, Array, Object], default: "" },
  class: {
    type: [String, Object, Array],
    required: false,
    skipCheck: true,
  },
});
</script>

<template>
  <div data-slot="table-container" :class="cn('table-scroll relative w-full', containerClass)">
    <table
      v-bind="$attrs"
      data-slot="table"
      :class="cn('w-full caption-bottom text-sm', props.class)"
    >
      <slot />
    </table>
  </div>
</template>
