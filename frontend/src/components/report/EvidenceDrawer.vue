<template>
  <Teleport to="body">
    <section
      v-if="open"
      ref="sheet"
      class="overlay-enter fixed inset-0 z-[75] flex h-dvh min-w-0 flex-col overflow-hidden bg-white"
      role="dialog"
      aria-modal="true"
      :aria-label="`${item?.item_name || '检查项'}源文件`"
      tabindex="-1"
    >
      <header :class="{ 'reader-focused': focused }" class="flex shrink-0 flex-wrap items-center gap-2 border-b border-[color:var(--color-hair)] px-3 py-2 sm:px-5">
        <Button
          type="button"
          variant="outline"
          v-show="!focused"
          aria-controls="reader-materials"
          :aria-expanded="listOpen"
          aria-label="材料列表"
          data-initial-focus
          @click="listOpen = !listOpen"
        >
          <PanelLeft data-icon="inline-start" aria-hidden="true" />材料
        </Button>
        <div class="min-w-0 flex-1" :class="{ 'max-sm:contents': !focused }">
          <div v-show="!focused" class="flex min-w-0 flex-1 items-baseline gap-2 max-sm:block">
            <h2 class="min-w-0 truncate text-base font-semibold" :title="item?.item_name">{{ item?.item_name || '未命名检查项' }}</h2>
            <span v-if="runId" class="shrink-0 text-xs text-[color:var(--color-muted)]" :title="`记录 ID #${runId}`"><span class="max-sm:sr-only">检查项所属</span>轮次 {{ itemRoundText }}</span>
          </div>
          <p data-reader-title class="truncate text-xs text-[color:var(--color-muted)] max-sm:order-last max-sm:w-full" :title="previewTitle">{{ previewTitle || '源文件预览' }}</p>
        </div>
        <ReaderModes
          v-if="activeRow && !focused"
          class="max-md:order-last max-md:w-full"
          v-bind="availableModes(activeRow, activeKind)"
          @choose="chooseMode(activeRow, activeKind, $event)"
        />
        <Button
          type="button" variant="ghost" class="max-sm:min-w-11"
          v-show="!focused"
          aria-label="审核说明" title="审核说明"
          :aria-expanded="reasonOpen" aria-controls="reader-reason" @click="reasonOpen = !reasonOpen"
        >
          <Info data-icon="inline-start" aria-hidden="true" /><span class="hidden sm:inline">审核说明</span>
        </Button>
        <Button v-if="viewMode === 'markdown'" ref="focusButton" type="button" variant="outline" class="reader-expand max-sm:min-w-11"
          :aria-label="focused ? '退出全屏' : '全屏阅读'" :title="focused ? '退出全屏 (Esc)' : '全屏阅读'"
          :aria-pressed="focused" @click="toggleFocus">
          <component :is="focused ? Minimize2 : Maximize2" data-icon="inline-start" aria-hidden="true" />
          <span :class="{ 'max-sm:sr-only': !focused }">{{ focused ? '退出全屏' : '全屏阅读' }}</span>
        </Button>
        <Button v-show="!focused" type="button" variant="ghost" size="icon" aria-label="关闭" title="关闭阅读器" @click="close">
          <X data-icon="inline-start" aria-hidden="true" />
        </Button>
      </header>
      <div
        v-if="reasonOpen && !focused" id="reader-reason" tabindex="0"
        class="max-h-[26dvh] shrink-0 overflow-auto border-b border-[color:var(--color-hair)] bg-[color:var(--color-canvas)] px-4 py-3 text-sm leading-6 [overflow-wrap:anywhere]"
      >
        <h3 class="font-semibold">{{ item?.item_name || '未命名检查项' }}</h3>
        <p>{{ item?.reason || '暂无审核说明。' }}</p>
        <p v-if="previewTitle" class="mt-2 text-[color:var(--color-muted)]">{{ previewTitle }}</p>
      </div>
      <div class="flex min-h-0 min-w-0 flex-1">
        <ReaderSidebar ref="sidebar" :open="listOpen && !focused" :mode="listMode" @select="switchList" @close="listOpen = false">
          <p v-if="listHasMarkdown" class="mb-3 text-balance text-xs leading-5 text-muted-foreground">
            点「渲染 Markdown」可查找正文、浏览图片或切换工作表。
          </p>
          <TabsContent id="source-panel-evidence" as="section" value="evidence" class="min-w-0">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm font-semibold text-[color:var(--color-muted)]">证据与原句提取</h3>
              <span v-if="evidenceLoaded && rows.length" class="text-xs text-slate-400">{{ rows.length }} 条</span>
            </div>
            <div v-if="evidenceLoading" class="mt-4 space-y-2" role="status" aria-live="polite">
              <p class="text-xs text-slate-400">正在读取审核证据…</p>
              <Skeleton v-for="n in 3" :key="n" class="h-16" />
            </div>
            <Alert v-else-if="evidenceError" variant="destructive" class="mt-3 block">
              <p>{{ evidenceError }}</p>
              <Button type="button" variant="secondary" class="mt-2.5" @click="retryEvidence">重试读取证据</Button>
            </Alert>
            <p v-else-if="!rows.length" class="mt-3 text-sm text-slate-400">该检查项没有保存字段与原文。</p>
            <div v-else class="mt-3 flex flex-col gap-3 [overflow-wrap:anywhere]">
              <Card as="article"
                v-for="row in rows"
                :key="`evidence-${row.id}`"
                :class="{ 'source-active': activeKind === 'evidence' && activeRow?.id === row.id }"
                class="gap-0 overflow-visible p-3"
                :data-source-id="row.id"
              >
                <div class="flex items-start justify-between gap-2">
                  <h4 class="break-words text-sm font-semibold text-slate-900">{{ row.field_name }}</h4>
                  <span class="shrink-0 text-xs font-medium text-slate-400" :title="row.status || ''">{{ evidenceStatusText(row.status) }}</span>
                </div>
                <p v-if="row.value" class="mt-1.5 break-words text-xs leading-5 text-slate-700">
                  <strong class="font-semibold text-slate-900">字段值：</strong>{{ row.value }}
                </p>
                <p class="mt-1 break-words text-xs leading-5 text-slate-500">
                  <strong class="font-semibold text-slate-700">来源：</strong>{{ row.source_file_name || '未记录来源文件' }}
                </p>
                <p v-if="row.evidence" class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-5 text-slate-400">
                  <span
                    class="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500"
                    :title="row.evidence_run_id ? `记录 ID #${row.evidence_run_id}` : ''"
                  >
                    证据来源轮次 {{ sourceRoundText(row) }}
                  </span>
                  <span v-if="row.evidence_run_id">{{ sameAsItemRun(row.evidence_run_id) ? '本轮' : '历史轮次' }}</span>
                  <!-- 旧接口只回主键时明确标成记录 ID，不能当成轮次。 -->
                  <span v-if="!sourceRunNo(row) && row.evidence_run_id">来源记录 ID #{{ row.evidence_run_id }}</span>
                </p>
                <div class="mt-2.5 rounded-lg bg-[color:var(--color-canvas)] px-3 py-2">
                  <div class="flex items-center justify-between">
                    <p class="text-xs font-semibold text-slate-400">原文摘录</p>
                    <Button
                      v-if="row.evidence"
                      type="button"
                      variant="ghost" size="sm"
                      @click="copyText(row.evidence, `evidence-${row.id}`)"
                    >
                      {{ copiedId === `evidence-${row.id}` ? copyNotice : '复制原文' }}
                    </Button>
                  </div>
                  <blockquote class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-700">{{ row.evidence }}</blockquote>
                </div>
                <ReaderModes
                  class="mt-2.5"
                  v-bind="availableModes(row, 'evidence')"
                  :label="row.field_name || '未命名证据'"
                  @choose="chooseMode(row, 'evidence', $event)"
                />
                <p v-if="row.markdown_status === 'sensitive_source'" class="mt-2 text-xs text-slate-500">账号与口令清单不提供正文下载</p>
                <p v-else-if="row.markdown_status === 'source_ambiguous'" class="mt-2 text-xs text-slate-500">来源轮次无法唯一核实，正文不可用</p>
              </Card>
            </div>
          </TabsContent>

          <TabsContent id="source-panel-materials" as="section" value="materials" class="min-w-0">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm font-semibold text-[color:var(--color-muted)]">本检查项全部材料</h3>
              <span v-if="materialsLoaded && materials.length" class="text-xs text-slate-400">{{ materials.length }} 份</span>
            </div>
            <p class="mt-1 text-xs leading-4 text-slate-400">含未引用及不可预览附件，按完整相对路径区分同名文件。</p>
            <div v-if="materialsLoading" class="mt-3 space-y-2" role="status" aria-live="polite">
              <p class="text-xs text-slate-400">正在读取全部材料…</p>
              <Skeleton v-for="n in 4" :key="n" class="h-20" />
            </div>
            <Alert v-else-if="materialsError" variant="destructive" class="mt-3 block">
              <p>{{ materialsError }}</p>
              <Button type="button" variant="secondary" class="mt-2.5" @click="retryMaterials">重试读取材料</Button>
            </Alert>
            <p v-else-if="!materials.length" class="mt-3 text-sm text-slate-400">本检查项目录下没有可用材料。</p>
            <div v-else class="mt-3 flex flex-col gap-3 [overflow-wrap:anywhere]">
              <Card as="article"
                v-for="row in materials"
                :key="`material-${row.id}`"
                :class="{ 'source-active': activeKind === 'material' && activeRow?.id === row.id }"
                class="gap-0 overflow-visible p-3"
                :data-source-id="row.id"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <h4 class="break-words text-sm font-semibold text-slate-900">{{ row.file_name || '未命名材料' }}</h4>
                    <p class="mt-0.5 break-all font-mono text-xs leading-4 text-slate-400" :title="row.path">{{ row.path }}</p>
                  </div>
                  <span class="shrink-0 text-xs font-medium text-slate-400" :title="row.status || ''">{{ materialStatusText(row.status) }}</span>
                </div>
                <p class="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-5 text-slate-400">
                  <span class="rounded px-1.5 py-0.5 font-medium" :class="referencedTone(row)">{{ referencedText(row) }}</span>
                  <span v-if="row.inherited" class="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700">{{ inheritedText(row) }}</span>
                  <span class="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500" :title="row.evidence_run_id ? `记录 ID #${row.evidence_run_id}` : ''">
                    来源轮次 {{ sourceRoundText(row) }}
                  </span>
                  <span v-if="parseStatusText(row.parse_status)" class="rounded px-1.5 py-0.5 font-medium"
                    :class="row.parse_status === 'unknown' ? 'text-slate-500' : 'bg-amber-50 text-amber-700'">{{ parseStatusText(row.parse_status) }}</span>
                </p>
                <p v-for="note in materialNotes(row)" :key="note" class="mt-1.5 text-xs leading-5 text-slate-500">{{ note }}</p>
                <ReaderModes
                  class="mt-2.5"
                  v-bind="availableModes(row, 'material')"
                  :label="row.path || row.file_name || '未命名材料'"
                  @choose="chooseMode(row, 'material', $event)"
                />
              </Card>
            </div>
          </TabsContent>
        </ReaderSidebar>

        <div class="reader-window flex min-h-0 min-w-0 flex-1 flex-col" :aria-busy="previewLoading">
          <MaterialComparison
            v-if="viewMode === 'comparison'"
            :key="viewKey"
            :run-id="runId" :item-id="itemId()" :row="activeRow" :position="position"
          />
          <MarkdownReader
            v-else-if="viewMode === 'markdown'" :focused="focused"
            :key="viewKey"
            :run-id="runId" :item-id="itemId()" :row="activeRow" :position="position"
          />
          <div v-else-if="previewFailure" class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" role="alert">
            <div class="mx-auto w-full max-w-xl rounded-[var(--radius-ctl)] border border-rose-200 bg-[color:var(--color-bad-soft)] p-4">
              <p class="text-sm font-semibold text-[color:var(--color-bad)]">{{ previewFailure.title }}</p>
              <p class="mt-1.5 break-words text-xs leading-5 text-[color:var(--color-bad)]">{{ previewFailure.message }}</p>
              <p v-if="previewFailure.hint" class="mt-1.5 break-words text-xs leading-5 text-[color:var(--color-bad)]">{{ previewFailure.hint }}</p>
              <p v-if="previewFailure.code || previewFailure.requestId" class="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-[color:var(--color-bad)]">
                <span v-if="previewFailure.code">错误码 {{ previewFailure.code }}</span>
                <span
                  v-if="previewFailure.requestId && !previewFailure.message.includes(previewFailure.requestId)"
                  class="break-all"
                >文档服务请求标识 {{ previewFailure.requestId }}</span>
              </p>
              <Button
                v-if="previewFailure.retryable && activeRow"
                type="button"
                variant="secondary" size="sm" class="mt-3"
                @click="retryPreview"
              >
                {{ retryLabel }}
              </Button>
            </div>
          </div>
          <NativeReader v-else-if="previewUrl" :key="viewKey" :url="previewUrl" :matches="matches" :note="previewNote" :position="position" />
          <ReadingLoading v-else-if="previewLoading" label="正在生成原文件预览…" />
          <ReadingLoading v-else-if="listLoading && !listOpen" :label="listMode === 'evidence' ? '正在读取审核证据…' : '正在读取全部材料…'" />
          <div v-else class="m-auto max-w-xl overflow-auto p-5 text-center text-sm text-[color:var(--color-muted)]">
            <p :role="listError && !listOpen ? 'alert' : 'status'">{{ !listOpen && listError || autoNote || emptyPreviewHint }}</p>
            <Button v-if="listError && !listOpen" type="button" variant="outline" class="mt-4" @click="listMode === 'evidence' ? retryEvidence() : retryMaterials()">
              {{ listMode === 'evidence' ? '重试读取证据' : '重试读取材料' }}
            </Button>
            <Button v-if="!listOpen" type="button" variant="secondary" class="mx-2 mt-4" @click="listOpen = true">查看材料与摘录</Button>
          </div>
        </div>
      </div>
    </section>
  </Teleport>
</template>

<script setup>
import { Alert } from '@/components/ui/alert'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Info, Maximize2, Minimize2, PanelLeft, X } from 'lucide-vue-next'
import { fetchItemEvidence, fetchItemMaterials, fetchSourcePreview } from '../../api'
import { evidenceStatusText, readBlobErrorInfo, readError } from '../../lib/format'
import { useModalFocus } from '../../composables/useModalFocus'
import { createReaderPositions } from '../../lib/readerPositions'
import NativeReader from './NativeReader.vue'
import ReaderModes from './ReaderModes.vue'
import ReaderSidebar from './ReaderSidebar.vue'
import ReadingLoading from './ReadingLoading.vue'
import MarkdownReader from './MarkdownReaderHost.vue'

const MaterialComparison = defineAsyncComponent(() => import('./MaterialComparison.vue'))

const props = defineProps({
  open: { type: Boolean, default: false },
  runId: { type: [Number, String], default: null },
  item: { type: Object, default: null },
})

const emit = defineEmits(['close'])
const sheet = ref(null)
const sidebar = ref(null)
const focused = ref(false)
const focusButton = ref(null)
function toggleFocus() {
  focused.value = !focused.value
  if (!focused.value && window.matchMedia('(max-width: 63.999rem)').matches) listOpen.value = false
  nextTick(() => focusButton.value?.focus({ preventScroll: true }))
}
function leaveFocus() {
  if (!focused.value) return false
  toggleFocus()
  return true
}
defineExpose({ closeTopLayer: () => leaveFocus() || sidebar.value?.closeOnNarrow() || false })
const listOpen = ref(false)
const reasonOpen = ref(false)
const positions = createReaderPositions()
const rows = ref([])
const materials = ref([])
const listMode = ref('evidence')
const evidenceLoading = ref(false)
const evidenceLoaded = ref(false)
const evidenceError = ref('')
const materialsLoading = ref(false)
const materialsLoaded = ref(false)
const materialsError = ref('')
const autoNote = ref('')
const previewUrl = ref('')
const previewLoading = ref(false)
const previewNote = ref('')
const previewFailure = ref(null)
const matches = ref([])
const activeRow = ref(null)
const activeKind = ref('evidence')
const viewMode = ref('')
const viewKey = computed(() => JSON.stringify([props.runId, itemId(), activeKind.value, activeRow.value?.id, activeRow.value?.evidence_run_id, viewMode.value]))
const position = computed(() => activeRow.value && positions.forView(props.runId, itemId(), activeKind.value, activeRow.value, viewMode.value))
const listError = computed(() => listMode.value === 'evidence' ? evidenceError.value : materialsError.value)
const listLoading = computed(() => listMode.value === 'evidence' ? evidenceLoading.value : materialsLoading.value)
const listHasMarkdown = computed(() => (listMode.value === 'evidence' ? rows.value : materials.value).some(markdownAvailable))
const copiedId = ref(null)
// 顶层 run_no 与列表一起赋值、一起清空；缺失时显示「未记录」，不要把主键当成轮次。
const itemRunNo = ref(null)
const canCompare = ref(false)

// 列表、预览和自动选择各用一条序号：列表刷新不作废预览，用户操作能作废尚未完成的自动选择。
let evidenceSeq = 0
let materialsSeq = 0
let previewSeq = 0
let interactionSeq = 0
let evidenceController = null
let materialsController = null
let materialsTask = null
let previewController = null
const copyNotice = ref('')
let copyTimer
let copySeq = 0

// 200 但未高亮：PDF 可以打开，只是原句未精确命中或没有文本层。
const PREVIEW_NOTES = {
  evidence_not_found: '源文件已打开；保存的证据原句未在文件中精确命中，因此未添加高亮。',
  scanned_pdf_unsupported: '源文件已打开；PDF 没有可搜索文本层，因此未添加高亮。',
}

const PREVIEW_FAILURE_HINTS = {
  privacy_redacted: { hint: '该版本的服务未开放原文。', retryable: false },
  archive_missing: { hint: '该轮次的原始材料压缩包已不存在，历史原文无法在此预览。', retryable: false },
  source_missing: { hint: '压缩包里找不到原文件，文件可能已被替换或删除。', retryable: false },
  source_ambiguous: { hint: '压缩包内有多份同名文件且无法用原句唯一确定，已停止定位以免展示错误来源。', retryable: false },
  unsupported_format: { hint: '该格式只保留文本证据，可在材料列表查看原文摘录。', retryable: false },
  sensitive_source: { hint: '敏感材料不开放新增预览与导出。', retryable: false },
  document_limit_exceeded: { hint: '材料超出文档处理限制，无法在此预览。', retryable: false },
  conversion_failed: { hint: '请根据上方原因检查来源文件。已保存的原文摘录仍可查看。', retryable: false },
  processing_timeout: { hint: '请调整来源文件或请管理员检查处理时限，再发起预览。', retryable: false },
  service_unavailable: { hint: '文档服务暂时不可用，恢复后可重试当前材料。', retryable: true },
  service_configuration_error: { hint: '文档服务地址或 Token 配置异常，请联系管理员检查配置。', retryable: false },
  service_response_invalid: { hint: '文档服务返回了无效响应，请联系管理员核对服务版本与请求标识。', retryable: false },
  preview_worker_failed: { hint: '预览工作进程异常结束，请联系管理员排查后重试。', retryable: false },
  evidence_missing: { hint: '该检查项没有已保存的证据，可在材料列表查看字段与原文摘录。', retryable: false },
  material_missing: { hint: '该材料已不在当前清单中，请刷新报告后重试。', retryable: false },
  run_missing: { hint: '该审核轮次不存在或已被删除，请刷新报告。', retryable: false },
  item_missing: { hint: '该检查项不存在或不属于该轮次，请刷新报告。', retryable: false },
}

const MATERIAL_STATUS = {
  ready: '可预览原文件',
  unsupported_format: '无法预览原文件',
  sensitive_source: '敏感材料',
  document_limit_exceeded: '超出文档限制',
  source_missing: '来源缺失',
}

const PARSE_STATUS = {
  unknown: '没有可核实的解析记录',
  error: '解析失败',
  warning: '解析告警',
}

const itemId = () => props.item?.review_item_id ?? null

function positiveRunNo(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : null
}

function sourceRunNo(row) {
  return positiveRunNo(row?.evidence_run_no)
}

function sameAsItemRun(value) {
  return Number(value) === Number(props.runId)
}

const itemRoundText = computed(() => {
  const runNo = positiveRunNo(itemRunNo.value)
  if (runNo) return `第 ${runNo} 轮`
  return evidenceLoading.value || materialsLoading.value ? '读取中…' : '未记录'
})

function sourceRoundText(row) {
  const runNo = sourceRunNo(row)
  return runNo ? `第 ${runNo} 轮` : '未记录'
}

function inheritedText(row) {
  const runNo = sourceRunNo(row)
  return runNo ? `沿用第 ${runNo} 轮` : '沿用历史轮次（未记录）'
}

function nativeAvailable(row) {
  // 审核证据的原件权限与正文导出权限独立。全部材料的受限行不开放任何新读取。
  return row?.status === 'ready' && row.parse_status !== 'restricted'
    && !(String(row.id).startsWith('mat_') && row.markdown_status === 'sensitive_source')
}

function markdownAvailable(row) {
  // 敏感材料即使后端误标 available 也不开放新增正文读取。
  return row?.markdown_status === 'available' && !['sensitive_source', 'privacy_redacted'].includes(row.status) && row.parse_status !== 'restricted'
}

function rowCanCompare(row, kind) {
  if (!markdownAvailable(row)) return false
  return kind === 'material' ? row?.can_compare === true : canCompare.value
}

function availableModes(row, kind) {
  const selected = activeKind.value === kind && activeRow.value?.id === row.id
  return {
    native: nativeAvailable(row),
    markdown: markdownAvailable(row),
    comparison: rowCanCompare(row, kind),
    mode: selected ? viewMode.value : '',
    busy: selected && previewLoading.value,
  }
}

function materialStatusText(status) {
  return MATERIAL_STATUS[status] || status || '状态未知'
}

function parseStatusText(status) {
  return PARSE_STATUS[status] || ''
}

function referencedText(row) {
  if (row?.referenced === true) return '已引用'
  if (row?.referenced === false) return '未引用'
  return '引用状态无法确认'
}

function referencedTone(row) {
  if (row?.referenced === true) return 'bg-emerald-50 text-emerald-700'
  if (row?.referenced === false) return 'bg-slate-100 text-slate-500'
  return 'bg-amber-50 text-amber-700'
}

function materialNotes(row) {
  const notes = []
  const push = (value) => { if (value && !notes.includes(value)) notes.push(value) }
  if (row?.status === 'sensitive_source' || row?.markdown_status === 'sensitive_source') return ['账号或口令文件不提供预览和下载。']
  if (row?.status === 'document_limit_exceeded') push('材料超出文档处理限制。')
  if (row?.status === 'source_missing' || row?.markdown_status === 'source_missing') push('压缩包内找不到该材料。')
  if (row?.parse_status === 'unsupported') return ['该格式暂不支持预览和正文阅读。']
  if (row?.markdown_status === 'disabled') push('正文导出当前未开启。')
  if (row?.markdown_status === 'source_ambiguous') push('来源轮次无法唯一核实，正文不可用。')
  if (row?.markdown_status === 'evidence_missing') push('没有可导出的原句，正文不可用。')
  if (row?.parse_status === 'error') push('该来源轮次有解析失败记录，正文可能不可用。')
  if (row?.parse_status === 'warning') push('该来源轮次解析有告警，正文可能不完整。')
  const explainedMarkdown = new Set(['available', 'unsupported_format', 'sensitive_source', 'disabled', 'source_ambiguous', 'source_missing', 'evidence_missing'])
  if (row?.markdown_status && !explainedMarkdown.has(row.markdown_status)) push('暂时无法渲染 Markdown。')
  return notes
}

async function copyText(text, id) {
  if (!text) return
  const seq = ++copySeq
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(text)
    if (seq !== copySeq) return
    copyNotice.value = '已复制'
  } catch {
    if (seq !== copySeq) return
    copyNotice.value = '请手动复制'
  }
  copiedId.value = id
  copyTimer = setTimeout(() => { copiedId.value = null }, 2000)
}

function previewFileName(row) {
  if (!row) return ''
  return activeKind.value === 'material' ? (row.path || row.file_name || '未命名材料') : (row.source_file_name || '未记录来源文件')
}

const previewTitle = computed(() => {
  const row = activeRow.value
  if (!row) return ''
  const runNo = sourceRunNo(row)
  const run = runNo ? ` · 来源轮次 第 ${runNo} 轮` : ' · 来源轮次未记录'
  // 只有旧接口缺轮次、但记录了来源主键时才追加记录 ID，且保持「记录 ID」的措辞。
  const record = !runNo && row.evidence_run_id ? ` · 记录 ID #${row.evidence_run_id}` : ''
  return `${previewFileName(row)}${run}${record}`
})

const previewFailureTitle = computed(() => activeKind.value === 'material' ? '无法预览该材料' : '无法预览该证据')
const retryLabel = computed(() => activeKind.value === 'material' ? '重试当前材料' : '重试当前证据')
const emptyPreviewHint = computed(() => {
  if (listMode.value === 'materials') return materialsLoaded.value && !materials.value.length
    ? '本检查项目录下没有可用材料。' : '从材料列表选择要查看的文件。'
  if (evidenceLoaded.value && !rows.value.length) return '该检查项没有保存字段与原文。'
  return '请在材料列表中选择证据，查看原文件、排版后的正文或原文摘录。'
})

function close() {
  emit('close')
}

useModalFocus(sheet, () => props.open, () => leaveFocus() || close())
watch(viewKey, () => { focused.value = false })

function isCurrentTarget(runId, targetItemId) {
  return String(props.runId) === String(runId) && targetItemId === itemId()
}

function validateList(result, runId, targetItemId, field) {
  if (!Array.isArray(result?.[field]) ||
      (result.run_id != null && String(result.run_id) !== String(runId)) ||
      (result.item_id != null && String(result.item_id) !== String(targetItemId))) {
    throw new Error('无法核对材料列表与检查项，请刷新报告。')
  }
}

function isCurrentOpen(token) {
  return token === interactionSeq && props.open && itemId() && props.runId !== null && props.runId !== undefined
}

// 用户操作一旦发生，之前挂起的自动选择链就整体失效。
function beginUserAction() {
  interactionSeq += 1
  autoNote.value = ''
  return interactionSeq
}

function releasePreviewUrl() {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
  }
  matches.value = []
}

// 只保留当前来源的状态：切换来源/检查项/轮次、切页签、关闭和卸载都走同一个清理入口。
function resetPreview() {
  viewMode.value = ''
  previewSeq += 1
  previewController?.abort()
  previewController = null
  releasePreviewUrl()
  activeRow.value = null
  activeKind.value = 'evidence'
  previewLoading.value = false
  previewNote.value = ''
  previewFailure.value = null
}

function resetEvidence() {
  evidenceSeq += 1
  evidenceController?.abort()
  evidenceController = null
  rows.value = []
  canCompare.value = false
  evidenceError.value = ''
  evidenceLoading.value = false
  evidenceLoaded.value = false
  if (listMode.value === 'evidence') itemRunNo.value = null
}

function resetMaterials() {
  materialsSeq += 1
  materialsController?.abort()
  materialsController = null
  materialsTask = null
  materials.value = []
  materialsError.value = ''
  materialsLoading.value = false
  materialsLoaded.value = false
  if (listMode.value === 'materials') itemRunNo.value = null
}

function resetAll() {
  resetEvidence()
  resetMaterials()
  resetPreview()
  listMode.value = 'evidence'
  autoNote.value = ''
  itemRunNo.value = null
  copiedId.value = null
  copySeq += 1
  clearTimeout(copyTimer)
  reasonOpen.value = false
}

function isCurrentPreview(seq, controller, runId, targetItemId, sourceId, kind, mode) {
  return seq === previewSeq
    && !controller.signal.aborted
    && props.open
    && isCurrentTarget(runId, targetItemId)
    && activeRow.value?.id === sourceId
    && activeKind.value === kind
    && viewMode.value === mode
}

async function loadEvidence(token = interactionSeq) {
  const targetRunId = props.runId
  const targetItemId = itemId()
  if (!targetItemId || targetRunId === null || targetRunId === undefined) return
  if (evidenceLoading.value) return
  const seq = ++evidenceSeq
  evidenceController?.abort()
  const controller = new AbortController()
  evidenceController = controller
  rows.value = []
  canCompare.value = false
  evidenceError.value = ''
  evidenceLoaded.value = false
  if (listMode.value === 'evidence') itemRunNo.value = null
  evidenceLoading.value = true
  try {
    const result = await fetchItemEvidence(targetRunId, targetItemId, controller.signal)
    if (seq !== evidenceSeq || controller.signal.aborted || !isCurrentTarget(targetRunId, targetItemId) || !props.open) return
    validateList(result, targetRunId, targetItemId, 'evidences')
    // 归属核验通过后轮次和列表一起赋值：迟到或已取消的响应不会单独刷新轮次。
    canCompare.value = result?.can_compare === true
    // 材料清单可能先返回并已补上轮次；旧接口缺少 run_no 时不要把它清空。
    itemRunNo.value = positiveRunNo(result?.run_no) ?? itemRunNo.value
    rows.value = result.evidences
    evidenceLoaded.value = true
    void autoSelectFirstNative(token)
  } catch (err) {
    if (seq !== evidenceSeq || controller.signal.aborted) return
    evidenceError.value = readError(err, '读取检查项证据失败。')
  } finally {
    if (seq === evidenceSeq) evidenceLoading.value = false
  }
}

function loadMaterials(token = interactionSeq) {
  if (materialsTask) return materialsTask
  const targetRunId = props.runId
  const targetItemId = itemId()
  if (!targetItemId || targetRunId === null || targetRunId === undefined) return Promise.resolve(null)
  const seq = ++materialsSeq
  materialsController?.abort()
  const controller = new AbortController()
  materialsController = controller
  materials.value = []
  materialsError.value = ''
  materialsLoaded.value = false
  if (listMode.value === 'materials') itemRunNo.value = null
  materialsLoading.value = true
  const task = (async () => {
    try {
      const result = await fetchItemMaterials(targetRunId, targetItemId, controller.signal)
      if (seq !== materialsSeq || controller.signal.aborted || !isCurrentTarget(targetRunId, targetItemId) || !props.open) return null
      validateList(result, targetRunId, targetItemId, 'materials')
      itemRunNo.value = positiveRunNo(result?.run_no) ?? itemRunNo.value
      materials.value = result.materials
      materialsLoaded.value = true
      return result
    } catch (err) {
      if (seq !== materialsSeq || controller.signal.aborted) return null
      materialsError.value = readError(err, '读取本检查项全部材料失败。')
      return null
    } finally {
      if (seq === materialsSeq) materialsLoading.value = false
    }
  })()
  materialsTask = task
  // 在赋值之后再清理，避免同步异常时把已经结束的 Promise 永久留在缓存里。
  task.then(() => { if (materialsTask === task) materialsTask = null })
  return task
}

// 每次打开抽屉只自动选择一次：先证据，证据没有原生候选才查全部材料。
// 不回退到 Markdown；自动预览失败也只留给用户手动重试。
async function autoSelectFirstNative(token) {
  if (props.item?.initial_material_id || props.item?.initial_workbook_file || !isCurrentOpen(token)) return
  const field = props.item?.initial_field_name
  if (field) {
    const matches = rows.value.filter(row => row.field_name === field)
    if (matches.length === 1) {
      const row = matches[0]
      if (nativeAvailable(row)) return loadPreview(row, 'evidence', { auto: true, token })
      if (markdownAvailable(row)) return chooseMode(row, 'evidence', 'markdown')
    }
    autoNote.value = '无法唯一定位该字段的依据，请在材料栏核对。'
    return
  }
  const evidence = rows.value.find(nativeAvailable)
  if (evidence) {
    await loadPreview(evidence, 'evidence', { auto: true, token })
    return
  }
  if (!materialsLoaded.value && !materialsLoading.value) {
    autoNote.value = '审核证据中没有可预览的原文件，正在查找其他材料…'
  }
  const result = await loadMaterials(token)
  if (!isCurrentOpen(token)) return
  if (!result) {
    if (materialsError.value) autoNote.value = '全部材料清单读取失败，可在「全部材料」中重试。'
    return
  }
  const material = materials.value.find(nativeAvailable)
  if (!material) {
    if (!rows.value.some(markdownAvailable) && materials.value.length) listMode.value = 'materials'
    autoNote.value = rows.value.some(markdownAvailable) || materials.value.some(markdownAvailable)
      ? '无法预览原文件。请在材料栏点击「渲染 Markdown」阅读正文。'
      : '本检查项暂无可预览的材料。'
    return
  }
  autoNote.value = ''
  listMode.value = 'materials'
  await loadPreview(material, 'material', { auto: true, token })
}

// An archive shortcut is bound to one exact file. Never substitute the first
// result if the archive has been replaced or the file is no longer readable.
async function openDossierFile(id, token) {
  listMode.value = 'materials'
  const result = await loadMaterials(token)
  if (!result || !isCurrentOpen(token)) return
  const matches = materials.value.filter(row => id
    ? row.id === id
    : row.file_name === props.item.initial_workbook_file && row.evidence_run_id === props.runId)
  if (matches.length === 1) {
    const row = matches[0]
    if (nativeAvailable(row)) return loadPreview(row, 'material', { auto: true, token })
    if (markdownAvailable(row)) return chooseMode(row, 'material', 'markdown')
  }
  autoNote.value = '指定文档已变更或不可读取，请重新核对材料。'
}

function switchList(next) {
  if (next === listMode.value || (next !== 'evidence' && next !== 'materials')) return
  beginUserAction()
  resetPreview()
  listMode.value = next
  if (next === 'materials') {
    if (!materialsLoaded.value && !materialsLoading.value) void loadMaterials()
  } else if (!evidenceLoaded.value && !evidenceLoading.value) {
    void loadEvidence()
  }
}

function retryEvidence() {
  beginUserAction()
  resetPreview()
  void loadEvidence()
}

function retryMaterials() {
  beginUserAction()
  resetPreview()
  if (materialsTask) return
  if (props.item?.initial_material_id || props.item?.initial_workbook_file) {
    return void openDossierFile(props.item.initial_material_id, interactionSeq)
  }
  void loadMaterials()
}

async function describePreviewFailure(err) {
  const info = await readBlobErrorInfo(err, '无法生成源文件预览。')
  const serviceRequestId = err?.response?.data?.detail?.request_id
  const meta = PREVIEW_FAILURE_HINTS[info.code] || null
  let message = info.message
  let hint = meta?.hint || ''
  let retryable = Boolean(meta?.retryable)
  if (!info.status) {
    message = '网络异常或请求超时，未能取得源文件预览。'
    hint = '请检查网络后重试当前材料。'
    retryable = true
  } else if (info.status === 429) {
    hint = '平台当前繁忙，请按提示等待后重试当前材料。'
    retryable = true
  } else if (!meta && info.status === 503) {
    hint = '文档服务暂时不可用，恢复后可重试当前材料。'
    retryable = true
  } else if (!meta && info.status >= 500) {
    hint = '服务响应异常，请联系管理员核对服务版本与请求标识。'
    retryable = false
  } else if (!meta && (info.status === 401 || info.status === 403)) {
    hint = '登录状态已失效，请重新登录后再试。'
    retryable = false
  } else if (!meta && info.status === 404) {
    hint = '该轮次、检查项或材料已不存在，请刷新报告后重试。'
    retryable = false
  } else if (!meta) {
    hint = '请稍后重试；持续失败请联系管理员核对报告与材料。'
    retryable = false
  }
  return {
    title: previewFailureTitle.value,
    message,
    hint,
    code: info.code || '',
    requestId: typeof serviceRequestId === 'string' && /^[a-f0-9]{32}$/.test(serviceRequestId) ? serviceRequestId : '',
    retryable,
  }
}

function chooseMode(row, kind, mode) {
  if (!props.open || !row?.id || !availableModes(row, kind)[mode]) return
  beginUserAction()
  sidebar.value?.closeOnNarrow()
  if (mode === 'native') return void loadPreview(row, kind)
  if (viewMode.value === mode && activeRow.value?.id === row.id && activeKind.value === kind) return
  resetPreview()
  activeRow.value = row
  activeKind.value = kind
  viewMode.value = mode
}

async function loadPreview(row, kind, { auto = false, token = interactionSeq } = {}) {
  if (!props.open || !row?.id || !nativeAvailable(row) || !itemId()) return
  if (auto && !isCurrentOpen(token)) return
  if ((previewLoading.value || previewUrl.value) && activeRow.value?.id === row.id && activeKind.value === kind && viewMode.value === 'native') return
  resetPreview()
  const targetRunId = props.runId
  const targetItemId = itemId()
  const seq = ++previewSeq
  previewController?.abort()
  const controller = new AbortController()
  previewController = controller
  activeRow.value = row
  activeKind.value = kind
  viewMode.value = 'native'
  previewLoading.value = true
  previewFailure.value = null
  try {
    const result = await fetchSourcePreview(targetRunId, targetItemId, row.id, controller.signal)
    if (!isCurrentPreview(seq, controller, targetRunId, targetItemId, row.id, kind, 'native')) return
    if (result.blob?.type?.split(';')[0].toLowerCase() !== 'application/pdf' || !result.blob.size) {
      previewFailure.value = {
        title: previewFailureTitle.value,
        code: 'service_response_invalid',
        message: '预览接口未返回有效的 PDF 文件。',
        ...PREVIEW_FAILURE_HINTS.service_response_invalid,
      }
      return
    }
    previewUrl.value = URL.createObjectURL(result.blob)
    matches.value = Array.isArray(result.matches) ? result.matches : []
    previewNote.value = PREVIEW_NOTES[result.status] || ''
  } catch (err) {
    if (!isCurrentPreview(seq, controller, targetRunId, targetItemId, row.id, kind, 'native')) return
    const failure = await describePreviewFailure(err)
    // 解码 Blob 正文是异步的；期间用户可能已经切走，必须再判定一次。
    if (!isCurrentPreview(seq, controller, targetRunId, targetItemId, row.id, kind, 'native')) return
    previewFailure.value = failure
  } finally {
    if (seq === previewSeq) previewLoading.value = false
  }
}

function retryPreview() {
  const row = activeRow.value
  if (row) void loadPreview(row, activeKind.value)
}

watch(
  () => [props.open, props.runId, props.item?.review_item_id, props.item?.initial_material_id,
    props.item?.initial_field_name, props.item?.initial_workbook_file],
  ([open]) => {
    beginUserAction()
    resetAll()
    focused.value = false
    listOpen.value = open
    if (open && itemId() && props.runId != null) {
      if (props.item.initial_material_id || props.item.initial_workbook_file) {
        void openDossierFile(props.item.initial_material_id, interactionSeq)
      }
      else void loadEvidence(interactionSeq)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  interactionSeq += 1
  resetAll()
  positions.clear()
})
</script>

<style scoped>
.source-active {
  border-color: var(--color-primary);
}
.reader-window { overflow: hidden; }
.reader-focused { padding-block: .25rem; background: var(--color-canvas); }
@media (max-height: 32rem) {
  header {
    max-height: 36dvh;
    overflow-y: auto;
  }
  .reader-window { overflow-y: auto; }
  .reader-window > :deep(*) { min-height: 15rem; }
}
</style>
