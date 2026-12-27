<template>
  <div ref="frame" class="flex min-w-0 flex-auto flex-col gap-3">
    <div
      v-if="$slots.toolbar"
      class="table-toolbar"
      :class="!embedded && 'rounded-xl border border-border bg-card px-3 py-2.5 sm:px-4'"
    >
      <slot name="toolbar" />
    </div>
    <Alert v-if="error && !loading" variant="destructive">
      <AlertTitle>{{ label }}加载失败</AlertTitle>
      <AlertDescription class="break-words">{{ error }}</AlertDescription>
      <Button variant="outline" class="mt-2 w-fit" @click="$emit('retry')">重试</Button>
    </Alert>
    <Card v-else class="flex-auto gap-0 overflow-clip py-0">
      <div v-if="loading" class="muted my-auto py-8 text-center text-sm" role="status">
        正在加载{{ label }}…
      </div>
      <div v-else-if="empty" class="my-auto" role="status">
        <slot name="empty"><EmptyState /></slot>
      </div>
      <template v-else>
        <div v-if="$slots.mobile" class="table-scroll table-mobile h-48 grow scroll-pt-14 px-3 sm:hidden">
          <slot name="mobile" />
        </div>
        <Table
          class="data-table border-separate border-spacing-0" :class="tableClass" :aria-label="label"
          :container-class="['h-48 grow scroll-pt-14', { 'hidden sm:block': $slots.mobile }]"
        >
          <slot />
        </Table>
      </template>
      <!-- 分页与表头共用一个外框，表体滚动或翻页加载时保留分页焦点。 -->
      <div v-if="$slots.pagination && !error" class="border-t border-border bg-[var(--table-head)] px-3 py-2 empty:hidden sm:px-4">
        <slot name="pagination" />
      </div>
    </Card>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import EmptyState from './EmptyState.vue'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Table } from '@/components/ui/table'

defineProps({
  label: { type: String, required: true },
  embedded: Boolean,
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  empty: { type: Boolean, default: false },
  tableClass: { type: String, default: '' },
})
defineEmits(['retry'])

const frame = ref(null)
function scrollToTop() {
  for (const pane of frame.value.querySelectorAll('.table-scroll')) pane.scrollTop = 0
}
defineExpose({ scrollToTop })
</script>
