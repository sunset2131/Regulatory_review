<template>
  <AppModal :model-value="open" width="xl" title="检查结果" :subtitle="subtitle" @update:model-value="close">
    <div v-if="item" class="flex min-w-0 flex-col gap-3 text-sm [overflow-wrap:anywhere]">
      <div class="flex flex-wrap items-center gap-2">
        <StatusBadge :status="item.review_status || ((item.pass ?? item.passed) ? 'passed' : 'failed')" />
        <Badge variant="outline" class="num font-semibold">得分 {{ item.score ?? '—' }}</Badge>
        <span v-if="item.inherited_from_run_no" class="text-xs text-muted-foreground">沿用第 {{ item.inherited_from_run_no }} 轮，未重新审核</span>
      </div>
      <p class="whitespace-pre-wrap leading-6">{{ item.reason || '暂无审核说明。' }}</p>
      <CheckResultDetails :item="item" class="rounded-xl border" />
      <h3 class="font-semibold">提取字段 · {{ entries.filter(field => field.found).length }} / {{ entries.length }} 命中</h3>
    </div>
    <Empty v-if="!entries.length" class="mt-2 bg-muted p-4">
      <EmptyDescription>该检查项没有提取到明确字段。</EmptyDescription>
    </Empty>
    <Card v-else as="ul" class="mt-2 gap-0 divide-y divide-border py-0 shadow-none">
      <li v-for="field in entries" :key="field.name" class="px-4 py-3 [overflow-wrap:anywhere] hover:bg-muted">
        <div class="flex items-center justify-between gap-3">
          <span class="min-w-0 text-sm font-semibold">{{ field.name }}</span>
          <Badge :variant="field.found ? 'success' : 'bad'">{{ field.found ? '已命中' : '缺失' }}</Badge>
        </div>
        <p v-if="field.found" class="mt-1 text-sm leading-6 whitespace-pre-wrap text-muted-foreground">
          <span class="font-medium text-secondary-foreground">提取值：</span>{{ field.value }}
        </p>
      </li>
    </Card>
  </AppModal>
</template>

<script setup>
import { computed } from 'vue'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import CheckResultDetails from './CheckResultDetails.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import AppModal from '../ui/AppModal.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  item: { type: Object, default: null },
})

const emit = defineEmits(['close'])

const subtitle = computed(() => props.item?.item_name || '未命名检查项')

const entries = computed(() => {
  const fields = props.item?.fields || {}
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return []
  return Object.entries(fields).map(([name, raw]) => {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) && ('value' in raw || 'found' in raw)
      ? raw : { value: raw }
    const value = entry.value
    const display = value == null ? '' : (typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)).trim()
    return { name: name.trim() || '—', found: entry.found ?? Boolean(display), value: display || '—' }
  })
})

function close() {
  emit('close')
}
</script>
