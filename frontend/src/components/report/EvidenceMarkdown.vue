<template>
  <section class="flex min-h-0 min-w-0 flex-1 flex-col bg-white" aria-label="材料正文" :aria-busy="loading">
    <div v-if="documentData" class="reader-tools flex shrink-0 flex-wrap items-center gap-2 border-b border-[color:var(--color-hair)] px-3 py-2 sm:px-5">
      <Button
        v-if="outline.length" type="button" variant="outline"
        :aria-expanded="outlineOpen" aria-controls="reader-outline" @click="outlineOpen = !outlineOpen"
      ><List data-icon="inline-start" aria-hidden="true" />目录</Button>
      <NativeSelect v-model.number="fontSize" aria-label="正文字号" class="shrink-0">
        <NativeSelectOption v-for="value in [14, 16, 18, 20, 24]" :key="value" :value="value">字号 {{ value }}</NativeSelectOption>
      </NativeSelect>
      <Button type="button" variant="outline" class="min-w-11 max-md:ml-auto" aria-label="下载 Markdown" title="下载 Markdown" @click="download">
        <Download data-icon="inline-start" aria-hidden="true" /><span class="hidden sm:inline">下载 Markdown</span>
      </Button>
      <div class="flex min-w-0 items-center gap-1 max-md:w-full md:ml-auto md:w-[min(26rem,46%)]">
        <Input
          v-model="query" class="flex-1 max-sm:text-base"
          type="search" maxlength="128" placeholder="在正文中查找" aria-label="在正文中查找"
          @keydown="searchKey"
        />
        <span v-if="query" class="num px-1 text-xs text-[color:var(--color-muted)]" aria-live="polite">
          {{ hits.length ? cursor + 1 : 0 }}/{{ hits.length }}{{ hits.length === 500 ? '+' : '' }}
        </span>
        <ButtonGroup aria-label="切换正文搜索结果">
          <Button variant="outline" size="icon" type="button" :disabled="!hits.length" aria-label="上一个搜索结果" @click="move(-1)"><ChevronUp data-icon="inline-start" aria-hidden="true" /></Button>
          <Button variant="outline" size="icon" type="button" :disabled="!hits.length" aria-label="下一个搜索结果" @click="move(1)"><ChevronDown data-icon="inline-start" aria-hidden="true" /></Button>
        </ButtonGroup>
      </div>
    </div>
    <ReadingLoading v-if="loading" :label="phase === 'layout' ? '正在渲染 Markdown…' : '正在读取正文…'" />
    <div v-else-if="failure" role="alert" class="m-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
      <p>{{ failure }}</p>
      <Button v-if="retryable" type="button" variant="secondary" class="mt-3" :disabled="delay> 0" @click="load">
        {{ delay ? delay + ' 秒后可重试' : '重试读取' }}
      </Button>
    </div>
    <template v-else-if="documentData">
      <nav v-if="outlineOpen" id="reader-outline" aria-label="正文目录" class="max-h-[min(25dvh,12rem)] shrink-0 overflow-auto border-b border-slate-200 bg-slate-50 p-2">
        <Button variant="link" size="sm" v-for="heading in outline" :key="heading.index" type="button"
          class="block w-full truncate px-2 py-1.5 text-left text-sm enabled:hover:bg-accent"
          :style="{ paddingLeft: heading.level * 10 + 'px' }" @click="jump(heading.index)">
          {{ documentData.lines[heading.index] }}
        </Button>
      </nav>
      <div ref="pane" tabindex="0" aria-label="Markdown 阅读区" role="region" :style="{ fontSize: fontSize / 16 + 'rem' }" class="reader min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-4 sm:px-6">
        <p class="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-500">
          这里显示的是重新排版的正文。图表、签章和原句请以原文件为准。{{ hasWarnings ? '部分内容可能未能提取。' : '' }}
        </p>
        <template v-for="(block, i) in documentData.blocks" :key="i">
          <div v-if="block.type === 'table'" class="my-4 max-w-full overflow-x-auto" :data-table="i" tabindex="0" role="region" aria-label="正文表格">
            <table>
              <thead><tr><th v-for="index in block.header" :key="index"><Line :index="index" /></th></tr></thead>
              <tbody>
                <tr v-for="(rowCells, r) in block.rows" :key="r">
                  <td v-for="index in rowCells" :key="index"><Line :index="index" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <component :is="'h' + block.level" v-else-if="block.type === 'heading'" :data-heading="block.index"
            class="mb-2 mt-5 font-semibold" :class="block.level <= 2 ? 'text-[1.25em]' : 'text-[1.125em]'">
            <Line :index="block.index" />
          </component>
          <p v-else :style="{ paddingLeft: Math.min(block.depth || 0, 8) * 12 + 'px' }" class="mb-2 leading-[1.75] text-[color:var(--color-ink-soft)]">
            <span v-if="block.marker" class="mr-2 text-blue-600">{{ block.marker }}</span><Line :index="block.index" />
          </p>
        </template>
      </div>
    </template>
  </section>
</template>

<script setup>
import { ButtonGroup } from '@/components/ui/button-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronUp, ChevronDown, Download, List } from 'lucide-vue-next'
import { fetchSourceMarkdown } from '../../api'
import { readErrorInfo, saveBlob } from '../../lib/format'
import { downloadName, searchReading } from '../../lib/evidenceMarkdown'
import { captureReading, restoreReading } from '../../lib/readerPositions'
import ReadingLoading from './ReadingLoading.vue'

const props = defineProps({ runId: [Number, String], itemId: [Number, String], row: Object, position: Object })
const fontSize = ref(props.position.fontSize || 16)
const pane = ref(null)
const loading = ref(true)
const phase = ref('request')
const failure = ref('')
const retryable = ref(false)
const delay = ref(0)
const controller = new AbortController()
const documentData = shallowRef(null)
const hasWarnings = ref(false)
const query = ref('')
const cursor = ref(0)
const outlineOpen = ref(false)
const outline = computed(() => documentData.value?.blocks.filter(block => block.type === 'heading') || [])
const hits = computed(() => searchReading(documentData.value?.lines || [], query.value))
const selected = computed(() => hits.value[cursor.value])
let raw = ''
let filename = ''
let worker
let timeout
let timer

function Line({ index }) {
  const text = documentData.value.lines[index]
  const hit = selected.value
  if (hit?.index !== index) return text
  const end = hit.start + query.value.length
  return [text.slice(0, hit.start), h('mark', text.slice(hit.start, end)), text.slice(end)]
}

function searchKey(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    move(event.shiftKey ? -1 : 1)
  } else if (event.key === 'Escape' && query.value) {
    event.preventDefault()
    event.stopPropagation()
    query.value = ''
  }
}

function move(step) {
  if (hits.value.length) cursor.value = (cursor.value + step + hits.value.length) % hits.value.length
}
watch(fontSize, async () => {
  if (!pane.value) return
  const current = captureReading(pane.value)
  await nextTick()
  restoreReading(pane.value, current)
})
watch(query, () => { cursor.value = 0 })
watch(selected, async () => {
  await nextTick()
  pane.value?.querySelector('mark')?.scrollIntoView({ block: 'center', inline: 'nearest' })
})
async function jump(index) {
  outlineOpen.value = false
  await nextTick()
  pane.value?.focus({ preventScroll: true })
  pane.value?.querySelector('[data-heading="' + index + '"]')?.scrollIntoView({ block: 'start' })
}

function resetReading() {
  documentData.value = null
  hasWarnings.value = false
  query.value = ''
  cursor.value = 0
  outlineOpen.value = false
  raw = ''
  filename = ''
}

function restorePosition() {
  if (!pane.value || controller.signal.aborted) return
  restoreReading(pane.value, props.position)
  for (const [index, left] of props.position.tables || []) {
    const table = pane.value.querySelector('[data-table="' + index + '"]')
    if (table) table.scrollLeft = left
  }
}

function finish(message = '') {
  clearTimeout(timeout)
  worker?.terminate()
  worker = null
  failure.value = message
  if (message) resetReading()
  loading.value = false
  phase.value = 'request'
  if (!message) nextTick(restorePosition)
}

async function load() {
  if (delay.value || controller.signal.aborted) return
  loading.value = true
  phase.value = 'request'
  failure.value = ''
  retryable.value = false
  resetReading()
  const { runId, itemId, row } = props
  try {
    const data = await fetchSourceMarkdown(runId, itemId, row.id, controller.signal)
    if (controller.signal.aborted) return
    if (String(data?.run_id) !== String(runId) || String(data?.item_id) !== String(itemId)
        || data?.evidence_id !== row.id || !data.evidence_run_id || data.evidence_run_id !== row.evidence_run_id
        || typeof data.markdown !== 'string' || !data.markdown.trim()) {
      finish('无法核对正文与证据来源，请刷新报告。')
      return
    }
    raw = data.markdown
    filename = downloadName(data.file_name)
    hasWarnings.value = Boolean(data.warnings?.length)
    worker = new Worker(new URL('../../lib/evidenceMarkdown.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data: result }) => {
      if (controller.signal.aborted) return
      if (!result.error) documentData.value = result
      finish(result.error)
    }
    worker.onerror = () => finish('Markdown 渲染失败，请稍后重新打开这份材料。')
    phase.value = 'layout'
    timeout = setTimeout(() => finish('Markdown 渲染超时，请稍后重新打开这份材料。'), 8000)
    worker.postMessage(raw)
  } catch (error) {
    if (controller.signal.aborted) return
    const info = readErrorInfo(error, '读取正文失败')
    retryable.value = info.status === 429 || (info.status === 503 && info.code !== 'service_configuration_error')
      || info.status === 504 || error.code === 'ERR_NETWORK' || error.code === 'ECONNABORTED'
    if (retryable.value && info.retryAfter) {
      delay.value = Math.ceil(info.retryAfter)
      timer = setInterval(() => { if (--delay.value <= 0) clearInterval(timer) }, 1000)
    }
    const message = info.code ? info.message : '暂时无法读取正文，请稍后再试。'
    finish([message, info.code, info.requestId, error.response?.data?.detail?.request_id].filter(Boolean).join(' · '))
  }
}

function download() {
  if (raw && documentData.value) saveBlob(new Blob([raw], { type: 'text/markdown;charset=utf-8' }), filename)
}
onMounted(load)
onBeforeUnmount(() => {
  if (pane.value && documentData.value) {
    const tables = [...pane.value.querySelectorAll('[data-table]')]
      .filter(node => node.scrollLeft).slice(0, 16).map(node => [Number(node.dataset.table), node.scrollLeft])
    Object.assign(props.position, captureReading(pane.value), { fontSize: fontSize.value, tables })
  }
  controller.abort()
  clearTimeout(timeout)
  clearInterval(timer)
  worker?.terminate()
  raw = ''
  documentData.value = null
})
</script>

<style scoped>
.reader { overflow-wrap: anywhere; white-space: pre-wrap; }
.reader mark { background: #fde68a; color: var(--color-ink); }
.reader-tools { max-height: 32dvh; overflow-y: auto; }
.reader table { border-collapse: collapse; font-size: 1em; text-align: left; white-space: normal; }
.reader th, .reader td { min-width: 5rem; max-width: 24rem; padding: 7px 10px; border: 1px solid var(--color-hair); vertical-align: top; }
.reader th { background: var(--color-hover); color: var(--color-ink-soft); }
.reader tr:nth-child(even) { background: var(--color-canvas); }
</style>
