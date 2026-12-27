<script setup>
import { useControlRef } from "../controlRef";
import { cn } from "@/lib/utils";
import { Input } from '@/components/ui/input';

const props = defineProps({
  class: {
    type: [String, Object, Array],
    required: false,
  },
});
const { control, methods } = useControlRef();
defineExpose(methods);
</script>

<template>
  <Input
    ref="control"
    data-slot="input-group-control"
    :class="
      cn(
        'min-h-0 h-full rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 flex-1',
        props.class,
      )
    "
  />
</template>
