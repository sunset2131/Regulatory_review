<template>
  <Pagination
    :page="page"
    :total="total"
    :items-per-page="pageSize"
    :disabled="disabled || loading"
    @update:page="goTo"
    :aria-label="label"
    class="muted flex flex-wrap items-center justify-between gap-2 text-sm"
  >
    <span aria-live="polite" class="num">
      <template v-if="!loading">
        <template v-if="pageCount">第 {{ page }} / {{ pageCount }} 页 · </template>共 {{ total }} {{ unit }}
      </template>
    </span>
    <div class="flex flex-wrap items-center gap-2">
      <label v-if="!fixedSize" class="flex items-center gap-1">
        每页
        <NativeSelect
          aria-label="每页条数"
          :model-value="pageSize"
          :disabled="disabled"
          @update:model-value="$emit('update:pageSize', Number($event))"
        >
          <NativeSelectOption v-for="size in [10, 20, 50, 100]" :key="size" :value="size">{{ size }}</NativeSelectOption>
        </NativeSelect>
      </label>
      <div
        class="flex gap-2"
        @keydown.home.prevent="goTo(1)"
        @keydown.end.prevent="goTo(pageCount)"
      >
        <!-- 翻页加载和到达首末页时保留键盘焦点，goTo 同时拦截不可用操作。 -->
        <Button
          type="button"
          variant="outline"
          :disabled="disabled"
          :aria-disabled="disabled || loading || page <= 1"
          @click="goTo(page - 1)"
        >上一页</Button>
        <Button
          type="button"
          variant="outline"
          :disabled="disabled"
          :aria-disabled="disabled || loading || page >= pageCount"
          @click="goTo(page + 1)"
        >下一页</Button>
      </div>
    </div>
  </Pagination>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Pagination } from '@/components/ui/pagination'
import { computed } from 'vue'

const props = defineProps({
  page: { type: Number, required: true },
  pageSize: { type: Number, required: true },
  total: { type: Number, required: true },
  unit: { type: String, default: '条' },
  label: { type: String, default: '分页' },
  fixedSize: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:page', 'update:pageSize'])
const pageCount = computed(() => Math.ceil(props.total / props.pageSize))

function goTo(next) {
  if (props.disabled || props.loading || next < 1 || next > pageCount.value || next === props.page) return
  emit('update:page', next)
}
</script>
