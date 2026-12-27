<template>
  <section class="flex min-w-0 flex-col items-start gap-2">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <h4 class="font-semibold">工作簿核对</h4>
      <Badge v-if="version" variant="secondary" class="max-w-full break-all whitespace-normal">规则版本 {{ version }}</Badge>
    </div>
    <template v-if="active">
      <SegmentedControl
        class="workbook-groups"
        label="按工作簿问题类型筛选"
        :model-value="active.key"
        :options="options"
        @update:model-value="select"
      />
      <div class="w-full min-w-0" aria-live="polite">
        <p v-if="active.clipped" class="mb-2 text-xs text-muted-foreground">
          本轮报告仅保留 {{ active.entries.length }} 条明细。
        </p>
        <Card v-if="active.entries.length" as="ol" class="gap-0 divide-y divide-border py-0 shadow-none">
          <li v-for="(entry, index) in active.entries.slice(0, limit)" :key="index" class="flex min-w-0 flex-col gap-1 px-3 py-2 [overflow-wrap:anywhere]">
            <p v-if="entry.location" class="text-xs leading-5 text-secondary-foreground">{{ entry.location }}</p>
            <p class="text-sm leading-6">{{ entry.message }}</p>
            <p v-if="entry.detail" class="text-xs leading-5 text-muted-foreground">{{ entry.detail }}</p>
          </li>
        </Card>
      </div>
      <Button v-if="active.entries.length > limit" variant="secondary" class="max-w-full whitespace-normal" @click="limit += batch">
        查看更多（已显示 {{ limit }} / {{ active.entries.length }} 条）
      </Button>
    </template>
  </section>
</template>

<script setup>
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { computed, ref, watch } from 'vue'

const props = defineProps({
  groups: { type: Array, required: true },
  version: String,
})
const batch = 8
const limit = ref(batch)
const selected = ref(null)
const active = computed(() => props.groups.find((group) => group.key === selected.value) ?? props.groups[0])
const options = computed(() => props.groups.map(group => ({
  value: group.key,
  label: group.label + (group.key === 'advisories' ? '（不扣分）' : ''),
})))

function select(key) {
  selected.value = key
  limit.value = batch
}

watch(() => props.groups, () => select(null))
</script>

<style scoped>
.workbook-groups :deep([data-slot="toggle-group-item"]) {
  min-width: 0;
  height: auto;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
