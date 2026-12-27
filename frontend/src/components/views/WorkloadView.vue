<template>
  <Tabs v-model="activeTab" class="min-w-0 flex-col">
    <AppCard body-class="p-0">
      <template #header>
        <div class="min-w-0 max-w-full [overflow-wrap:anywhere]">
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="page-title">{{ currentHeader.title }}</h1>
            <template v-if="activeTab === 'os' && osData">
              <Badge variant="info" class="num max-w-full whitespace-normal">
                主机数（X）：{{ formatWorkload(osData.hostCount) }}
              </Badge>
              <Badge variant="secondary" class="num max-w-full flex-wrap whitespace-normal"
                :title="trendTitle(osTotalTrend)"
              >
                <span>合计：{{ formatWorkload(osData.total) }} 年/人天</span>
                <span
                  v-if="osTotalTrend.direction !== 'none'"
                  class="inline-flex items-center gap-0.5 font-semibold"
                  :class="trendColorClass(osTotalTrend)"
                >
                  <ArrowUp v-if="osTotalTrend.direction === 'up'" :size="12" :stroke-width="2.5" />
                  <ArrowDown v-else :size="12" :stroke-width="2.5" />
                  {{ formatTrendDelta(osTotalTrend) }}
                </span>
              </Badge>
            </template>
            <template v-else-if="activeTab === 'middleware' && mwData">
              <Badge variant="info" class="num max-w-full whitespace-normal">
                {{ mwData.gradeLabel }}（G={{ formatFactor(mwData.gradeFactor) }}）· {{ formatWorkload(mwData.totalCount) }} 个/套
              </Badge>
              <Badge variant="secondary" class="num max-w-full flex-wrap whitespace-normal"
                :title="trendTitle(mwSummaryTrend)"
              >
                <span>合计：{{ formatWorkload(mwData.totals.summary) }} 人天</span>
                <span
                  v-if="mwSummaryTrend.direction !== 'none'"
                  class="inline-flex items-center gap-0.5 font-semibold"
                  :class="trendColorClass(mwSummaryTrend)"
                >
                  <ArrowUp v-if="mwSummaryTrend.direction === 'up'" :size="12" :stroke-width="2.5" />
                  <ArrowDown v-else :size="12" :stroke-width="2.5" />
                  {{ formatTrendDelta(mwSummaryTrend) }}
                </span>
              </Badge>
            </template>
            <Badge v-else variant="warn">请先修正参数</Badge>
          </div>
          <p class="mt-1 text-xs leading-5 text-muted-foreground">{{ currentHeader.subtitle }}切换分类保留本次试算，离开本页后重置。</p>
        </div>
      </template>

      <template #actions>
        <TabsList aria-label="纳管工作量分类" class="max-w-full">
          <TabsTrigger v-for="tab in subTabs" :key="tab.key" :value="tab.key">
            <component :is="tab.icon" class="hidden sm:block" aria-hidden="true" />
            {{ tab.label }}
          </TabsTrigger>
        </TabsList>
      </template>

      <!-- OS纳管表格 -->
      <TabsContent value="os" class="min-w-0">
        <div class="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field class="w-52 max-w-full gap-2" :data-invalid="Boolean(osError)">
            <FieldLabel for="os-host-count-input">主机数（X）</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="os-host-count-input" :model-value="osHostCount" @input="osHostCount = $event.target.value"
                type="number" min="0" step="1"
                class="num" inputmode="numeric" required
                :aria-invalid="Boolean(osError)" :aria-describedby="osError ? 'os-count-error' : undefined"
                @focus="osEdit.begin" @blur="osEdit.end"
              />
              <InputGroupAddon align="inline-end">台</InputGroupAddon>
            </InputGroup>
            <FieldError v-if="osError" id="os-count-error">{{ osError }}</FieldError>
          </Field>
          <div class="flex min-h-9 flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>默认 {{ DEFAULT_OS_HOST_COUNT }} 台为试算示例，箭头表示工作量变化。</span>
            <Button v-if="osModified" type="button" variant="outline" size="sm" @click="resetOsParams">
              <RotateCcw data-icon="inline-start" aria-hidden="true" />恢复默认
            </Button>
          </div>
        </div>
        <div v-if="osData?.hostCount > 100" class="px-4 py-3">
          <Alert variant="warning">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription>主机数超过 100 台，已沿用原公式试算。请先核实这一规模是否适用。</AlertDescription>
          </Alert>
        </div>
        <WorkloadDetails v-if="osData" title="OS 纳管明细" :count="osData.rows.length">
          <Table aria-label="OS纳管工作量明细" class="min-w-[960px] border-collapse text-left">
            <TableHeader>
              <TableRow class="border-b border-slate-200/80 bg-slate-50/90 text-xs font-semibold text-slate-600">
                <TableHead class="whitespace-normal w-40 border-r border-slate-200/70 px-4 py-3 font-semibold">类别</TableHead>
                <TableHead class="whitespace-normal w-40 border-r border-slate-200/70 px-4 py-3 font-semibold">工作内容名称</TableHead>
                <TableHead class="whitespace-normal min-w-[320px] border-r border-slate-200/70 px-4 py-3 font-semibold">工作内容</TableHead>
                <TableHead class="whitespace-normal w-28 border-r border-slate-200/70 px-4 py-3 text-center font-semibold">频率</TableHead>
                <TableHead class="whitespace-normal w-72 border-r border-slate-200/70 px-4 py-3 font-semibold">计算方法</TableHead>
                <TableHead class="whitespace-normal w-44 px-4 py-3 text-right font-semibold">预估工作量（年/人天）</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody class="divide-y divide-slate-200/70">
              <TableRow v-for="(row, index) in osData.rows" :key="`${row.name}-${index}`" class="row-hover">
                <TableCell
                  v-if="row.categorySpan"
                  :rowspan="row.categorySpan"
                  class="whitespace-normal border-r border-slate-200/70 bg-slate-50/35 px-4 py-3 align-middle text-xs font-semibold text-slate-800"
                >
                  {{ row.category }}
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-4 py-3 font-medium text-slate-900">
                  {{ row.name }}
                </TableCell>
                <TableCell class="whitespace-pre-line border-r border-slate-200/70 px-4 py-3 text-xs leading-5 text-slate-600">
                  {{ row.content }}
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-4 py-3 text-center">
                  <Badge variant="secondary">{{ row.frequency }}</Badge>
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-4 py-3 text-xs leading-5 text-slate-600">
                  {{ row.formulaDesc }}
                </TableCell>
                <TableCell
                  class="whitespace-normal num px-4 py-3 text-right font-semibold"
                  :class="trendCellClass(osRowTrends[index])"
                  :title="trendTitle(osRowTrends[index])"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(row.workload) }}</span>
                    <ArrowUp
                      v-if="osRowTrends[index].direction === 'up'"
                      :size="13"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="osRowTrends[index].direction === 'down'"
                      :size="13"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>

            <TableFooter>
              <TableRow class="border-t border-slate-200/80 bg-slate-50/80">
                <TableCell colspan="5" class="whitespace-normal border-r border-slate-200/70 px-4 py-3 text-xs font-semibold text-slate-700">
                  合计：
                </TableCell>
                <TableCell
                  class="whitespace-normal num px-4 py-3 text-right text-sm font-bold"
                  :class="osTotalTrend.direction === 'none' ? 'text-blue-700' : trendColorClass(osTotalTrend)"
                  :title="trendTitle(osTotalTrend)"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(osData.total) }}</span>
                    <ArrowUp
                      v-if="osTotalTrend.direction === 'up'"
                      :size="14"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="osTotalTrend.direction === 'down'"
                      :size="14"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </WorkloadDetails>
      </TabsContent>

      <!-- 中间件纳管 -->
      <TabsContent value="middleware" class="min-w-0">
        <div class="border-b border-border p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-xs font-semibold text-slate-800">基准参数设置</h2>
                <span class="num text-xs text-muted-foreground">
                  固定系统系数：A级 G={{ formatFactor(MIDDLEWARE_GRADE_FACTORS.A) }} · B级 G={{ formatFactor(MIDDLEWARE_GRADE_FACTORS.B) }} · C级 G={{ formatFactor(MIDDLEWARE_GRADE_FACTORS.C) }}
                </span>
                <Badge variant="secondary" class="num">
                  系统数量固定：{{ FIXED_MIDDLEWARE_SYSTEM_COUNT }}
                </Badge>
              </div>
              <p class="mt-0.5 text-xs text-slate-500">
                调整参数后，明细和合计会实时更新。切换等级会重置涨跌箭头。
              </p>
            </div>
            <Button
              v-if="mwModified"
              type="button"
              variant="secondary" size="sm"
              @click="resetMwParams"
            >
              <RotateCcw data-icon="inline-start" />
              恢复默认参数
            </Button>
          </div>

          <div class="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-4">
            <Field class="gap-2">
              <FieldLabel for="mw-grade-select">中间件等级</FieldLabel>
              <NativeSelect id="mw-grade-select" v-model="mwParams.grade" class="w-full">
                <NativeSelectOption v-for="option in MIDDLEWARE_GRADE_OPTIONS" :key="option.value" :value="option.value">
                  {{ option.label }}（系数 G={{ formatFactor(option.factor) }}）
                </NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field class="gap-2" :data-invalid="Boolean(mwCountError)">
              <FieldLabel for="mw-count-input">中间件数量（个/套）</FieldLabel>
              <Input
                id="mw-count-input" :model-value="mwParams.middlewareCount" @input="mwParams.middlewareCount = $event.target.value"
                type="number" min="0" step="1"
                class="num" inputmode="numeric" required
                :aria-invalid="Boolean(mwCountError)" :aria-describedby="mwCountError ? 'mw-count-error' : undefined"
                @focus="mwEdit.begin" @blur="mwEdit.end"
              />
              <FieldError v-if="mwCountError" id="mw-count-error">{{ mwCountError }}</FieldError>
            </Field>
            <Field class="gap-2" :data-invalid="Boolean(mwProjectsError)">
              <FieldLabel for="mw-projects-input">工程数量（每月）</FieldLabel>
              <Input
                id="mw-projects-input" :model-value="mwParams.monthlyProjects" @input="mwParams.monthlyProjects = $event.target.value"
                type="number" min="0" step="1"
                class="num" inputmode="numeric" required
                :aria-invalid="Boolean(mwProjectsError)" :aria-describedby="mwProjectsError ? 'mw-projects-error' : undefined"
                @focus="mwEdit.begin" @blur="mwEdit.end"
              />
              <FieldError v-if="mwProjectsError" id="mw-projects-error">{{ mwProjectsError }}</FieldError>
            </Field>
            <FieldSet class="min-w-0 gap-2">
              <FieldLegend id="mw-internet-label" variant="label" class="mb-2 leading-snug">重保是否涉及互联网</FieldLegend>
              <RadioGroup
                name="mw-protection-internet" aria-labelledby="mw-internet-label" orientation="horizontal"
                :model-value="mwParams.protectionInvolvesInternet ? 'yes' : 'no'"
                class="flex min-h-9 flex-wrap items-center gap-6"
                @update:model-value="mwParams.protectionInvolvesInternet = $event === 'yes'"
              >
                <Field v-for="choice in ['yes', 'no']" :key="choice" orientation="horizontal" class="w-auto gap-2">
                  <RadioGroupItem :id="'mw-internet-' + choice" :value="choice" />
                  <FieldLabel :for="'mw-internet-' + choice" class="min-h-9 cursor-pointer max-sm:min-h-11 pointer-coarse:min-h-11">
                    {{ choice === 'yes' ? '是' : '否' }}
                  </FieldLabel>
                </Field>
              </RadioGroup>
            </FieldSet>
            <div v-if="mwData" class="flex min-w-0 flex-col gap-2" :title="trendTitle(mwSummaryTrend)">
              <span class="text-sm font-medium leading-snug text-foreground">工作量测算合计（人天）</span>
              <div class="flex min-h-9 flex-wrap items-center gap-2">
                <span class="num text-lg font-semibold text-foreground">
                  {{ formatWorkload(mwData.totals.summary) }}
                </span>
                <span
                  v-if="mwSummaryTrend.direction !== 'none'"
                  class="num inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold"
                  :class="trendBadgeClass(mwSummaryTrend)"
                >
                  <ArrowUp v-if="mwSummaryTrend.direction === 'up'" :size="11" :stroke-width="2.5" />
                  <ArrowDown v-else :size="11" :stroke-width="2.5" />
                  {{ formatTrendDelta(mwSummaryTrend) }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- 中间件明细表（仅展示当前筛选的 A/B/C 等级列 + 汇总列） -->
        <WorkloadDetails v-if="mwData" title="中间件纳管明细" :count="mwData.rows.length">
          <Table aria-label="中间件纳管工作量明细" class="min-w-[1060px] border-collapse text-left">
            <TableHeader>
              <TableRow class="border-b border-slate-200/80 bg-slate-50/90 text-xs font-semibold text-slate-600">
                <TableHead class="whitespace-normal w-36 border-r border-slate-200/70 px-3.5 py-3 font-semibold">类别</TableHead>
                <TableHead class="whitespace-normal w-36 border-r border-slate-200/70 px-3.5 py-3 font-semibold">工作内容名称</TableHead>
                <TableHead class="whitespace-normal min-w-[260px] border-r border-slate-200/70 px-3.5 py-3 font-semibold">工作内容</TableHead>
                <TableHead class="whitespace-normal w-24 border-r border-slate-200/70 px-3.5 py-3 text-center font-semibold">频率</TableHead>
                <TableHead class="whitespace-normal min-w-[240px] border-r border-slate-200/70 px-3.5 py-3 font-semibold">计算方法</TableHead>
                <TableHead class="whitespace-normal num w-36 border-r border-slate-200/70 bg-blue-50/40 px-3 py-3 text-right font-semibold text-blue-700">
                  {{ mwData.gradeLabel }}(G={{ formatFactor(mwData.gradeFactor) }})
                </TableHead>
                <TableHead class="whitespace-normal w-36 border-r border-slate-200/70 px-3 py-3 text-right font-semibold">汇总（人天）</TableHead>
                <TableHead class="whitespace-normal w-40 px-3.5 py-3 font-semibold">备注</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody class="divide-y divide-slate-200/70">
              <TableRow v-for="(row, index) in mwData.rows" :key="`${row.name}-${index}`" class="row-hover">
                <TableCell
                  v-if="row.categorySpan"
                  :rowspan="row.categorySpan"
                  class="whitespace-normal border-r border-slate-200/70 bg-slate-50/35 px-3.5 py-3 align-middle text-xs font-semibold text-slate-800"
                >
                  {{ row.category }}
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-3.5 py-3 text-xs font-medium text-slate-900">
                  {{ row.name }}
                </TableCell>
                <TableCell class="whitespace-pre-line border-r border-slate-200/70 px-3.5 py-3 text-xs leading-5 text-slate-600">
                  {{ row.content }}
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-3 py-3 text-center">
                  <Badge variant="secondary">{{ row.frequency }}</Badge>
                </TableCell>
                <TableCell class="whitespace-normal border-r border-slate-200/70 px-3.5 py-3 text-xs leading-5 text-slate-600">
                  {{ row.formulaDesc }}
                  <div v-if="row.expression" class="mt-1.5 rounded-md bg-blue-50 px-2 py-1.5 text-blue-900">
                    <div class="font-semibold">
                      当前 {{ mwData.gradeLabel }} · 按 {{ formatFactor(mwData.gradeFactor) }} 倍计算
                    </div>
                    <div class="num mt-0.5 font-medium">{{ row.expression }}</div>
                  </div>
                </TableCell>
                <TableCell
                  class="whitespace-normal num border-r border-slate-200/70 px-3 py-3 text-right text-xs font-medium"
                  :class="trendCellClass(mwRowTrends[index].grade, 'text-slate-700')"
                  :title="trendTitle(mwRowTrends[index].grade)"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(row.gradeValue) }}</span>
                    <ArrowUp
                      v-if="mwRowTrends[index].grade.direction === 'up'"
                      :size="12"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="mwRowTrends[index].grade.direction === 'down'"
                      :size="12"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
                <TableCell
                  class="whitespace-normal num border-r border-slate-200/70 px-3 py-3 text-right text-xs font-semibold"
                  :class="trendCellClass(mwRowTrends[index].summary)"
                  :title="trendTitle(mwRowTrends[index].summary)"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(row.summary) }}</span>
                    <ArrowUp
                      v-if="mwRowTrends[index].summary.direction === 'up'"
                      :size="12"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="mwRowTrends[index].summary.direction === 'down'"
                      :size="12"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
                <TableCell class="whitespace-normal px-3.5 py-3 text-xs text-slate-500">
                  <span
                    v-if="row.note"
                    class="inline-flex rounded-md border border-amber-200/70 bg-amber-50/80 px-2 py-0.5 text-xs font-medium text-amber-800"
                  >
                    {{ row.note }}
                  </span>
                  <span v-else class="text-muted-foreground">—</span>
                </TableCell>
              </TableRow>
            </TableBody>

            <TableFooter>
              <TableRow class="border-t border-slate-200/80 bg-slate-50/80">
                <TableCell colspan="5" class="whitespace-normal border-r border-slate-200/70 px-3.5 py-3 text-xs font-semibold text-slate-700">
                  合计：
                </TableCell>
                <TableCell
                  class="whitespace-normal num border-r border-slate-200/70 px-3 py-3 text-right text-xs font-semibold"
                  :class="mwGradeTotalTrend.direction === 'none' ? 'text-slate-800' : trendColorClass(mwGradeTotalTrend)"
                  :title="trendTitle(mwGradeTotalTrend)"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(mwData.totals.grade) }}</span>
                    <ArrowUp
                      v-if="mwGradeTotalTrend.direction === 'up'"
                      :size="13"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="mwGradeTotalTrend.direction === 'down'"
                      :size="13"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
                <TableCell
                  class="whitespace-normal num border-r border-slate-200/70 px-3 py-3 text-right text-sm font-bold"
                  :class="mwSummaryTrend.direction === 'none' ? 'text-blue-700' : trendColorClass(mwSummaryTrend)"
                  :title="trendTitle(mwSummaryTrend)"
                >
                  <span class="inline-flex items-center justify-end gap-1">
                    <span>{{ formatWorkload(mwData.totals.summary) }}</span>
                    <ArrowUp
                      v-if="mwSummaryTrend.direction === 'up'"
                      :size="14"
                      :stroke-width="2.5"
                      class="shrink-0 text-red-600"
                      aria-label="上升"
                    />
                    <ArrowDown
                      v-else-if="mwSummaryTrend.direction === 'down'"
                      :size="14"
                      :stroke-width="2.5"
                      class="shrink-0 text-emerald-600"
                      aria-label="下降"
                    />
                  </span>
                </TableCell>
                <TableCell class="whitespace-normal px-3.5 py-3" />
              </TableRow>
            </TableFooter>
          </Table>
        </WorkloadDetails>
      </TabsContent>
    </AppCard>
  </Tabs>
</template>

<script setup>
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { computed, reactive, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Layers, RotateCcw, Server, TriangleAlert } from 'lucide-vue-next'
import AppCard from '../ui/AppCard.vue'
import WorkloadDetails from './WorkloadDetails.vue'
import { countError } from '../../lib/workloadInput'
import {
  DEFAULT_MIDDLEWARE_PARAMS,
  DEFAULT_OS_HOST_COUNT,
  FIXED_MIDDLEWARE_SYSTEM_COUNT,
  MIDDLEWARE_GRADE_FACTORS,
  MIDDLEWARE_GRADE_OPTIONS,
  calculateMiddlewareWorkload,
  calculateOsWorkload,
  formatFactor,
  formatWorkload,
  getWorkloadTrend,
} from '../../lib/workload'

const subTabs = [
  { key: 'os', label: 'OS纳管', icon: Server },
  { key: 'middleware', label: '中间件纳管', icon: Layers },
]

const HEADER_META = {
  os: {
    title: 'OS 纳管工作量试算',
    subtitle: '原测算表适用于 100 台以内。',
  },
  middleware: {
    title: '中间件纳管工作量试算',
    subtitle: '默认数量为试算示例。',
  },
}

const activeTab = ref('os')
const currentHeader = computed(() => HEADER_META[activeTab.value] || HEADER_META.os)

function trendColorClass(trend) {
  if (trend.direction === 'up') return 'text-red-600'
  if (trend.direction === 'down') return 'text-emerald-600'
  return ''
}

function trendCellClass(trend, neutralClass = 'text-slate-900') {
  if (trend.direction === 'up') return 'bg-red-50/45 text-red-600'
  if (trend.direction === 'down') return 'bg-emerald-50/45 text-emerald-600'
  return neutralClass
}

function trendBadgeClass(trend) {
  if (trend.direction === 'up') return 'bg-red-100/90 text-red-700'
  if (trend.direction === 'down') return 'bg-emerald-100/90 text-emerald-700'
  return ''
}

function formatTrendDelta(trend) {
  if (trend.direction === 'up') return `+${formatWorkload(trend.delta)}`
  if (trend.direction === 'down') return `-${formatWorkload(trend.delta)}`
  return ''
}

function trendTitle(trend) {
  if (trend.direction === 'up') return `较修改前上升 +${formatWorkload(trend.delta)}`
  if (trend.direction === 'down') return `较修改前下降 -${formatWorkload(trend.delta)}`
  return undefined
}

// 输入框内连续编辑使用进入该字段时的有效结果作为基准。无效输入不更新基准。
function useEditBaseline(data) {
  const baseline = ref(null)
  let lastValid = data.value
  let session = null

  function begin() {
    session = lastValid
  }

  function end() {
    session = null
  }

  function reset() {
    end()
    baseline.value = null
    lastValid = data.value
  }

  watch(data, next => {
    if (!next) return
    const previous = session || lastValid
    baseline.value = next.grade === previous?.grade ? previous : null
    lastValid = next
  }, { flush: 'sync' })

  return { baseline, begin, end, reset }
}

const osHostCount = ref(DEFAULT_OS_HOST_COUNT)
const osError = computed(() => countError(osHostCount.value, '主机数'))
const osData = computed(() => osError.value ? null : calculateOsWorkload(osHostCount.value))
const osModified = computed(() => !osData.value || osData.value.hostCount !== DEFAULT_OS_HOST_COUNT)
const osEdit = useEditBaseline(osData)
const osRowTrends = computed(() =>
  osData.value.rows.map((row, index) => getWorkloadTrend(row.workload, osEdit.baseline.value?.rows[index]?.workload)),
)
const osTotalTrend = computed(() => getWorkloadTrend(osData.value.total, osEdit.baseline.value?.total))

function resetOsParams() {
  osHostCount.value = DEFAULT_OS_HOST_COUNT
  osEdit.reset()
}

const mwParams = reactive({ ...DEFAULT_MIDDLEWARE_PARAMS })
const mwCountError = computed(() => countError(mwParams.middlewareCount, '中间件数量'))
const mwProjectsError = computed(() => countError(mwParams.monthlyProjects, '每月工程数量'))
const mwData = computed(() => mwCountError.value || mwProjectsError.value ? null : calculateMiddlewareWorkload(mwParams))
const mwModified = computed(() => !mwData.value
  || mwParams.grade !== DEFAULT_MIDDLEWARE_PARAMS.grade
  || mwParams.protectionInvolvesInternet !== DEFAULT_MIDDLEWARE_PARAMS.protectionInvolvesInternet
  || Number(mwParams.middlewareCount) !== DEFAULT_MIDDLEWARE_PARAMS.middlewareCount
  || Number(mwParams.monthlyProjects) !== DEFAULT_MIDDLEWARE_PARAMS.monthlyProjects)
const mwEdit = useEditBaseline(mwData)
const mwRowTrends = computed(() =>
  mwData.value.rows.map((row, index) => ({
    grade: getWorkloadTrend(row.gradeValue, mwEdit.baseline.value?.rows[index]?.gradeValue),
    summary: getWorkloadTrend(row.summary, mwEdit.baseline.value?.rows[index]?.summary),
  })),
)
const mwGradeTotalTrend = computed(() => getWorkloadTrend(mwData.value.totals.grade, mwEdit.baseline.value?.totals.grade))
const mwSummaryTrend = computed(() => getWorkloadTrend(mwData.value.totals.summary, mwEdit.baseline.value?.totals.summary))

function resetMwParams() {
  Object.assign(mwParams, DEFAULT_MIDDLEWARE_PARAMS)
  mwEdit.reset()
}
</script>
