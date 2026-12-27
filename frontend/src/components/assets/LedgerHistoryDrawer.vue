<template>
  <Dialog :open="open" @update:open="value => { if (!value) close() }">
    <DialogPortal force-mount>
      <div
        v-if="open"
        class="overlay-enter fixed inset-0 z-[75] flex justify-end bg-[color:var(--color-overlay)]"
        @click.self="close"
      >
        <section
          ref="sheet"
          class="drawer-sheet flex h-full w-full min-w-0 max-w-[1040px] flex-col overflow-y-auto bg-card shadow-xl"
          role="dialog"
          data-close-on-back
          aria-modal="true"
          aria-label="正式台账修改历史"
          tabindex="-1"
        >
          <DialogHeader class="shrink-0 flex-row items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div class="min-w-0">
              <DialogTitle class="text-base">正式台账修改历史</DialogTitle>
              <DialogDescription class="mt-1">与当前查看的审核轮次无关。时间按北京时间展示。</DialogDescription>
            </div>
            <DialogClose as-child>
              <Button type="button" variant="ghost" size="icon" aria-label="关闭"><X aria-hidden="true" /></Button>
            </DialogClose>
          </DialogHeader>

          <!-- 常用筛选：材料域、清单、来源；其余收进更多筛选 -->
          <div class="shrink-0 border-b border-border px-4 py-3">
            <div class="flex min-w-0 flex-wrap items-end gap-2.5">
              <Field class="min-w-0 basis-32 grow gap-1">
                <FieldLabel for="ledger-domain">材料域</FieldLabel>
                <NativeSelect
                  id="ledger-domain"
                  v-model="domain"
                  class="w-full"
                  :disabled="domainFixed"
                  :title="domainFixed ? `该系统只有${reviewDomainLabel(domain)}材料` : undefined"
                  @change="onDomainChange"
                >
                  <NativeSelectOption v-for="option in domainOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field v-if="domain !== 'all'" class="min-w-0 basis-40 grow gap-1">
                <FieldLabel for="ledger-table">清单</FieldLabel>
                <NativeSelect id="ledger-table" v-model="tableCode" class="w-full" :disabled="catalogLoading" @change="onFilterChange">
                  <NativeSelectOption value="">全部清单</NativeSelectOption>
                  <NativeSelectOption v-for="table in catalogTables" :key="table.table_code" :value="table.table_code">
                    {{ table.table_name }}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field class="min-w-0 basis-36 grow gap-1">
                <FieldLabel for="ledger-source">来源</FieldLabel>
                <NativeSelect id="ledger-source" v-model="sourcePreset" class="w-full" @change="onFilterChange">
                  <NativeSelectOption v-for="option in SOURCE_PRESETS" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
              <Button type="button" variant="secondary" :aria-expanded="showMore" @click="showMore = !showMore">
                <SlidersHorizontal data-icon="inline-start" />
                更多筛选
                <ChevronDown data-icon="inline-end" :class="showMore && 'rotate-180'" />
              </Button>
              <Button type="button" variant="ghost" :disabled="loading" @click="resetAndLoad">
                重置
              </Button>
            </div>

            <div v-if="showMore" class="mt-3 grid grid-cols-1 gap-2.5 border-t border-border pt-3 min-[360px]:grid-cols-2 lg:grid-cols-4">
              <Field class="min-w-0 gap-1">
                <FieldLabel for="ledger-operator">操作者</FieldLabel>
                <Input id="ledger-operator" :model-value="operator" type="text" maxlength="200" placeholder="完整名称，精确匹配" @update:model-value="onTextFilter" />
              </Field>
              <Field class="min-w-0 gap-1">
                <FieldLabel for="ledger-action">操作类型</FieldLabel>
                <NativeSelect id="ledger-action" v-model="actionKind" class="w-full" @change="onFilterChange">
                  <NativeSelectOption v-for="option in ACTION_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field class="min-w-0 gap-1">
                <FieldLabel for="ledger-from">开始日期</FieldLabel>
                <Input id="ledger-from" v-model="dateFrom" type="date" :max="dateTo || undefined" @change="onFilterChange" />
              </Field>
              <Field class="min-w-0 gap-1">
                <FieldLabel for="ledger-to">结束日期</FieldLabel>
                <Input id="ledger-to" v-model="dateTo" type="date" :min="dateFrom || undefined" @change="onFilterChange" />
              </Field>
              <p class="text-xs leading-4 text-muted-foreground sm:col-span-2 lg:col-span-4">
                日期按北京时间自然日筛选；操作者为完整名称，精确匹配。
              </p>
            </div>

            <p v-if="domainFixed" class="mt-2 text-xs text-muted-foreground">
              该系统只有 {{ reviewDomainLabel(domain) }}材料，材料域已固定。
            </p>
            <p v-else-if="domain === 'all'" class="mt-2 text-xs text-muted-foreground">
              查看全部域时按清单筛选需先选择具体材料域。
            </p>
            <Alert v-if="catalogError" variant="destructive" class="mt-2">
              <AlertCircle />
              <AlertDescription class="flex flex-wrap items-center gap-2">
                {{ catalogError }}
                <Button type="button" variant="outline" size="sm" @click="loadCatalog(domain)">重试</Button>
              </AlertDescription>
            </Alert>
          </div>

          <div class="min-h-48 flex-none px-4 py-4 sm:flex-1 sm:overflow-y-auto">
            <div v-if="loading" role="status" aria-label="正在读取修改历史" class="space-y-3">
              <Skeleton v-for="n in 4" :key="n" class="h-32" />
            </div>

            <Alert v-else-if="error" variant="destructive">
              <AlertCircle />
              <AlertDescription class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p>{{ error }}</p>
                  <p v-if="errorInfo?.status === 503">正式台账历史需要 PostgreSQL，且数据库结构已升级。</p>
                </div>
                <Button type="button" variant="outline" size="sm" @click="loadHistory()">重试</Button>
              </AlertDescription>
            </Alert>

            <Empty v-else-if="!groups.length" class="px-2 py-5">
              <EmptyHeader>
                <EmptyMedia variant="icon"><History /></EmptyMedia>
                <EmptyTitle>当前筛选下没有正式台账修改历史</EmptyTitle>
                <EmptyDescription>
                  {{ sourcePreset === 'manual' ? '当前只看接口/直连写入，可切换到全部来源查看材料导入。' : '可调整材料域、来源或时间范围后重试。' }}
                </EmptyDescription>
              </EmptyHeader>
              <Button v-if="sourcePreset === 'manual'" type="button" variant="outline" size="sm" @click="showAllSources">
                查看全部来源
              </Button>
            </Empty>

            <div v-else class="flex flex-col gap-3">
              <p class="text-xs text-muted-foreground">
                本页字段变更 {{ rows.length }} 条，合并为 {{ groups.length }} 次操作{{ total > LIMIT ? '；同一操作可能跨页，仅合并本页' : '' }}。
              </p>
              <Card v-for="group in groups" :key="group.key" as="article" class="gap-0 p-3.5">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <Badge :variant="SOURCE_VARIANTS[group.first.source_type] || 'neutral'">
                        {{ ledgerSourceLabel(group.first.source_type) }}
                      </Badge>
                      <Badge :variant="actionVariant(group.first.operation)">
                        {{ ledgerActionText(group.first.operation) }}
                      </Badge>
                      <span class="text-sm font-semibold text-slate-800">{{ group.first.table_name || group.first.table_code }}</span>
                      <span class="text-xs text-muted-foreground">记录 #{{ group.first.record_id }}</span>
                      <Badge v-if="domain === 'all'" variant="outline">{{ reviewDomainLabel(group.first.review_domain) }}</Badge>
                    </div>
                    <p class="mt-1 text-xs leading-4 text-muted-foreground">
                      <span class="num">{{ formatAuditTime(group.first.created_at) }}</span> 北京时间
                      <span class="px-1 text-slate-300">·</span>操作者 {{ group.first.operator }}
                      <span class="px-1 text-slate-300">·</span>本页 {{ group.rows.length }} 项字段变更
                      <span class="px-1 text-slate-300">·</span>v{{ group.first.version }}
                    </p>
                  </div>
                  <div class="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <Button
                      v-if="group.rows.length > FIELD_PREVIEW"
                      type="button"
                      variant="secondary" size="sm"
                      @click="openFieldsModal(group)"
                    >
                      查看{{ ledgerActionText(group.first.operation) }} {{ group.rows.length }} 项
                    </Button>
                    <Button type="button" variant="secondary" size="sm" @click="openDetails(group)">
                      查看详情
                    </Button>
                  </div>
                </div>

                <div class="mt-2.5 space-y-2">
                  <div
                    v-for="row in visibleRows(group)"
                    :key="row.id"
                    class="rounded-lg border border-slate-200/70 bg-slate-50/50 p-2.5"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <p class="text-xs font-semibold text-slate-700">{{ row.field_label || row.field_code }}</p>
                      <span class="text-xs text-muted-foreground">{{ row.field_code }}</span>
                    </div>
                    <div class="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div class="min-w-0 rounded-md border border-rose-100/80 bg-rose-50/50 px-2 py-1.5">
                        <p class="text-xs font-semibold text-rose-400">变更前</p>
                        <p class="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-rose-700" :class="isValueClamped(row) && 'line-clamp-3'">
                          {{ displayValue(row.old_value, row, 'old') }}
                        </p>
                      </div>
                      <div class="min-w-0 rounded-md border border-emerald-100/80 bg-emerald-50/50 px-2 py-1.5">
                        <p class="flex items-center gap-1 text-xs font-semibold text-emerald-500">
                          <ArrowRight :size="10" />
                          变更后
                        </p>
                        <p class="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-emerald-800" :class="isValueClamped(row) && 'line-clamp-3'">
                          {{ displayValue(row.new_value, row, 'new') }}
                        </p>
                      </div>
                    </div>
                    <Button
                      v-if="hasLongValue(row)"
                      type="button"
                      size="sm"
                      variant="link"
                      class="px-0"
                      :aria-expanded="valueOpen(row.id)"
                      @click="toggleValue(row.id)"
                    >
                      {{ valueOpen(row.id) ? '收起完整值' : '展开完整值' }}
                    </Button>
                  </div>

                </div>

              </Card>
            </div>
          </div>

          <DialogFooter class="shrink-0 flex-row flex-wrap items-center border-t border-border px-4 py-2">
            <Pagination
              aria-label="修改历史分页"
              :page="currentPage"
              :items-per-page="LIMIT"
              :total="total"
              :disabled="loading"
              :sibling-count="1"
              show-edges
              class="flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"
              @update:page="setPage"
            >
              <span class="tabular-nums" aria-live="polite">
                <template v-if="!loading">共 {{ total }} 条字段变更 · 第 {{ currentPage }}/{{ pageCount }} 页</template>
              </span>
              <PaginationContent v-slot="{ items }" class="flex-wrap">
                <PaginationPrevious aria-label="上一页" size="sm" class="max-sm:size-8 max-sm:p-0!">
                  <ChevronLeft class="sm:hidden" aria-hidden="true" /><span class="hidden sm:inline">上一页</span>
                </PaginationPrevious>
                <template v-for="(item, index) in items" :key="item.type === 'page' ? item.value : `gap-${index}`">
                  <PaginationItem
                    v-if="item.type === 'page'"
                    :value="item.value"
                    :aria-label="`第 ${item.value} 页`"
                    :is-active="item.value === currentPage"
                    size="icon-sm"
                    class="data-[selected=true]:text-primary"
                  >{{ item.value }}</PaginationItem>
                  <PaginationEllipsis v-else class="size-6">…</PaginationEllipsis>
                </template>
                <PaginationNext aria-label="下一页" size="sm" class="max-sm:size-8 max-sm:p-0!">
                  <span class="hidden sm:inline">下一页</span><ChevronRight class="sm:hidden" aria-hidden="true" />
                </PaginationNext>
              </PaginationContent>
              <div class="flex items-center gap-1.5">
                <span>跳至</span>
                <Input
                  v-model="jumpPage"
                  type="number"
                  min="1"
                  :max="pageCount"
                  inputmode="numeric"
                  aria-label="跳转页码"
                  class="w-16 px-1 text-center"
                  :disabled="loading"
                  @keyup.enter="submitJump"
                />
                <span>页</span>
                <Button type="button" variant="outline" size="sm" :disabled="loading || !jumpPage" @click="submitJump">跳转</Button>
              </div>
            </Pagination>
          </DialogFooter>
        </section>
      </div>
    </DialogPortal>
  </Dialog>

  <!-- 详情在上层弹窗查看；点击遮罩、ESC 或关闭按钮都会退出 -->
  <AppModal v-model="detailOpen" title="修改历史详情" subtitle="正式台账修改历史，与当前查看的审核轮次无关。" width="lg">
    <template v-if="detailGroup">
      <div class="flex flex-wrap items-center gap-1.5">
        <Badge :variant="SOURCE_VARIANTS[detailGroup.first.source_type] || 'neutral'">
          {{ ledgerSourceLabel(detailGroup.first.source_type) }}
        </Badge>
        <Badge :variant="actionVariant(detailGroup.first.operation)">
          {{ ledgerActionText(detailGroup.first.operation) }}
        </Badge>
        <span class="text-sm font-semibold text-slate-800">{{ detailGroup.first.table_name || detailGroup.first.table_code }}</span>
        <span class="text-xs text-muted-foreground">记录 #{{ detailGroup.first.record_id }}</span>
        <Badge v-if="domain === 'all'" variant="outline">{{ reviewDomainLabel(detailGroup.first.review_domain) }}</Badge>
      </div>
      <p class="mt-1 text-xs text-muted-foreground">
        <span class="num">{{ formatAuditTime(detailGroup.first.created_at) }}</span> 北京时间
        <span class="px-1 text-slate-300">·</span>操作者 {{ detailGroup.first.operator }}
        <span class="px-1 text-slate-300">·</span>本页 {{ detailGroup.rows.length }} 项字段变更
      </p>

      <dl class="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt class="text-xs text-muted-foreground">操作时系统名称</dt>
          <dd class="mt-0.5 break-words text-slate-700">{{ detailGroup.first.system_name || '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">来源系统</dt>
          <dd class="mt-0.5 break-words text-slate-700">{{ detailGroup.first.source_system || '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">数据库角色</dt>
          <dd class="mt-0.5 break-words text-slate-700">{{ detailGroup.first.database_role || '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">记录版本</dt>
          <dd class="num mt-0.5 text-slate-700">v{{ detailGroup.first.version }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">清单代码</dt>
          <dd class="mt-0.5 break-words text-slate-700">{{ detailGroup.first.table_code || '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">来源轮次 ID</dt>
          <dd class="num mt-0.5 text-slate-700">{{ detailGroup.first.source_run_id ?? '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">来源文件</dt>
          <dd class="mt-0.5 break-words text-slate-700">{{ detailGroup.first.source_file || '—' }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Sheet / 原行号</dt>
          <dd class="mt-0.5 break-words text-slate-700">
            {{ detailGroup.first.source_sheet || '—' }}<template v-if="detailGroup.first.source_row_number"> / 第 {{ detailGroup.first.source_row_number }} 行</template>
          </dd>
        </div>
        <div class="sm:col-span-2">
          <dt class="text-xs text-muted-foreground">修改原因</dt>
          <dd class="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{{ detailGroup.first.reason || '—' }}</dd>
        </div>
        <div class="sm:col-span-2">
          <dt class="text-xs text-muted-foreground">请求编号</dt>
          <dd class="mt-0.5 flex items-start gap-2">
            <span class="min-w-0 break-all text-slate-700">{{ detailGroup.first.request_id || '—' }}</span>
            <Button
              v-if="detailGroup.first.request_id"
              type="button"
              variant="link"
              size="sm"
              class="shrink-0"
              @click="copyRequestId(detailGroup.first.request_id, detailGroup.key)"
            >
              {{ copiedKey === detailGroup.key ? '已复制' : '复制' }}
            </Button>
          </dd>
        </div>
      </dl>
    </template>
    <template #footer>
      <Button type="button" variant="secondary" size="sm" @click="detailOpen = false">关闭</Button>
    </template>
  </AppModal>

  <!-- 单个操作超过预览上限时，全部字段在弹窗中查看。 -->
  <AppModal v-model="fieldsModalOpen" title="本页字段变更" :subtitle="fieldsModalSubtitle" width="xl">
    <template v-if="fieldsGroup">
      <div class="flex flex-wrap items-center gap-1.5">
        <Badge :variant="SOURCE_VARIANTS[fieldsGroup.first.source_type] || 'neutral'">
          {{ ledgerSourceLabel(fieldsGroup.first.source_type) }}
        </Badge>
        <Badge :variant="actionVariant(fieldsGroup.first.operation)">
          {{ ledgerActionText(fieldsGroup.first.operation) }}
        </Badge>
        <span class="num text-xs text-muted-foreground">{{ formatAuditTime(fieldsGroup.first.created_at) }} 北京时间</span>
        <Badge v-if="domain === 'all'" variant="outline">{{ reviewDomainLabel(fieldsGroup.first.review_domain) }}</Badge>
      </div>

      <div class="mt-4 space-y-2.5">
        <div
          v-for="row in fieldsGroup.rows"
          :key="row.id"
          class="rounded-lg border border-slate-200/70 bg-slate-50/50 p-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <p class="text-xs font-semibold text-slate-700">{{ row.field_label || row.field_code }}</p>
            <span class="text-xs text-muted-foreground">{{ row.field_code }}</span>
          </div>
          <div class="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="min-w-0 rounded-md border border-rose-100/80 bg-rose-50/50 px-2.5 py-2">
              <p class="text-xs font-semibold text-rose-400">变更前</p>
              <p class="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-rose-700">
                {{ displayValue(row.old_value, row, 'old') }}
              </p>
            </div>
            <div class="min-w-0 rounded-md border border-emerald-100/80 bg-emerald-50/50 px-2.5 py-2">
              <p class="flex items-center gap-1 text-xs font-semibold text-emerald-500">
                <ArrowRight :size="10" />
                变更后
              </p>
              <p class="mt-0.5 whitespace-pre-wrap break-words text-xs leading-5 text-emerald-800">
                {{ displayValue(row.new_value, row, 'new') }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <Button type="button" variant="secondary" size="sm" @click="fieldsModalOpen = false">关闭</Button>
    </template>
  </AppModal>
</template>

<script setup>
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationNext, PaginationPrevious } from '@/components/ui/pagination'
import { Skeleton } from '@/components/ui/skeleton'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useModalFocus } from '../../composables/useModalFocus'
import { AlertCircle, ArrowRight, ChevronDown, ChevronLeft, ChevronRight, History, SlidersHorizontal, X } from 'lucide-vue-next'
import AppModal from '../ui/AppModal.vue'
import { fetchAssetLedgerHistory, fetchAssetLedgerTableCatalog } from '../../api'
import {
  DOMAIN_SCOPE_OPTIONS,
  formatAuditTime,
  ledgerActionText,
  ledgerSourceLabel,
  readError,
  readErrorInfo,
  reviewDomainLabel,
  reviewDomainOf,
} from '../../lib/format'

const props = defineProps({
  open: { type: Boolean, default: false },
  systemId: { type: [Number, String], default: null },
  // 'all' 表示全部域；单域只作为打开时的默认筛选，用户仍可在抽屉内切换。
  reviewDomain: { type: String, default: 'all' },
  // 系统实际存在的材料域；只有一个时锁定材料域，避免出现没有数据的选择。
  reviewDomains: { type: Array, default: () => [] },
})

const emit = defineEmits(['close'])

const LIMIT = 100
const FIELD_PREVIEW = 2

// 默认只看接口/直连写入；材料导入通常量很大，放“全部来源”或单独切换。
const SOURCE_PRESETS = [
  { value: 'manual', label: '接口/直连写入', sourceTypes: ['api', 'direct'] },
  { value: 'all', label: '全部来源', sourceTypes: [] },
  { value: 'import', label: '材料导入', sourceTypes: ['import'] },
  { value: 'api', label: '接口写入', sourceTypes: ['api'] },
  { value: 'direct', label: '数据库直连', sourceTypes: ['direct'] },
]

const ACTION_OPTIONS = [
  { value: '', label: '全部动作' },
  { value: 'insert', label: '新增' },
  { value: 'update', label: '修改' },
  { value: 'inactivate', label: '失效' },
  { value: 'delete', label: '删除' },
]

const SOURCE_VARIANTS = { import: 'warn', api: 'info', direct: 'secondary' }
const ACTION_VARIANTS = { insert: 'ok', update: 'info', inactivate: 'warn', delete: 'bad' }

const sheet = ref(null)
useModalFocus(sheet, () => props.open, close)
const domain = ref('all')
const tableCode = ref('')
const sourcePreset = ref('manual')
const operator = ref('')
const actionKind = ref('')
const dateFrom = ref('')
const dateTo = ref('')
const showMore = ref(false)

const rows = ref([])
const total = ref(0)
const offset = ref(0)
const jumpPage = ref('')
const loading = ref(false)
const error = ref('')
const errorInfo = ref(null)

const catalogByDomain = ref({})
const catalogLoading = ref(false)
const catalogError = ref('')

const expandedValues = ref(new Set())
const copiedKey = ref('')
const detailOpen = ref(false)
const detailGroup = ref(null)
const fieldsModalOpen = ref(false)
const fieldsGroup = ref(null)

let listController = null
let catalogController = null
let listVersion = 0
let catalogVersion = 0
let loadTimer = null
let copyTimer = null

const availableDomains = computed(() => {
  const values = (props.reviewDomains || [])
    .map((value) => reviewDomainOf(value))
    .filter((value) => value && value !== 'all')
  return [...new Set(values)]
})

const domainFixed = computed(() => availableDomains.value.length === 1)

const domainOptions = computed(() => {
  if (domainFixed.value) return DOMAIN_SCOPE_OPTIONS.filter((option) => option.value === availableDomains.value[0])
  if (availableDomains.value.length > 1) {
    return DOMAIN_SCOPE_OPTIONS.filter((option) => option.value === 'all' || availableDomains.value.includes(option.value))
  }
  return DOMAIN_SCOPE_OPTIONS
})

const sourcePresetOption = computed(() => SOURCE_PRESETS.find((option) => option.value === sourcePreset.value) || SOURCE_PRESETS[0])
const effectiveSources = computed(() => sourcePresetOption.value.sourceTypes.length
  ? sourcePresetOption.value.sourceTypes
  : ['import', 'api', 'direct'])
const operations = computed(() => actionKind.value
  ? effectiveSources.value.map((source) => `${source}_${actionKind.value}`)
  : [])
const catalogTables = computed(() => catalogByDomain.value[domain.value] || [])

const fieldsModalSubtitle = computed(() => {
  const group = fieldsGroup.value
  if (!group) return ''
  const table = group.first.table_name || group.first.table_code || '—'
  return `${table} · 记录 #${group.first.record_id} · 本页 ${group.rows.length} 项字段变更`
})

const queryParams = computed(() => {
  const params = { offset: offset.value, limit: LIMIT }
  if (domain.value !== 'all') {
    params.review_domain = domain.value
    if (tableCode.value) params.table_code = tableCode.value
  }
  if (sourcePresetOption.value.sourceTypes.length) params.source_type = sourcePresetOption.value.sourceTypes
  if (operations.value.length) params.operation = operations.value
  const name = operator.value.trim()
  if (name) params.operator = name
  // 日期按北京时间自然日；直接拼微秒字符串，绝不经过 Date 序列化丢精度。
  if (dateFrom.value) params.from = `${dateFrom.value}T00:00:00.000000+08:00`
  if (dateTo.value) params.to = `${dateTo.value}T23:59:59.999999+08:00`
  return params
})

// 页内分组：request_id + 清单 + 记录 + 版本 + 操作，避免直连复用 request_id 时把更新/删除合并。
const groups = computed(() => {
  const map = new Map()
  rows.value.forEach((row) => {
    const key = [row.request_id, row.table_code, row.record_id, row.version, row.operation].join('\u0000')
    let group = map.get(key)
    if (!group) {
      group = { key, first: row, rows: [] }
      map.set(key, group)
    }
    group.rows.push(row)
  })
  const list = [...map.values()]
  // 组内按历史 id 升序，恢复触发器写入的字段顺序；组间保持后端 created_at DESC,id DESC。
  list.forEach((group) => group.rows.sort((a, b) => Number(a.id) - Number(b.id)))
  return list
})

const pageCount = computed(() => Math.max(1, Math.ceil(total.value / LIMIT)))
const currentPage = computed(() => Math.min(pageCount.value, Math.floor(offset.value / LIMIT) + 1))
function defaultDomain() {
  if (domainFixed.value) return availableDomains.value[0]
  const value = reviewDomainOf(props.reviewDomain)
  return ['B', 'M', 'S', 'S-OS'].includes(value) ? value : 'all'
}

function resetFilters() {
  domain.value = defaultDomain()
  tableCode.value = ''
  sourcePreset.value = 'manual'
  operator.value = ''
  actionKind.value = ''
  dateFrom.value = ''
  dateTo.value = ''
  showMore.value = false
  offset.value = 0
  jumpPage.value = ''
  rows.value = []
  total.value = 0
  error.value = ''
  errorInfo.value = null
  catalogError.value = ''
  copiedKey.value = ''
  closePopups()
  clearExpanded()
  if (domain.value !== 'all') loadCatalog(domain.value)
}

function resetAndLoad() {
  resetFilters()
  loadHistory()
}

function clearExpanded() {
  expandedValues.value = new Set()
}

function resetHistoryPage() {
  offset.value = 0
  jumpPage.value = ''
  closePopups()
  clearExpanded()
}

function onFilterChange() {
  resetHistoryPage()
  loadHistory()
}

function onTextFilter(value) {
  operator.value = value
  resetHistoryPage()
  loadHistory(350)
}

function onDomainChange() {
  tableCode.value = ''
  catalogError.value = ''
  // 切换域时中止旧目录请求；新域若已缓存则直接使用。
  catalogController?.abort()
  catalogLoading.value = false
  if (domain.value !== 'all') loadCatalog(domain.value)
  onFilterChange()
}

function showAllSources() {
  sourcePreset.value = 'all'
  onFilterChange()
}

async function loadCatalog(value) {
  if (!value || value === 'all' || catalogByDomain.value[value]) return
  const current = ++catalogVersion
  catalogController?.abort()
  const controller = new AbortController()
  catalogController = controller
  catalogLoading.value = true
  catalogError.value = ''
  try {
    const result = await fetchAssetLedgerTableCatalog(value, controller.signal)
    if (current !== catalogVersion) return
    catalogByDomain.value = { ...catalogByDomain.value, [value]: result.tables || [] }
  } catch (err) {
    if (current !== catalogVersion || controller.signal.aborted) return
    catalogError.value = readError(err, '清单目录加载失败。')
  } finally {
    if (current === catalogVersion) catalogLoading.value = false
  }
}

function loadHistory(delay = 0) {
  if (!props.open) return
  clearTimeout(loadTimer)
  loadTimer = null

  // 先作废旧请求，再做本地校验，避免旧响应在错误提示之后覆盖界面。
  const current = ++listVersion
  listController?.abort()
  loading.value = true
  error.value = ''
  errorInfo.value = null
  // 输入变化立即作废旧结果并锁住分页，只有网络请求延迟到输入停顿后再发。
  if (delay) {
    rows.value = []
    total.value = 0
    loadTimer = setTimeout(() => fetchHistory(current), delay)
  } else {
    fetchHistory(current)
  }
}

async function fetchHistory(current) {
  if (!props.open || current !== listVersion) return
  loadTimer = null
  const controller = new AbortController()
  listController = controller

  if (!props.systemId) {
    rows.value = []
    total.value = 0
    error.value = '缺少系统标识，无法查询修改历史。'
    loading.value = false
    return
  }
  if (dateFrom.value && dateTo.value && dateFrom.value > dateTo.value) {
    rows.value = []
    total.value = 0
    error.value = '开始日期不能晚于结束日期。'
    loading.value = false
    return
  }

  try {
    const result = await fetchAssetLedgerHistory(props.systemId, queryParams.value, controller.signal)
    if (current !== listVersion) return
    rows.value = Array.isArray(result.items) ? result.items : []
    total.value = Number(result.total) || 0
    // 并发新增历史会让 offset 漂移；若当前页已越界，退回最后一页重新取。
    if (total.value > 0 && offset.value >= total.value) {
      offset.value = Math.max(0, (Math.ceil(total.value / LIMIT) - 1) * LIMIT)
      loadHistory()
      return
    }
  } catch (err) {
    if (current !== listVersion || controller.signal.aborted) return
    errorInfo.value = readErrorInfo(err, '读取正式台账修改历史失败。')
    error.value = Array.isArray(err?.response?.data?.detail)
      ? '筛选参数不合法，请检查日期范围或操作类型后重试。'
      : readError(err, '读取正式台账修改历史失败。')
    rows.value = []
    total.value = 0
  } finally {
    if (current === listVersion) loading.value = false
  }
}

function setPage(page) {
  if (loading.value) return
  const raw = Math.trunc(Number(page))
  if (!Number.isFinite(raw)) return
  const target = Math.min(pageCount.value, Math.max(1, raw))
  const next = (target - 1) * LIMIT
  jumpPage.value = ''
  if (next === offset.value) return
  closePopups()
  offset.value = next
  loadHistory()
}

function submitJump() {
  if (jumpPage.value === '' || jumpPage.value === null) return
  setPage(jumpPage.value)
}

function toggleSet(target, key) {
  const next = new Set(target.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  target.value = next
}

function openDetails(group) {
  closeFieldsModal()
  detailGroup.value = group
  detailOpen.value = true
}

function closeDetails() {
  detailOpen.value = false
  detailGroup.value = null
}

function openFieldsModal(group) {
  closeDetails()
  fieldsGroup.value = group
  fieldsModalOpen.value = true
}

function closeFieldsModal() {
  fieldsModalOpen.value = false
  fieldsGroup.value = null
}

function closePopups() {
  closeDetails()
  closeFieldsModal()
}

function toggleValue(id) {
  toggleSet(expandedValues, id)
}

function valueOpen(id) {
  return expandedValues.value.has(id)
}

function visibleRows(group) {
  return group.rows.slice(0, FIELD_PREVIEW)
}

function textOf(value) {
  if (value === null || value === undefined) return ''
  return String(value)
}

function hasLongValue(row) {
  return [row.old_value, row.new_value].some((value) => {
    const text = textOf(value)
    return text.length > 180 || text.split('\n').length > 4
  })
}

function isValueClamped(row) {
  return hasLongValue(row) && !valueOpen(row.id)
}

function displayValue(value, row, side) {
  if (value === null || value === undefined) {
    if (side === 'new' && String(row.operation || '').endsWith('_delete')) return '已删除'
    return '空'
  }
  return value === '' ? '空字符串' : value
}

function actionVariant(operation) {
  const kind = String(operation || '').split('_').pop()
  return ACTION_VARIANTS[kind] || 'neutral'
}

async function copyRequestId(value, key) {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    copiedKey.value = key
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = ''
    }, 2000)
  } catch {
    // 非安全上下文可能没有 Clipboard API；此处不阻断详情展示。
  }
}

function close() {
  emit('close')
}

function abortRequests() {
  listController?.abort()
  catalogController?.abort()
  listController = null
  catalogController = null
  clearTimeout(loadTimer)
  clearTimeout(copyTimer)
  loadTimer = null
  copyTimer = null
}

watch(detailOpen, (open) => {
  if (!open) detailGroup.value = null
})

watch(fieldsModalOpen, (open) => {
  if (!open) fieldsGroup.value = null
})

watch(
  () => props.open,
  (open) => {
    if (open) {
      resetFilters()
      loadHistory()
    } else {
      closePopups()
      abortRequests()
    }
  },
  { immediate: true },
)

watch(
  () => props.systemId,
  () => {
    if (!props.open) return
    resetFilters()
    loadHistory()
  },
)

onBeforeUnmount(() => {
  listVersion += 1
  closePopups()
  abortRequests()
})
</script>
