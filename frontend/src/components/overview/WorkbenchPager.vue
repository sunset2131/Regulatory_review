<template>
  <Pagination
    v-if="list.count > 1"
    :page="list.page"
    :total="list.ordered.length"
    :items-per-page="list.size"
    :aria-label="label"
    class="mx-0 w-fit items-center gap-1"
    @update:page="emit('turn', $event)"
  >
    <Button variant="ghost" size="icon-sm" aria-label="上一页" :aria-disabled="list.page <= 1" @click="list.page > 1 && emit('turn', list.page - 1)">
      <ChevronLeft aria-hidden="true" />
    </Button>
    <span class="num whitespace-nowrap text-xs text-muted-foreground" aria-live="polite">{{ list.page }} / {{ list.count }}</span>
    <Button variant="ghost" size="icon-sm" aria-label="下一页" :aria-disabled="list.page >= list.count" @click="list.page < list.count && emit('turn', list.page + 1)">
      <ChevronRight aria-hidden="true" />
    </Button>
  </Pagination>
</template>

<script setup>
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'

defineProps({ list: { type: Object, required: true }, label: { type: String, required: true } })
const emit = defineEmits(['turn'])
</script>
