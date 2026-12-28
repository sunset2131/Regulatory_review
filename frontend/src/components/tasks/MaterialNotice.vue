<script setup>
import { computed, nextTick } from 'vue'
import { ArrowUpRight, FileQuestion, FolderSearch, Info, ListChecks } from 'lucide-vue-next'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AppModal from '../ui/AppModal.vue'
import IconChip from '../ui/IconChip.vue'

const props = defineProps({
  issues: Array,
  context: String,
  active: Boolean,
  report: Boolean,
  final: Boolean,
  evidence: Object,
  partial: Boolean,
  standalone: Boolean,
  total: Number,
})
const emit = defineEmits(['locate', 'tasks'])
const open = defineModel({ type: Boolean, default: false })
const heading = computed(() => props.evidence ? (props.evidence.pending ? '待核对材料' : '审核依据提醒') : props.final ? '目标域清单核对' : '提交时的材料提醒')
const description = computed(() => {
  if (props.evidence) {
    if (!props.evidence.pending) return '以下为观察结果，未改变本次正式结论。'
    return '已完成可核对的部分。本次未生成报告，已有轮次保持不变。' +
      (props.partial ? '请核对最新轮次后重新提交定向补件。' : '请核对后重新提交完整材料包。')
  }
  if (props.final) return '材料域未切换，原域已保留。请核对以下清单后重新提交。'
  if (props.active) return '已提交审核，无需再次确认。工作表内容将在审核结束后反馈。'
  return '这里记录上传时发现的问题，不重复扣分。审核结论请以本轮报告为准。'
})
const labels = {
  unreadable: '待核对', drill: '待核对', confirmed: '已确认问题',
  empty_directory: '空目录', duplicate_directory: '目录重复', missing_directory: '缺少目录',
  no_supported_files: '无可用附件', empty_file: '空文件',
}

async function follow(action, name) {
  open.value = false
  if (action === 'locate') await nextTick()
  emit(action, name)
}
</script>

<template>
  <template v-if="issues?.length">
    <Alert v-if="!standalone" role="group" :aria-label="heading" class="flex min-w-0 flex-wrap items-center gap-2 py-2">
      <AlertTitle class="flex flex-wrap items-center gap-2">
        <component :is="final ? ListChecks : Info" aria-hidden="true" class="size-4 text-primary" />
        {{ heading }}
        <Badge :variant="final ? 'bad' : 'info'">{{ total || issues.length }} 条</Badge>
      </AlertTitle>
      <Button variant="outline" size="sm" class="ml-auto max-sm:min-h-11" aria-haspopup="dialog" @click="open = true">
        查看明细
      </Button>
    </Alert>
    <AppModal v-model="open" :title="heading" :subtitle="context" width="lg">
      <Alert variant="info" role="note" class="mb-4">
        <Info aria-hidden="true" />
        <AlertDescription>{{ description }}</AlertDescription>
      </Alert>
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h3 class="text-sm font-semibold">{{ final ? '清单问题' : '需要核对的材料' }}</h3>
        <Badge variant="secondary">{{ total || issues.length }} 条</Badge>
        <span v-if="total > issues.length" class="text-sm text-muted-foreground">已保留 {{ issues.length }} 条明细</span>
      </div>
      <ul class="divide-y divide-border rounded-xl border border-border">
        <li v-for="(issue, index) in issues" :key="index"
          class="flex min-w-0 flex-wrap items-start gap-3 p-4 [overflow-wrap:anywhere]">
          <IconChip :icon="issue.code?.includes('directory') ? FolderSearch : FileQuestion" size="sm" />
          <div class="min-w-0 basis-40 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold">{{ issue.item_name }}</span>
              <Badge v-if="labels[issue.code]" variant="secondary">{{ labels[issue.code] }}</Badge>
            </div>
            <p v-if="issue.sheet || issue.row_number || issue.cell" class="mt-1 text-sm font-medium">
              {{ issue.sheet }} {{ issue.cell || (issue.row_number ? '第 ' + issue.row_number + ' 行' : '') }}
            </p>
            <p class="mt-1 text-sm leading-6 text-muted-foreground">{{ issue.message }}</p>
          </div>
          <Button v-if="report" variant="outline" size="sm" class="self-center max-sm:min-h-11"
            :aria-label="'定位检查项 ' + issue.item_name" @click="follow('locate', issue.item_name)">
            定位检查项 <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </li>
      </ul>
      <template #footer>
        <Button v-if="standalone" variant="outline" @click="follow('tasks')">查看审核任务</Button>
        <Button @click="open = false">知道了</Button>
      </template>
    </AppModal>
  </template>
</template>
