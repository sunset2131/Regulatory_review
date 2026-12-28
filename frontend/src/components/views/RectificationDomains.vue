<template>
  <AppCard body-class="p-0">
    <template #header>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="label text-slate-800">整改清单</h2>
          <Badge v-if="pendingCount" variant="bad" class="num">待整改 {{ pendingCount }} 项</Badge>
        </div>
        <p class="mt-1 text-xs text-muted-foreground">进入各域清单可查看最新一轮和跨轮追踪。人工确认通过后，原未通过项仅供查阅。</p>
      </div>
    </template>
    <EmptyState v-if="!domains.length" title="暂无审核历史" hint="完成审核后可在此查看各域整改清单。" />
    <ul v-else class="divide-y divide-border">
      <li v-for="entry in domains" :key="entry.domain" :data-review-domain="entry.domain"
        class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
      >
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-sm font-semibold">{{ reviewDomainLabel(entry.domain) }}</h3>
            <Badge v-if="entry.manual" variant="info">人工确认通过</Badge>
            <StatusBadge v-else-if="entry.run" :status="entry.run.status" />
          </div>
          <p v-if="entry.run" class="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span>第 {{ entry.run.run_no }} 轮</span>
            <span v-if="!entry.manual">{{ reviewTypeText(entry.run.review_type) }}</span>
            <span v-if="entry.run.reviewed_at">{{ formatDate(entry.run.reviewed_at) }}</span>
          </p>
          <p v-else class="mt-1 text-xs text-muted-foreground">未找到该域最新轮次，请重新加载系统。</p>
        </div>
        <div v-if="entry.runId" class="flex flex-wrap items-center gap-3">
          <span class="num text-sm font-medium" :class="entry.pendingCount ? 'text-destructive' : 'text-muted-foreground'">
            <template v-if="entry.failed == null">未通过项数未知</template>
            <template v-else-if="entry.manual">原未通过 {{ entry.failed }} 项</template>
            <template v-else-if="entry.pendingCount">待整改 {{ entry.pendingCount }} 项</template>
            <template v-else>未通过 {{ entry.failed }} 项</template>
          </span>
          <Button variant="outline" size="sm" @click="$emit('open-run', entry.runId)">
            查看清单<span class="sr-only">{{ reviewDomainLabel(entry.domain) }} 第 {{ entry.run.run_no }} 轮</span>
            <ChevronRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </div>
      </li>
    </ul>
  </AppCard>
</template>

<script setup>
import { computed } from 'vue'
import { ChevronRight } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AppCard from '../ui/AppCard.vue'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import { formatDate, reviewDomainLabel, reviewTypeText } from '../../lib/format'
import { rectificationDomains } from '../../lib/rectificationDomains'

const props = defineProps({
  system: { type: Object, default: null },
  runs: { type: Array, default: () => [] },
})
defineEmits(['open-run'])
const domains = computed(() => rectificationDomains(props.system, props.runs))
const pendingCount = computed(() => domains.value.reduce((sum, entry) => sum + entry.pendingCount, 0))
</script>
