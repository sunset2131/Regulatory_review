<template>
  <div class="min-w-0">
    <div v-if="errors.length" class="p-3">
      <Alert variant="destructive">
        <AlertDescription class="flex flex-col items-start gap-2 [overflow-wrap:anywhere]">
          <span v-for="message in errors" :key="message">{{ message }}</span>
          <Button
            type="button" variant="outline" size="sm" aria-label="重新加载任务"
            :disabled="retrying" @click="$emit('refresh')"
          >重试</Button>
        </AlertDescription>
      </Alert>
    </div>

    <div v-if="loadingText" role="status" class="flex flex-col gap-2 px-4 py-3">
      <span class="sr-only">{{ loadingText }}</span>
      <Skeleton class="h-4 w-2/3" />
      <Skeleton class="h-3 w-1/2" />
    </div>

    <ul v-if="rows.length" aria-label="任务摘要" class="divide-y divide-border">
      <li
        v-for="{ task, name, progress, detail, time, result, score, canOpen, hasDetail } in rows"
        :key="task.id" :data-task-id="task.id"
        class="flex min-w-0 flex-col gap-1 px-4 py-2.5 text-xs text-muted-foreground [overflow-wrap:anywhere]"
      >
        <div class="flex items-center gap-2">
          <span :id="'task-target-' + task.id" :title="name" class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{{ name }}</span>
          <Badge v-if="task.status === 'failed'" variant="bad">处理失败</Badge>
          <Badge v-else-if="task.status === 'succeeded'" variant="neutral">已完成</Badge>
          <StatusBadge v-else :status="task.status" />
          <Button v-if="hasDetail" type="button" variant="ghost" size="icon-xs"
            :aria-label="name + ' 任务详情'" :aria-expanded="expanded === task.id" :aria-controls="'task-detail-' + task.id"
            @click="expanded = expanded === task.id ? null : task.id">
            <ChevronDown aria-hidden="true" :class="{ 'rotate-180': expanded === task.id }" />
          </Button>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span>{{ detail }}</span>
          <time v-if="time" :datetime="time" class="num whitespace-nowrap" :title="task.created_at ? '创建时间' : '完成时间'">
            <span :class="{ 'sr-only': task.created_at }">{{ task.created_at ? '创建时间' : '完成于 ' }}</span>{{ formatDate(time) }}
          </time>
        </div>
        <div v-if="progress" class="empty:hidden">
          <p v-if="progress.phaseLabel || progress.counts" class="text-info">
            {{ [progress.phaseLabel, progress.counts].filter(Boolean).join(' · ') }}
          </p>
          <p v-if="progress.heartbeatStale" class="text-warning">心跳 {{ progress.heartbeatAgo }}（可能已停滞）</p>
        </div>
        <div v-else-if="result || score !== null || canOpen" class="flex flex-wrap items-center gap-2">
          <span v-if="result" class="font-medium" :class="{ 'text-destructive': result === 'failed' }">
            材料{{ statusMeta(result).text }}
          </span>
          <span v-if="score !== null" class="num">{{ formatScore(score) }} 分</span>
          <Button
            v-if="canOpen" type="button" variant="outline" size="sm" class="ml-auto"
            :data-task-report="task.id" :aria-describedby="'task-target-' + task.id" @click="$emit('view-report', task)"
          >查看报告</Button>
        </div>
        <div v-if="hasDetail" v-show="expanded === task.id" :id="'task-detail-' + task.id"
          class="mt-1 flex flex-col gap-1 rounded-md border border-border bg-muted/50 p-2 leading-relaxed">
          <p v-if="task.status === 'failed' && task.error_message" class="text-foreground">{{ task.error_message }}</p>
          <p v-if="task.source_file_name">材料包 · {{ task.source_file_name }}</p>
          <p v-if="task.finished_at">完成于 <time :datetime="task.finished_at">{{ formatDate(task.finished_at) }}</time></p>
          <p v-if="progress?.currentFile && progress.currentFile !== task.source_file_name">正在处理 · {{ progress.currentFile }}</p>
          <p v-if="progress?.heartbeatAgo && !progress.heartbeatStale">心跳 {{ progress.heartbeatAgo }}</p>
        </div>
      </li>
    </ul>
    <Empty v-else-if="!loadingText && !errors.length">
      <EmptyHeader>
        <EmptyMedia variant="icon"><ListChecks aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>暂无审核任务</EmptyTitle>
      </EmptyHeader>
    </Empty>
    <template v-if="preview.finished.length">
      <Separator />
      <p class="px-4 py-2.5 text-xs text-muted-foreground">近期结果来自最近创建的 {{ RECENT_TASK_LIMIT }} 条任务</p>
    </template>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ChevronDown, ListChecks } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import StatusBadge from '../ui/StatusBadge.vue'
import { formatDate, formatScore, scoreValue, statusMeta, taskDomainText, taskProgress, taskTargetText, taskTypeText } from '../../lib/format'
import { RECENT_TASK_LIMIT, taskPreview } from '../overview/overviewData'

const props = defineProps({
  activeTasks: { type: Array, default: () => [] },
  recentTasks: { type: Array, default: () => [] },
  activeLoading: Boolean,
  recentLoading: Boolean,
  activeError: { type: String, default: '' },
  recentError: { type: String, default: '' },
  terminalError: { type: String, default: '' },
})

defineEmits(['view-report', 'refresh'])

const expanded = ref(null)
const errors = computed(() => [props.activeError, props.recentError, props.terminalError].filter(Boolean))
const retrying = computed(() => Boolean((props.activeError && props.activeLoading) || (props.recentError && props.recentLoading)))
const loadingText = computed(() => {
  if (props.activeLoading && props.recentLoading) return '正在加载审核任务'
  if (props.activeLoading) return '正在加载处理中任务'
  if (props.recentLoading) return '正在加载最近任务'
  return ''
})
const preview = computed(() => taskPreview(
  props.activeError ? [] : props.activeTasks,
  props.recentError ? [] : props.recentTasks,
))

const rows = computed(() => {
  const { active, finished } = preview.value
  return [...active, ...finished].map(task => {
    const progress = taskProgress(task)
    return {
      task,
      progress,
      hasDetail: Boolean(task.source_file_name || task.finished_at || progress?.currentFile || progress?.heartbeatAgo
        || (task.status === 'failed' && task.error_message)),
      name: task.system_display_name || task.requested_system_name || task.system_name || task.source_file_name || taskTargetText(task),
      detail: [taskTypeText(task.task_type, task.incremental), taskDomainText(task), task.run_no && '第 ' + task.run_no + ' 轮'].filter(Boolean).join(' · '),
      time: task.created_at || task.finished_at,
      result: task.status === 'succeeded' && ['passed', 'failed', 'warning'].includes(task.review_status) ? task.review_status : null,
      score: task.status === 'succeeded' ? scoreValue(task.average_score) : null,
      canOpen: task.status === 'succeeded' && task.system_id && task.review_run_id,
    }
  })
})
</script>
