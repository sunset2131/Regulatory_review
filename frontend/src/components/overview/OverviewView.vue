<template>
  <div class="overview flex min-w-0 flex-col gap-4">
    <section class="flex min-w-0 flex-col gap-4" aria-label="审核统计">
      <div class="overview-heading grid items-center gap-2">
        <h1 class="page-title">审核工作台</h1>
        <Button variant="ghost" size="sm" class="queue-link min-w-0 text-left whitespace-normal text-balance" title="查看审核任务" @click="$emit('go', 'tasks')">
          <ListChecks data-icon="inline-start" aria-hidden="true" />
          <span>处理中 <strong class="num">{{ queueUnknown ? '—' : activeTasks.length }}</strong> 项任务</span>
          <span v-if="queueUnknown" class="text-muted-foreground">{{ activeError ? '队列读取失败' : '正在加载队列' }}</span>
          <span v-else-if="activeTasks.length" class="num text-muted-foreground">审核中 {{ running }} · 排队 {{ queued }}</span>
          <ChevronRight data-icon="inline-end" aria-hidden="true" />
        </Button>
        <Button variant="outline" size="sm" aria-label="查看交维总进度" @click="$emit('go', 'milestones')">
          <ListFilter data-icon="inline-start" aria-hidden="true" />
          <span><span class="progress-verb">查看</span>交维总进度</span>
          <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
      <div class="metrics grid min-w-0 gap-4">
        <StatCard title="在管系统" caption="累计登记台账" :value="count(stats.total)" unit="个系统" :icon="Layers" tone="info"
          action="全部台账" hint="查看全部系统" :disabled="unavailable" @click="$emit('drill-systems', {})">
          已审核 {{ lists.recent.ordered.length }} 个系统
        </StatCard>
        <StatCard title="已通过" caption="整体审核通过" :value="count(stats.passed)" unit="个系统" :icon="CircleCheck" tone="ok"
          :badge="stats.total ? formatPercent(stats.passed / stats.total) : ''" badge-label="通过率"
          action="筛选通过" hint="查看通过的系统" :disabled="unavailable" @click="$emit('drill-systems', { status: 'passed' })">
          {{ stats.total ? '按最新结论统计' : '通过率 —' }}
        </StatCard>
        <StatCard title="待整改" caption="整体审核未通过" :value="count(stats.failed)" unit="个系统" :icon="TriangleAlert"
          :tone="stats.failed ? 'bad' : 'neutral'" :badge="stats.failed ? '需处理' : ''"
          action="筛选待整改" hint="查看未通过的系统" :disabled="unavailable" @click="$emit('drill-systems', { status: 'failed' })">
          {{ stats.failed ? '可复审或人工确认' : '暂无待整改系统' }}
        </StatCard>
        <StatCard title="平均分" caption="各系统整体均分" :value="count(stats.avgScore)" unit="分" :icon="Gauge" tone="violet"
          action="低分优先" hint="按系统均分从低到高查看" :disabled="unavailable" @click="$emit('drill-systems', { sortBy: 'score', sortDir: 'asc' })">
          计入 {{ stats.scored }} 个系统
        </StatCard>
      </div>
    </section>

    <div class="overview-content grid min-w-0 items-start gap-4">
      <div class="flex min-w-0 flex-col gap-4">
        <Alert v-if="systemsError" variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>系统数据加载失败</AlertTitle>
          <AlertDescription>
            {{ systemsError }}
            <Button variant="outline" size="sm" class="mt-2 w-fit" :disabled="systemsLoading" aria-label="重新加载系统" @click="$emit('refresh-systems')">重试</Button>
          </AlertDescription>
        </Alert>
        <Card v-else-if="systemsLoading && !systems.length" class="gap-0 py-0">
          <SkeletonList :rows="5" height="4.25rem" />
        </Card>
        <Card v-else-if="!systems.length">
          <EmptyState :icon="Layers" title="还没有系统" hint="投递纳管材料后即可建立登记簿。" />
        </Card>
        <ReviewQueue v-else :lists="lists" :group="group"
          @choose="$emit('choose', $event)" @turn="$emit('turn', group, $event)"
          @visit="$emit('visit', $event)" @drill-systems="$emit('drill-systems', $event)" />
      </div>
      <div class="flex min-w-0 flex-col gap-4">
        <AppCard title="审核任务" data-workbench="tasks" body-class="p-0">
          <template #actions>
            <Button variant="ghost" size="sm" aria-label="查看全部任务" @click="$emit('go', 'tasks')">
              全部任务 <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          </template>
          <TaskMiniList
            :active-tasks="activeTasks" :recent-tasks="recentTasks"
            :active-error="activeError" :recent-error="recentError" :terminal-error="terminalError"
            :active-loading="activeLoading" :recent-loading="recentLoading"
            @view-report="$emit('view-task-report', $event)" @refresh="$emit('refresh-tasks')"
          />
        </AppCard>
        <AppCard v-if="rates.length" body-class="px-4 py-3">
          <template #header>
            <CardTitle>材料域通过率</CardTitle>
          </template>
          <template #actions>
            <span class="text-xs text-muted-foreground">通过 / 已审核系统</span>
          </template>
          <ul class="flex flex-col gap-3" aria-label="材料域通过率">
            <li v-for="{ domain, passed, total } in rates" :key="domain"
              class="num grid grid-cols-[3.5rem_minmax(0,1fr)_auto_3rem] items-center gap-2 text-sm">
              <span class="font-medium">{{ reviewDomainLabel(domain) }}</span>
              <Progress :model-value="passed" :max="total" :aria-label="reviewDomainLabel(domain) + '通过率'" />
              <span class="text-right text-xs text-muted-foreground">{{ passed }} / {{ total }}</span>
              <strong class="text-right">{{ formatPercent(passed / total) }}</strong>
            </li>
          </ul>
        </AppCard>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { AlertCircle, ArrowRight, ArrowUpRight, ChevronRight, CircleCheck, Gauge, Layers, ListChecks, ListFilter, TriangleAlert } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import AppCard from '../ui/AppCard.vue'
import StatCard from '../ui/StatCard.vue'
import EmptyState from '../ui/EmptyState.vue'
import SkeletonList from '../ui/SkeletonList.vue'
import TaskMiniList from '../tasks/TaskMiniList.vue'
import { Progress } from '@/components/ui/progress'
import ReviewQueue from './ReviewQueue.vue'
import { formatPercent, reviewDomainLabel } from '../../lib/format'
import { systemOverview } from './overviewData'
import { domainPassRates } from './workbench'

const props = defineProps({
  systems: { type: Array, default: () => [] },
  group: { type: String, required: true },
  lists: { type: Object, required: true },
  activeTasks: { type: Array, default: () => [] },
  recentTasks: { type: Array, default: () => [] },
  activeError: String,
  recentError: String,
  terminalError: String,
  activeLoading: Boolean,
  recentLoading: Boolean,
  systemsError: String,
  systemsLoading: Boolean,
})
defineEmits(['go', 'choose', 'visit', 'turn', 'view-task-report', 'refresh-tasks', 'refresh-systems', 'drill-systems'])
const stats = computed(() => systemOverview(props.systems))
const unavailable = computed(() => Boolean(props.systemsError || (!props.systems.length && props.systemsLoading)))
const queueUnknown = computed(() => Boolean(props.activeError || props.activeLoading))
const queued = computed(() => props.activeTasks.filter(task => task.status === 'queued').length)
const running = computed(() => props.activeTasks.filter(task => task.status === 'running').length)
const count = value => unavailable.value ? '—' : value
const rates = computed(() => unavailable.value ? [] : domainPassRates(props.systems))
</script>

<style scoped>
.overview { container-type: inline-size; }
.overview-heading { grid-template-columns: minmax(0, 1fr) auto auto; }
.metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); }
@container (min-width: 58rem) {
  .overview-content { grid-template-columns: minmax(0, 2.1fr) minmax(20rem, 1fr); }
}
@container (max-width: 55rem) {
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
}
@container (max-width: 40rem) {
  .overview-heading { grid-template-columns: minmax(0, 1fr) auto; }
  .queue-link { grid-column: 1 / -1; grid-row: 2; justify-self: start; padding-inline: 0; }
}
@container (max-width: 26rem) {
  .progress-verb { display: none; }
  .metrics { gap: 0.5rem; }
}
@container (max-width: 17rem) {
  .overview-heading :deep([data-icon="inline-start"]) { display: none; }
}
@container (max-width: 14rem) {
  .overview-heading { grid-template-columns: 1fr; justify-items: start; }
}
</style>
