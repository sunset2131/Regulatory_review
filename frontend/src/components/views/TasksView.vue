<template>
  <div class="flex min-w-0 flex-col gap-4">
    <AppCard
      title="进行中"
      :subtitle="activeError || activeLoading ? '' : activeTasks.length + ' 个任务'"
      body-class="p-0"
    >
      <template #actions>
        <Button variant="outline" size="sm" :disabled="activeLoading || recentLoading" @click="$emit('refresh')">
          <RefreshCw data-icon="inline-start" aria-hidden="true" /> 刷新任务
        </Button>
      </template>
      <SkeletonList v-if="activeLoading" :rows="2" height="3.5rem" />
      <div v-else-if="activeError" class="p-4">
        <Alert variant="destructive">
          <AlertDescription>{{ activeError }}</AlertDescription>
        </Alert>
      </div>
      <div v-else-if="!activeTasks.length" class="p-5">
        <EmptyState :icon="ListChecks" title="没有进行中的任务" hint="提交材料后会在这里看到排队与审核进度。" />
      </div>
      <ul v-else aria-label="进行中的任务">
        <Item v-for="task in activeRows" :key="task.id" as="li" :data-task-id="task.id" class="items-start gap-y-2 rounded-none border-0 border-b border-border p-4 last:border-0">
          <ItemContent class="min-w-0 basis-60 gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="break-all font-semibold">{{ task.system_display_name || task.requested_system_name || taskTargetText(task) }}</span>
              <StatusBadge :value="task.status" />
              <Badge v-if="task.progress?.phaseLabel" variant="secondary">{{ task.progress.phaseLabel }}</Badge>
            </div>
            <p class="break-all text-xs leading-5 text-muted-foreground">
              {{ taskTypeText(task.task_type) }} · 任务 #{{ task.id }}<template v-if="taskDomainText(task)"> · {{ taskDomainText(task) }}</template>
              <template v-if="task.source_file_name"> · {{ task.source_file_name }}</template>
            </p>
          </ItemContent>
          <span
            v-if="task.progress?.heartbeatAgo"
            class="text-xs"
            :class="task.progress.heartbeatStale ? 'text-warning' : 'text-muted-foreground'"
            :title="task.progress.heartbeatStale ? '工作进程心跳超过 90 秒未刷新，可能已停滞' : '工作进程仍在刷新心跳，不代表剩余耗时'"
          >
            心跳 {{ task.progress.heartbeatAgo }}{{ task.progress.heartbeatStale ? '（可能已停滞）' : '' }}
          </span>
          <div v-if="task.progress?.parts.length" class="flex w-full flex-wrap gap-x-6 gap-y-2">
            <div v-for="part in task.progress.parts" :key="part.label" class="w-full min-w-0 sm:max-w-xs">
              <div class="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{{ part.label }}</span>
                <span class="num">{{ part.completed }} / {{ part.total }}</span>
              </div>
              <Progress :aria-label="part.label + '进度'" :max="part.total" :model-value="part.completed" />
            </div>
          </div>
          <p v-if="task.progress?.currentFile" class="w-full break-all text-xs text-muted-foreground">正在处理 {{ task.progress.currentFile }}</p>
          <MaterialNotice active :context="task.source_file_name" :issues="task.material_preflight?.issues" />
        </Item>
      </ul>
    </AppCard>

    <AppCard title="最近结束" :subtitle="terminalSubtitle" body-class="p-0">
      <template #actions>
        <SegmentedControl v-if="!recentError && !recentLoading" v-model="terminalFilter" data-task-filters label="按处理结果筛选" :options="terminalTabs" />
      </template>
      <div v-if="recentError || terminalError" class="p-4">
        <Alert variant="destructive">
          <AlertDescription v-if="recentError">{{ recentError }}</AlertDescription>
          <AlertDescription v-if="terminalError">{{ terminalError }}</AlertDescription>
          <Button type="button" variant="outline" size="sm" class="mt-2 justify-self-start"
            :disabled="activeLoading || recentLoading" @click="$emit('refresh')">
            <RefreshCw data-icon="inline-start" aria-hidden="true" />重新读取结果
          </Button>
        </Alert>
      </div>
      <SkeletonList v-if="recentLoading" :rows="4" height="3.5rem" />
      <ul v-else-if="!recentError && filteredTerminal.length" aria-label="最近完成的任务">
        <Item
          v-for="task in filteredTerminal"
          :key="task.id"
          as="li"
          :data-task-id="task.id"
          class="items-start gap-y-2 rounded-none border-0 border-b border-border p-4 last:border-0"
        >
          <ItemContent class="min-w-0 basis-60 gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="break-all font-semibold">{{ task.system_display_name || task.requested_system_name || taskTargetText(task) }}</span>
              <span class="num text-xs text-muted-foreground">#{{ task.id }}</span>
              <Badge :variant="task.status === 'failed' ? 'bad' : 'neutral'">
                {{ task.status === 'failed' ? '处理失败' : '处理完成' }}
              </Badge>
              <Badge v-if="task.result" :variant="task.result.tone">材料{{ task.result.text }}</Badge>
              <span v-if="task.score !== null" class="num text-sm">{{ formatScore(task.score) }} 分</span>
            </div>
            <p class="break-all text-xs leading-5 text-muted-foreground">
              {{ taskTypeText(task.task_type) }} · {{ formatDate(task.finished_at || task.created_at) }}<template v-if="taskDomainText(task)"> · {{ taskDomainText(task) }}</template>
              <template v-if="task.run_no"> · 第 {{ task.run_no }} 轮</template>
              <template v-if="task.source_file_name"> · {{ task.source_file_name }}</template>
            </p>
          </ItemContent>
          <ItemActions v-if="task.canOpen || task.status === 'failed'" class="flex-wrap">
            <template v-if="task.canOpen">
              <Button v-if="task.review_status === 'failed'" variant="secondary" size="sm" data-task-action="rectification" @click="$emit('view-rectification', task)">查看整改</Button>
              <Button variant="outline" size="sm" data-task-action="report" @click="$emit('view-report', task)">查看报告</Button>
            </template>
            <Button v-else variant="outline" size="sm" @click="$emit('resubmit', task)">重新提交</Button>
          </ItemActions>
          <MaterialNotice :context="task.source_file_name" :issues="task.material_preflight?.issues" />
          <MaterialNotice v-if="task.status === 'failed'" final :context="task.source_file_name" :issues="task.final_findings" :total="task.final_findings_total" />
          <Alert v-if="task.contact_notice" role="status">
            <AlertDescription>{{ task.contact_notice }}</AlertDescription>
            <Button v-if="task.system_id" variant="link" size="sm" class="justify-self-start"
              data-task-action="contacts" @click="$emit('view-contacts', task)">核对负责人</Button>
          </Alert>
          <Alert v-if="task.status === 'failed'" role="group" aria-label="处理失败原因" variant="destructive">
            <p class="[overflow-wrap:anywhere]" :class="!expandedErrors.has(task.id) && isLongError(task.error_message) ? 'line-clamp-2' : 'whitespace-pre-wrap'">
              {{ task.error_message || '审核失败。' }}
            </p>
            <div class="-ml-2 mt-1 flex flex-wrap items-center gap-1">
              <Button v-if="isLongError(task.error_message)" size="sm" variant="link"
                :aria-expanded="expandedErrors.has(task.id)" @click="toggleErrorExpand(task.id)">
                {{ expandedErrors.has(task.id) ? '收起错误详情' : '展开完整错误' }}
              </Button>
              <Button variant="ghost" size="sm" @click="copyError(task)">
                <component :is="copiedTaskId === task.id ? Check : Copy" data-icon="inline-start" aria-hidden="true" />
                {{ copiedTaskId === task.id ? '已复制错误' : '复制错误' }}
              </Button>
              <span v-if="copyFailedId === task.id" role="status" class="text-xs">复制失败，请选中错误内容手动复制。</span>
            </div>
          </Alert>
        </Item>
      </ul>
      <div v-else-if="!recentError && !terminalError" class="p-5">
        <EmptyState
          :icon="History"
          :title="terminal.length ? '当前筛选下无历史任务' : '暂无历史任务'"
          :hint="terminal.length ? '切换上方处理结果查看其余记录。' : '最近创建的任务中还没有已结束的记录。'"
        />
      </div>
    </AppCard>
  </div>
</template>

<script setup>
import MaterialNotice from '../tasks/MaterialNotice.vue'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Item, ItemActions, ItemContent } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { RECENT_TASK_LIMIT } from '../overview/overviewData'
import { Button } from '@/components/ui/button'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { Check, Copy, History, ListChecks, RefreshCw } from 'lucide-vue-next'
import AppCard from '../ui/AppCard.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import EmptyState from '../ui/EmptyState.vue'
import SkeletonList from '../ui/SkeletonList.vue'
import { formatDate, formatScore, scoreValue, statusMeta, taskDomainText, taskProgress, taskTargetText, taskTypeText } from '../../lib/format'

const props = defineProps({
  activeTasks: { type: Array, default: () => [] },
  recentTasks: { type: Array, default: () => [] },
  activeError: String,
  recentError: String,
  terminalError: String,
  activeLoading: Boolean,
  recentLoading: Boolean,
})

defineEmits(['view-report', 'view-rectification', 'view-contacts', 'resubmit', 'refresh'])

const copyFailedId = ref(null)
const terminalFilter = defineModel('terminalFilter', { type: String, default: 'all' })
const expandedErrors = reactive(new Set())
const copiedTaskId = ref(null)
let copyTimer = null

const terminal = computed(() =>
  props.recentTasks.filter(task => task.status === 'succeeded' || task.status === 'failed').map(task => ({
    ...task,
    score: task.status === 'succeeded' ? scoreValue(task.average_score) : null,
    result: task.status === 'succeeded' && ['passed', 'failed', 'warning'].includes(task.review_status)
      ? statusMeta(task.review_status) : null,
    canOpen: Boolean(task.status === 'succeeded' && task.system_id && task.review_run_id),
  })),
)

const succeededCount = computed(() => terminal.value.filter((task) => task.status === 'succeeded').length)
const failedCount = computed(() => terminal.value.filter((task) => task.status === 'failed').length)

const terminalTabs = computed(() => [
  { value: 'all', label: '全部', count: terminal.value.length },
  { value: 'succeeded', label: '处理完成', count: succeededCount.value },
  { value: 'failed', label: '处理失败', count: failedCount.value },
])

const filteredTerminal = computed(() => {
  if (terminalFilter.value === 'all') return terminal.value
  return terminal.value.filter((task) => task.status === terminalFilter.value)
})

const terminalSubtitle = computed(() => {
  const range = `最近创建的 ${RECENT_TASK_LIMIT} 条任务中`
  if (props.recentLoading || props.recentError) return '最近创建的 ' + RECENT_TASK_LIMIT + ' 条任务'
  return range + '已结束 ' + terminal.value.length + ' 条'
})

// 进度模型只算一次，避免模板里重复构造 Date。
const activeRows = computed(() =>
  props.activeTasks.map((task) => ({
    ...task,
    progress: taskProgress(task),
  })),
)

function isLongError(message) {
  const text = String(message || '')
  return text.length > 110 || text.includes('\n')
}

function toggleErrorExpand(taskId) {
  if (expandedErrors.has(taskId)) expandedErrors.delete(taskId)
  else expandedErrors.add(taskId)
}

async function copyError(task) {
  const text = String(task?.error_message || '审核失败。')
  copyFailedId.value = copiedTaskId.value = null
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      const previous = document.activeElement
      try {
        textarea.select()
        if (!document.execCommand('copy')) throw new Error('无法复制')
      } finally {
        textarea.remove()
        previous?.focus()
      }
    }
    copiedTaskId.value = task.id
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copiedTaskId.value = null }, 2000)
  } catch {
    copyFailedId.value = task.id
  }
}

onBeforeUnmount(() => clearTimeout(copyTimer))
</script>
