<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-vue-next'
import AppModal from '../ui/AppModal.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { getMaterialTrace } from '@/api'

const props = defineProps({ summary: Object, taskId: Number, runId: [String, Number] })
const open = defineModel({ type: Boolean })
const emit = defineEmits(['inspect'])
const state = ref(props.summary.attention ? 'attention' : '')
const item = ref('')
const reason = ref('')
const page = ref(1)
const size = 12
const data = ref(null)
const loading = ref(false)
const error = ref(false)
const retry = ref(0)
const states = { ready: '解析成功', partial: '部分解析', failed: '解析失败', skipped: '已跳过', unprocessed: '未处理' }
const tones = { ready: 'ok', partial: 'warn', failed: 'bad', skipped: 'neutral', unprocessed: 'neutral' }
const uses = { workbook: '清单读取', program: '程序核验', candidate: '检索候选', classify: '分类预览',
  extract: 'AI 抽取', score: 'AI 评分正文', fields: 'AI 评分字段', cited: '结果引用', clipped: '内容截取' }
const reasons = {
  legacy_template: ['旧版清单模板', '请使用最新版材料模板填写并提交。'],
  legacy: ['旧版格式', '请另存为新版 Office 格式后提交。'],
  placeholder: ['可选占位', '模板中的备案占位文件，无需处理。'],
  ignored: ['临时或系统文件', '已自动忽略。'],
  empty: ['空文件', '请核对是否漏填或上传了空白附件。'],
  unsupported: ['格式暂不支持', '关键内容请另附文字说明或带文字层的 PDF。'],
  ambiguous: ['文件不唯一', '请核对重名文件和标准清单，消除歧义。'],
  workbook: ['清单读取异常', '请对照检查结果核对模板、工作表和文件格式。'],
  limit: ['超出解析限制', '请压缩或拆分超限材料。'],
  timeout: ['单份材料解析超时', '请尝试拆分文件。如多次超时，请联系运维。'],
  service: ['解析服务异常', '请联系运维检查服务，恢复后重试。'],
  parse: ['无法读取', '请检查文件是否加密、损坏或格式不符。'],
  no_text: ['未提取到文字', '请核对原件，必要时补充可检索的版本。'],
  warning: ['部分内容需核对', '请结合原文件核对提取范围。'],
  not_selected: ['未选用', '本次审核未读取此文件。'],
}
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total || 0) / size)))
const coords = { page: '页', line: '行', row: '行', column: '列' }
function locationText(loc) {
  return Object.entries(loc || {}).map(([k, v]) => '第 ' + v + ' ' + coords[k]).join(' ')
}
watch([state, item, reason], () => { page.value = 1 }, { flush: 'sync' })
watch([open, state, item, reason, page, retry], async (_, __, cleanup) => {
  if (!open.value) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  loading.value = true
  error.value = false
  try {
    const result = await getMaterialTrace({ task_id: props.taskId, run_id: props.runId,
      item: item.value, state: state.value, reason: reason.value, page: page.value, size }, controller.signal)
    if (!controller.signal.aborted) data.value = result
  } catch {
    if (!controller.signal.aborted) error.value = true
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { immediate: true })
async function inspect(name, source) {
  open.value = false
  await nextTick()
  emit('inspect', name, source)
}
</script>

<template>
  <AppModal v-model="open" width="xl" title="材料解析情况" subtitle="按本次提交的文件统计。解析成功仅说明读到了内容，审核结论请以报告为准。">
    <div class="flex flex-col gap-3">
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <NativeSelect v-model="state" aria-label="解析状态" class="w-full">
          <NativeSelectOption value="">全部文件（{{ summary.total }}）</NativeSelectOption>
          <NativeSelectOption value="attention">优先核对（{{ summary.attention }}）</NativeSelectOption>
          <NativeSelectOption v-for="(label, key) in states" :key="key" :value="key">{{ label }}（{{ summary.counts[key] }}）</NativeSelectOption>
        </NativeSelect>
        <NativeSelect v-model="item" aria-label="所属检查项" class="w-full">
          <NativeSelectOption value="">全部检查项</NativeSelectOption>
          <NativeSelectOption v-for="name in data?.items" :key="name" :value="name">{{ name }}</NativeSelectOption>
        </NativeSelect>
        <NativeSelect v-model="reason" aria-label="处理原因" class="w-full">
          <NativeSelectOption value="">全部原因</NativeSelectOption>
          <NativeSelectOption v-for="key in data?.reasons" :key="key" :value="key">{{ reasons[key]?.[0] }}</NativeSelectOption>
        </NativeSelect>
      </div>
      <div v-if="summary.usage" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>程序核验 {{ summary.usage.program }} 份</span>
        <span>AI 抽取或评分用到正文 {{ summary.usage.text }} 份</span>
        <span>仅传字段 {{ summary.usage.fields_only }} 份</span>
        <span>结果引用 {{ summary.usage.cited }} 份</span>
        <span>各项按文件去重，可能重叠</span>
      </div>
      <Alert v-if="summary.gaps?.length || summary.unresolved || !summary.complete" role="note">
        <AlertDescription>
          <span v-if="!summary.complete">处理未完成或部分记录缺失，请同时核对任务状态。</span>
          <span v-if="summary.gaps?.length">未找到材料目录 · {{ summary.gaps.join('、') }}</span>
          <span v-if="summary.unresolved">有 {{ summary.unresolved }} 个命中字段无法对应到本次唯一文件。<template v-if="summary.ambiguous">其中 {{ summary.ambiguous }} 个存在重名。</template>{{ summary.unresolved_items?.join('、') }}</span>
        </AlertDescription>
      </Alert>
      <template v-if="loading"><Skeleton v-for="n in 3" :key="n" class="h-20 w-full" /></template>
      <div v-else-if="error" role="alert">解析记录暂不可用。 <Button variant="outline" @click="retry++">重试</Button></div>
      <p v-else-if="!data?.files.length" role="status" class="py-5 text-center text-muted-foreground">没有符合筛选条件的文件</p>
      <ul v-else class="divide-y divide-border rounded-xl border border-border">
        <li v-for="row in data.files" :key="row.id" class="flex min-w-0 flex-col gap-2 p-3 sm:p-4">
          <div class="flex items-start gap-2">
            <FileText aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{{ row.name || '受限材料 #' + row.id }}</span>
            <Badge :variant="tones[row.state]">{{ states[row.state] }}</Badge>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span v-if="row.items.length">{{ row.items.join('、') }}</span>
            <Badge v-for="key in row.uses" :key="key" :variant="key === 'cited' ? 'info' : 'neutral'">{{ uses[key] }}</Badge>
            <span v-if="row.reuse_round">复用第 {{ row.reuse_round }} 轮</span>
          </div>
          <p v-if="row.unread_pages?.length" class="text-sm">
            第 {{ row.unread_pages.join('、') }} 页<template v-if="row.more_unread_pages">等 {{ row.unread_pages.length + row.more_unread_pages }} 页</template>没有可提取的文字，请核对原件或补交带文字层的 PDF。
          </p>
          <p v-else-if="row.reason" class="text-sm">{{ reasons[row.reason]?.join(' · ') }}</p>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <details class="min-w-0 flex-1">
              <summary class="cursor-pointer text-primary">查看依据与使用范围</summary>
              <div class="mt-2 flex flex-col gap-1 rounded-lg bg-muted p-3 leading-5">
                <span>成员 #{{ row.id }} · {{ row.size.toLocaleString() }} 字节 · {{ row.blocks }} 个内容块
                  <template v-if="row.sheets != null"> · {{ row.sheets }} 个工作表</template>
                </span>
                <span v-if="row.locations.length">位置示例 · {{ row.locations.map(locationText).join('、') }}</span>
                <span v-else>未记录精确位置</span>
                <span v-if="row.state === 'ready' || row.state === 'partial'">仅列已识别内容，无法确认是否覆盖全部原文。</span>
                <span v-for="(c, i) in row.citations" :key="i">引用 · {{ c.item }} / {{ c.field }} {{ locationText(c.location) }}</span>
                <span v-for="req in row.requests" :key="req.id">
                  {{ req.item }} {{ uses[req.stage] }} · {{ req.chars }} 字
                  <template v-if="req.fields"> · {{ req.fields }} 个字段</template>
                  · {{ req.usable ? '已获得可用响应' : '已尝试，未确认可用响应' }}
                </span>
                <span v-if="row.more_requests">仅展示前 32 次请求</span>
              </div>
            </details>
            <div v-if="runId && row.items.length === 1" class="flex gap-2">
              <Button size="sm" variant="outline" @click="inspect(row.items[0], false)">检查结果</Button>
              <Button v-if="row.name" size="sm" variant="outline" @click="inspect(row.items[0], true)">查看该项材料</Button>
            </div>
          </div>
        </li>
      </ul>
    </div>
    <template #footer>
      <span role="status" class="mr-auto text-xs text-muted-foreground">{{ loading ? '正在读取…' : error ? '加载失败' : '共 ' + data?.total + ' 份 · ' + page + ' / ' + pages + ' 页' }}</span>
      <Button variant="outline" size="icon" aria-label="上一页" :disabled="loading || page <= 1" @click="page--"><ChevronLeft /></Button>
      <Button variant="outline" size="icon" aria-label="下一页" :disabled="loading || page >= pages" @click="page++"><ChevronRight /></Button>
    </template>
  </AppModal>
</template>
