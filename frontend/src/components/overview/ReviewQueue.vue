<template>
  <Card as="section" class="queue min-w-0 gap-0 py-0">
    <Tabs :model-value="group" class="min-w-0 gap-0" @update:model-value="$emit('choose', $event)">
      <div class="queue-header flex flex-wrap items-center justify-between gap-x-2 border-b border-border px-4 py-1">
        <TabsList variant="line" aria-label="系统审核队列" class="h-13! gap-3 p-0">
          <TabsTrigger v-for="view in views" :key="view.key" :value="view.key" class="px-1 font-semibold">
            <component :is="view.icon" aria-hidden="true" />
            {{ view.label }}
            <Badge :variant="view.key === 'attention' && lists.attention.ordered.length ? 'bad' : 'neutral'" class="num">
              {{ lists[view.key].ordered.length }}
            </Badge>
          </TabsTrigger>
        </TabsList>
        <Button variant="ghost" size="sm" :aria-label="attention ? '查看全部待整改系统' : '查看全部系统'"
          @click="$emit('drill-systems', attention ? { status: 'failed' } : {})">
          <span class="queue-all">{{ attention ? '全部待整改' : '登记簿' }}</span>
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
      <TabsContent :value="group" :data-workbench="group" class="min-w-0">
        <!-- 即刻移除上一页，避免淡入时出现两套表格、分页和焦点。 -->
        <Transition name="queue" @leave="(_element, done) => done()">
          <div :key="group" class="queue-body">
            <template v-if="list.rows.length">
              <Table class="data-table table-fixed" :aria-label="attention ? '待整改系统' : '最近审核的系统'">
                <thead>
                  <tr>
                    <th scope="col">系统名称</th>
                    <th scope="col" class="w-24" :aria-sort="attention ? 'descending' : undefined">{{ attention ? '未通过项' : '整体结论' }}</th>
                    <th scope="col" class="w-16 text-right">均分</th>
                    <th scope="col" class="w-28 text-right" :aria-sort="attention ? undefined : 'descending'">最近审核</th>
                    <th scope="col" class="text-right" :class="attention ? 'w-48' : 'w-24'">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="{ system, name, domains, failed, issues } in rows" :key="system.id"
                    :data-entry="system.id" class="cursor-pointer" @click="visit(system, 'open')">
                    <td class="system">
                      <div class="flex min-w-0 items-center gap-2.5">
                        <span class="system-icon flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary">
                          <Server class="size-4" aria-hidden="true" />
                        </span>
                        <div class="min-w-0">
                          <Button variant="link" size="sm" data-action="open" :title="name"
                            class="block h-auto w-full truncate p-0 text-left text-sm font-semibold text-foreground"
                            @click.stop="visit(system, 'open')">{{ name }}</Button>
                          <div class="truncate text-xs text-muted-foreground" :title="domains">
                            {{ domains }}<template v-if="system.run_count"> · {{ system.run_count }} 轮</template>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td class="result">
                      <Badge v-if="attention" variant="bad" class="num">
                        <CircleX aria-hidden="true" />{{ failed === null ? '未通过' : failed + ' 项' }}
                      </Badge>
                      <StatusBadge v-else :status="overallStatus(system) || ''" />
                    </td>
                    <td class="score num text-right font-medium">{{ formatScore(overallScore(system)) }}<span v-if="overallScore(system) !== null" class="score-unit"> 分</span></td>
                    <td class="review-date num text-right text-muted-foreground">{{ formatDate(system.latest_review_at) }}</td>
                    <td class="actions">
                      <div class="flex flex-wrap items-center justify-end gap-1">
                        <div v-if="issues.length" class="flex flex-col gap-1">
                          <Button v-for="issue in issues" :key="issue.domain" variant="outline" size="sm" class="text-primary"
                            data-action="rectify" :data-domain="issue.domain"
                            :aria-label="name + ' ' + reviewDomainLabel(issue.domain) + ' 整改清单'"
                            @click.stop="visit(system, 'rectify', issue)">
                            {{ reviewDomainLabel(issue.domain) }}整改 <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
                          </Button>
                        </div>
                        <Button v-else-if="attention" variant="outline" size="sm" data-action="report"
                          @click.stop="visit(system, 'report')">查看审核</Button>
                        <Button variant="outline" size="sm" data-action="quick" :aria-label="(attention ? '快览待整改 ' : '快览 ') + name"
                          @click.stop="visit(system, 'quick')">快览</Button>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </Table>
              <div class="flex min-h-11 flex-wrap items-center justify-between gap-1 border-t border-border bg-muted/50 px-4 py-1.5">
                <span class="text-xs text-muted-foreground">{{ attention ? '按未通过项数从多到少排列' : '按最近审核时间排列' }}</span>
                <WorkbenchPager :label="attention ? '待整改系统分页' : '最近审核分页'" :list="list" @turn="$emit('turn', $event)" />
              </div>
            </template>
            <EmptyState v-else :icon="attention ? CircleCheck : History" :title="attention ? '当前没有待整改系统' : '暂无审核记录'" />
          </div>
        </Transition>
      </TabsContent>
    </Tabs>
  </Card>
</template>

<script setup>
import { computed } from 'vue'
import { ArrowRight, ArrowUpRight, CircleCheck, CircleX, ClipboardList, History, Server } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Table } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import WorkbenchPager from './WorkbenchPager.vue'
import { domainLabel, formatDate, formatScore, overallScore, overallStatus, reviewDomainLabel } from '../../lib/format'
import { failedCount, failedDomains } from './workbench'

const props = defineProps({
  lists: { type: Object, required: true },
  group: { type: String, required: true },
})
const emit = defineEmits(['choose', 'turn', 'visit', 'drill-systems'])
const views = [
  { key: 'attention', label: '待整改', icon: ClipboardList },
  { key: 'recent', label: '最近审核', icon: History },
]
const attention = computed(() => props.group === 'attention')
const list = computed(() => props.lists[props.group])
const rows = computed(() => list.value.rows.map(system => ({
  system,
  name: system.display_name || system.system_name,
  domains: system.review_domains?.length ? system.review_domains.map(reviewDomainLabel).join(' / ') : domainLabel(system),
  failed: failedCount(system),
  issues: attention.value ? failedDomains(system).filter(issue => issue.runId) : [],
})))

function visit(system, action, issue = {}) {
  emit('visit', { group: props.group, system, action, ...issue })
}
</script>

<style scoped>
.queue { container-type: inline-size; }
.score-unit { display: none; }
.queue :deep(.data-table) { --table-cell-x: 0.5rem; }
@container (width > 37rem) {
  .data-table tr > :first-child { padding-left: 1rem; }
  .data-table tr > :last-child { padding-right: 1rem; }
}
.review-date { white-space: nowrap; }
@container (max-width: 45rem) {
  .system-icon { display: none; }
}
@container (max-width: 37rem) {
  .score-unit { display: inline; }
  .queue :deep(.data-table), .data-table tbody { display: block; }
  .data-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .data-table tbody tr {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem;
  }
  .data-table tbody tr + tr { border-top: 1px solid var(--table-rule); }
  .data-table tbody td { border: 0; padding: 0; }
  .system, .actions { grid-column: 1 / -1; min-width: 0; }
  .review-date { font-size: 0.75rem; }
  .actions > div { justify-content: flex-start; }
}
@container (max-width: 25rem) {
  .queue-header { padding-inline: 0.75rem; }
  .queue-all { display: none; }
  .queue-header :deep([role="tab"] svg) { display: none; }
  .queue-header :deep([role="tablist"]) { gap: 0.5rem; }
}
@container (max-width: 16rem) {
  .queue-header :deep([data-slot="badge"]) { display: none; }
  .review-date { grid-column: 1 / -1; text-align: left; }
}
@media (prefers-reduced-motion: no-preference) {
  .queue-enter-active { animation: queue-enter 140ms ease-out; }
  @keyframes queue-enter { from { opacity: 0.55; } }
}
</style>
