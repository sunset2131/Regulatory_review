<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-auto p-2 sm:p-4" aria-label="工作簿阅读区" role="region">
    <div class="flex flex-wrap items-center gap-2">
      <Tabs class="min-w-0 flex-1 overflow-x-auto" :model-value="sheet.sheet_name" @update:model-value="select">
        <TabsList aria-label="切换工作表">
          <TabsTrigger v-for="s in book.sheets" :key="s.sheet_id" :value="s.sheet_name">
            <Sheet data-icon="inline-start" />{{ s.sheet_name }}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <NativeSelect v-if="book.sheets.length > 1" class="max-w-44" aria-label="定位工作表"
        :model-value="sheet.sheet_name" @update:model-value="select">
        <NativeSelectOption v-for="s in book.sheets" :key="s.sheet_id" :value="s.sheet_name">{{ s.sheet_name }}</NativeSelectOption>
      </NativeSelect>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <span class="max-w-full break-all text-sm font-semibold">{{ sheet.sheet_name }}</span>
      <Badge variant="secondary" v-if="sheet.rows.length">{{ sheet.rows.length }} 行 × {{ sheet.columns.length }} 列</Badge>
      <span v-if="sheet.actual_range" class="num text-xs text-muted-foreground">{{ sheet.actual_range }}</span>
      <div v-if="sheet.rows.length" class="flex min-w-0 items-center gap-1 sm:ml-auto">
        <Input v-model="state.query" class="min-w-0 sm:w-44" placeholder="查找当前表已读内容" aria-label="查找当前表已读内容"
          type="search" maxlength="128" @keydown.enter.prevent="move($event.shiftKey ? -1 : 1)" />
        <span v-if="state.query" class="num whitespace-nowrap text-xs" aria-live="polite">{{ hits.length ? cursor+1 : 0 }}/{{ hits.length }}{{ hits.length === 500 ? '+' : '' }}</span>
        <Button v-for="n in [-1,1]" :key="n" variant="ghost" size="icon" :disabled="!hits.length" :aria-label="n < 0 ? '上一处' : '下一处'" @click="move(n)">
          <component :is="n < 0 ? ChevronUp : ChevronDown" data-icon="inline-start" />
        </Button>
      </div>
      <Button v-if="sheet.rows.length" variant="outline" :aria-pressed="wrap" @click="wrap = !wrap">
        <WrapText data-icon="inline-start" />{{ wrap ? '取消换行' : '自动换行' }}
      </Button>
      <slot />
    </div>
    <div v-if="notice" class="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-sm" role="status">
      <span>{{ notice }}</span>
      <Button v-if="windowed" size="sm" variant="outline" @click="emit('read', null)">返回整本</Button>
      <Button v-if="previous" size="sm" variant="outline" @click="emit('read', previous, true)">上一段</Button>
      <Button v-if="pending.length" size="sm" variant="outline" @click="emit('read', pending[0], false, pending.slice(1))">继续读取 {{ pending[0].range }}</Button>
    </div>
    <div ref="grid" class="sheet-grid flex min-h-44 min-w-0 overflow-hidden flex-1 flex-col rounded-xl border border-border" :class="{ wrapped: wrap }">
      <Table v-if="sheet.rows.length" container-class="min-h-0 flex-1" class="border-separate border-spacing-0" :aria-label="sheet.sheet_name">
        <TableHeader>
          <TableRow><TableHead scope="col">行号</TableHead>
            <TableHead v-for="c in sheet.columns" :key="c.column_index" scope="col">{{ c.column_letter }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in rows" :key="row.n">
            <th scope="row" class="num">{{ row.n }}</th>
            <template v-for="(c,i) in row.cells" :key="c.address">
              <TableCell v-if="!c.skip" :data-cell="c.address" :colspan="c.colspan" :rowspan="c.rowspan"
                :class="{ found: hit?.address === c.address }">
                <button v-if="c.cell || c.hint" type="button" :title="c.address + ' · 查看完整内容'"
                  class="block w-full cursor-zoom-in px-3 py-2 text-left hover:bg-accent"
                  :style="{ minWidth: Math.max(6, Math.min(22, (sheet.columns[i].width_chars || 14) * 0.52)) + 'rem' }"
                  @click="selected = c">{{ c.hint || c.text || '—' }}</button>
              </TableCell>
            </template>
          </TableRow>
        </TableBody>
      </Table>
      <div v-if="pictures.length" class="flex flex-wrap items-start justify-center gap-2 overflow-auto p-2"
        :class="sheet.rows.length ? 'max-h-40 border-t border-border' : 'flex-1'">
        <button v-for="image in pictures" :key="image.key" class="min-w-0 cursor-zoom-in" @click="emit('zoom', image)">
          <span class="mb-1 block text-left text-xs text-muted-foreground">{{ image.label }}</span>
          <img :src="image.url" :alt="image.label" loading="lazy" class="mx-auto max-w-full rounded-lg" :class="{ 'max-h-24': sheet.rows.length }" />
        </button>
      </div>
      <EmptyState v-if="!sheet.rows.length && !pictures.length" title="当前范围没有可显示的单元格或图片" />
    </div>
    <div v-if="sheet.rows.length" class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>第 {{ rows[0]?.n }}–{{ rows.at(-1)?.n }} 行<span class="hidden sm:inline"> · 点击单元格查看完整内容</span></span>
      <div v-if="pages > 1" class="flex items-center gap-2">
        <Button variant="outline" size="sm" :disabled="!state.page" @click="turn(-1)">上一页</Button>
        {{ state.page+1 }} / {{ pages }}
        <Button variant="outline" size="sm" :disabled="state.page+1 >= pages" @click="turn(1)">下一页</Button>
      </div>
    </div>
    <AppModal :model-value="!!selected" :title="sheet.sheet_name + ' · ' + (selected?.merge || selected?.address)" @update:model-value="selected = null">
      <p class="whitespace-pre-wrap break-words leading-7">{{ selected?.hint || selected?.text || '空单元格' }}</p>
      <p v-if="selected?.cell?.raw != null && selected.cell.raw !== selected.text" class="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">原始值 {{ selected.cell.raw }}</p>
    </AppModal>
  </div>
</template>
<script setup>
import { computed, inject, ref, nextTick, watch, onBeforeUnmount, onMounted } from 'vue'
import { ChevronUp, ChevronDown, Sheet, WrapText } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableRow, TableBody, TableCell, TableHead, TableHeader } from '@/components/ui/table'
import EmptyState from '@/components/ui/EmptyState.vue'
import AppModal from '@/components/ui/AppModal.vue'
import { preferenceKey } from '@/lib/readingPreferences'
import { rowLimit, searchSheet, pageGrid, readingWindows } from '@/lib/readingSheet'
const props = defineProps({ book: Object, position: Object, windowed: Boolean, focused: Boolean, remaining: Array, previous: Object })
const emit = defineEmits(['zoom','read'])
const searches = new Map()
const saved = props.position.sheets ||= new Map()
const active = ref(props.position.active)
const sheet = computed(() => props.book.sheets.find(s => s.sheet_name === active.value) || props.book.sheets[0])
const preferences = inject(preferenceKey)
const wrap = computed({ get: () => preferences.wrap, set: value => { preferences.wrap = value } })
const grid = ref(null)
const selected = ref(null)
const state = ref({ page: 0, query: '' })
const cursor = ref(0)
const pages = computed(() => Math.ceil(sheet.value.rows.length / rowLimit(sheet.value)))
const rows = computed(() => pageGrid(sheet.value, state.value.page))
const hits = computed(() => searchSheet(sheet.value, state.value.query))
const hit = computed(() => hits.value[cursor.value])
const pending = computed(() => readingWindows(props.remaining, sheet.value))
const notice = computed(() => {
  if (pending.value.length || props.windowed) return '仅搜索、下载当前范围。'
  if (props.book.sheets.some(s => s.next_ranges.length)) return '其他工作表还有未读区域，下载仅含当前范围。'
  if (props.book.partial || props.book.warnings.length) return '部分内容可能未显示，请核对原文件。'
  return ''
})
const pictures = computed(() => [...props.book.images.values()].flatMap(image => image.refs
  .filter(ref => ref.source_location?.sheet_name === sheet.value.sheet_name)
  .map(ref => ({ url: image.url, key: ref.occurrence_id, label: [sheet.value.sheet_name, ref.source_location.cell_address].filter(Boolean).join(' · ') }))))
function scroll() { return grid.value?.querySelector('.table-scroll') }
function key() { return sheet.value.sheet_name + ':' + sheet.value.sheet_id + ':' + sheet.value.actual_range }
function save() {
  props.position.active = sheet.value.sheet_name
  searches.set(key(), state.value.query)
  if (saved.size >= 100) saved.delete(saved.keys().next().value)
  saved.set(key(), { page: state.value.page, cursor: cursor.value, top: scroll()?.scrollTop, left: scroll()?.scrollLeft })
}
async function select(name) {
  if (name) { save(); active.value = name }
  const old = saved.get(key())
  state.value = { page: Math.max(0, Math.min(old?.page || 0, pages.value - 1)), query: searches.get(key()) || '' }
  cursor.value = Math.max(0, Math.min(old?.cursor || 0, hits.value.length - 1))
  await nextTick()
  scroll()?.scrollTo(old?.left || 0, old?.top || 0)
  grid.value?.parentElement?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}
function turn(n) {
  state.value.page += n
  if (scroll()) scroll().scrollTop = 0
}
async function move(step) {
  if (!hits.value.length) return
  cursor.value = (cursor.value + step + hits.value.length) % hits.value.length
  state.value.page = Math.floor(hit.value.index / rowLimit(sheet.value))
  await nextTick()
  grid.value?.querySelector('.found')?.scrollIntoView({ block: 'center', inline: 'center' })
}
watch(() => state.value.query, () => { cursor.value = 0; move(0) }, { flush: 'sync' })
watch(() => props.focused, async () => {
  const node = scroll()
  if (!node) return
  const { scrollLeft, scrollTop } = node
  await nextTick()
  node.scrollTo(scrollLeft, scrollTop)
})
onMounted(() => select())
onBeforeUnmount(save)
</script>
<style scoped>
.sheet-grid :deep(th), .sheet-grid :deep(td) { border-bottom: 1px solid var(--color-hair); border-right: 1px solid var(--color-hair); }
.sheet-grid :deep(th) { position: sticky; background: var(--color-canvas); color: var(--color-ink-soft); padding: .5rem .75rem; text-align: center; white-space: nowrap; }
.sheet-grid :deep(thead th) { top: 0; z-index: 2; }
.sheet-grid :deep(th:first-child) { left: 0; min-width: 4rem; z-index: 1; }
.sheet-grid :deep(thead th:first-child) { z-index: 3; }
.sheet-grid :deep(td) { padding: 0; min-width: 5rem; }
.sheet-grid :deep(td button) { white-space: pre; max-width: 60rem; overflow: hidden; text-overflow: ellipsis; }
.sheet-grid.wrapped :deep(td button) { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 25rem; }
.sheet-grid :deep(td.found) { background: var(--color-warn-soft); box-shadow: inset 0 0 0 2px var(--color-primary); }
.sheet-grid :deep(.table-scroll) { scroll-padding: 3rem 0 0 4rem; }
</style>
