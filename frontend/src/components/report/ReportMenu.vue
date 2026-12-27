<template>
  <div>
    <ActionMenu ref="menu" label="下载报告" content-class="w-48" :disabled="disabled">
      <template #trigger>
        <Button variant="outline" size="sm" class="max-sm:size-11 max-sm:px-0" :disabled="disabled" aria-label="下载报告">
          <Download data-icon="inline-start" aria-hidden="true" />
          <span class="hidden sm:inline">下载报告</span>
          <ChevronDown data-icon="inline-end" class="hidden sm:block" aria-hidden="true" />
        </Button>
      </template>
      <DropdownMenuItem
        v-for="item in formats"
        :key="item.format"
        :disabled="downloading[item.format]"
        @select.prevent="choose(item.format)"
      >
        <component :is="item.icon" :class="item.color" aria-hidden="true" />
        {{ downloading[item.format] ? item.label + ' 生成中…' : '导出 ' + item.label + ' 报告' }}
      </DropdownMenuItem>
    </ActionMenu>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'
import { ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import ActionMenu from '../layout/ActionMenu.vue'

const props = defineProps({
  disabled: { type: Boolean, default: false },
  downloading: { type: Object, default: () => ({ pdf: false, xlsx: false }) },
  contextKey: { type: [String, Number], default: '' },
})

const emit = defineEmits(['download'])
const menu = ref(null)
const formats = [
  { format: 'pdf', label: 'PDF', icon: FileText, color: 'text-destructive' },
  { format: 'xlsx', label: 'XLSX', icon: FileSpreadsheet, color: 'text-success' },
]

function choose(format) {
  if (props.disabled || props.downloading[format]) return
  menu.value?.close()
  emit('download', format)
}

watch(() => props.contextKey, () => menu.value?.close())
</script>
