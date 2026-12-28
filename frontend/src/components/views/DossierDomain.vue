<template>
  <DefineEvidence v-slot="{ field }">
    <Button v-if="dossierEvidence(entry, field)" size="sm" variant="link" aria-haspopup="dialog"
      @click="$emit('open-item', dossierEvidence(entry, field))">
      <FileSearch data-icon="inline-start" aria-hidden="true" />
      依据<span class="sr-only">{{ scope }} · {{ field.label }}</span>
    </Button>
  </DefineEvidence>

  <div class="@container flex min-w-0 flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-4 py-3">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="font-semibold">{{ scope }}</h3>
        <Badge v-if="run.review_type === 'force_pass'" variant="violet">人工确认通过</Badge>
        <Badge v-else :variant="statusMeta(run.status).tone">审核{{ statusMeta(run.status).text }}</Badge>
      </div>
      <p class="num text-xs text-muted-foreground">本轮审核 {{ formatFullDate(run.created_at || run.reviewed_at) }}</p>
    </div>

    <DossierLoad label="概况" :state="entry.summary" v-slot="{ data }">
      <section class="px-1">
        <h4 class="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-semibold">
          系统概况 <span class="min-w-0 font-normal text-muted-foreground">{{ data.system_name || systemName }}</span>
        </h4>
        <dl class="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
          <div v-for="field in data.overview" :key="field.label" class="min-w-0">
            <dt class="flex min-h-8 flex-wrap items-center gap-2 font-medium">
              {{ field.label }}
              <Button v-if="field.value && !dossierEvidence(entry, field) && (field.workbook_file || field.source?.startsWith('系统信息 ·'))"
                size="sm" variant="link" @click="$emit('open-extracted', target)">
                <Table2 data-icon="inline-start" aria-hidden="true" />
                查看台账<span class="sr-only">{{ scope }} · {{ field.label }}</span>
              </Button>
              <Evidence v-else :field="field" />
            </dt>
            <dd class="whitespace-pre-wrap leading-6 text-secondary-foreground">{{ field.value || '未提取' }}</dd>
            <dd v-if="field.source || field.item_name" class="mt-1 text-xs leading-5 text-muted-foreground">
              来源 · {{ field.source || field.item_name }}
            </dd>
          </div>
        </dl>
      </section>
    </DossierLoad>

    <div class="grid min-w-0 grid-cols-1 items-start gap-3 @min-[54rem]:grid-cols-[2fr_3fr]">
      <div class="flex min-w-0 flex-col gap-3">
        <AppCard v-if="summary" body-class="px-4 py-1">
          <template #header>
            <div>
              <h4 class="font-semibold">资源概况</h4>
              <p class="mt-1 text-xs leading-5 text-muted-foreground">按表列出记录数，不汇总为实物资产数量。</p>
            </div>
          </template>
          <EmptyState v-if="!summary.resources.length" title="未提取资源台账" />
          <dl v-else class="divide-y divide-border">
            <div v-for="resource in summary.resources" :key="resource.label" class="flex flex-wrap items-center gap-2 py-2.5">
              <dt class="min-w-0 flex-[1_1_8rem]">
                {{ resource.label }}
                <span v-if="resource.partial" class="block text-xs text-muted-foreground">另有来源异常</span>
              </dt>
              <dd class="ml-auto flex flex-wrap items-center justify-end gap-2">
                <span v-if="['inherited', 'stale'].includes(resource.status)" class="text-xs text-muted-foreground">
                  {{ sourceRound(resource.source_run_id) }}
                </span>
                <span v-if="resource.count != null" class="num font-semibold">{{ resource.count }} 条</span>
                <Badge :variant="resourceStates[resource.status]?.tone || 'neutral'">
                  {{ resourceStates[resource.status]?.text || '待核对' }}
                </Badge>
              </dd>
            </div>
          </dl>
        </AppCard>

        <AppCard body-class="p-0">
          <template #header><h4 class="font-semibold">常用运维文档</h4></template>
          <DossierLoad label="运维文档" :state="entry.documents" v-slot="{ data }">
            <EmptyState v-if="!data.documents.length" title="未找到可定位的运维文档" />
            <ul v-else class="divide-y divide-border px-3">
              <li v-for="doc in pageOf(data.documents, documentPage)" :key="doc.review_item_id + '-' + doc.material_id" class="py-1">
                <Button size="block" variant="ghost" class="w-full gap-1 px-2 py-2" aria-haspopup="dialog"
                  @click="$emit('open-item', dossierEvidence(entry, doc, true))">
                  <span class="flex items-center gap-2 text-accent-foreground">
                    <FileText data-icon="inline-start" aria-hidden="true" />
                    <span class="min-w-0">{{ doc.file_name }}</span>
                  </span>
                  <span class="pl-7 text-xs font-normal text-muted-foreground">
                    {{ doc.label }}<template v-if="doc.inherited"> · 沿用{{ doc.evidence_run_no ? '第 ' + doc.evidence_run_no + ' 轮' : '历史材料' }}</template>
                  </span>
                </Button>
              </li>
            </ul>
          </DossierLoad>
          <template v-if="entry.documents.data?.documents.length > pageSize" #footer>
            <AppPagination v-model:page="documentPage" :label="scope + '运维文档分页'" unit="份" class="w-full"
              fixed-size :total="entry.documents.data.documents.length" :page-size="pageSize" />
          </template>
        </AppCard>
      </div>

      <div class="flex min-w-0 flex-col gap-3">
        <AppCard v-if="summary" body-class="px-4 py-1">
          <template #header>
            <div>
              <h4 class="font-semibold">运维保障</h4>
              <p class="mt-1 text-xs leading-5 text-muted-foreground">下列状态为检查项的材料审核结论。人工确认保留原结论。</p>
            </div>
          </template>
          <dl class="divide-y divide-border">
            <div v-for="field in summary.operations" :key="field.label" class="flex flex-wrap items-start gap-x-4 gap-y-1 py-2">
              <dt class="flex min-h-8 min-w-28 items-center gap-2 font-medium">
                {{ field.label }}
                <Badge v-if="field.status === 'missing'" variant="neutral">无结论</Badge>
                <StatusBadge v-else :status="field.status" />
              </dt>
              <dd class="flex min-w-0 flex-[1_1_14rem] items-start justify-between gap-2">
                <div class="min-w-0 py-1 leading-6">
                  <p class="whitespace-pre-wrap">{{ field.value || '未提取材料记载' }}</p>
                  <p v-if="field.source || field.item_name" class="text-xs leading-5 text-muted-foreground">
                    来源 · {{ field.source || field.item_name }}
                  </p>
                </div>
                <Evidence :field="field" />
              </dd>
            </div>
          </dl>
        </AppCard>

        <AppCard body-class="p-0">
          <template #header>
            <div class="min-w-0">
              <h4 class="font-semibold">预审遗留问题</h4>
              <p class="mt-1 text-xs leading-5 text-muted-foreground">截至第 {{ run.run_no }} 轮，保留预警、待核对和人工处置记录。</p>
            </div>
          </template>
          <template #actions>
            <Button size="sm" variant="outline" @click="$emit('open-rectification', target)">
              查看整改清单<span class="sr-only">{{ scope }}</span>
              <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          </template>
          <DossierLoad label="预审遗留问题" :state="entry.history" v-slot="{ data }">
            <Alert v-if="data.truncated" variant="warning" role="status">
              <AlertDescription class="text-inherit">历史已截断或不连续，仅列出可追踪范围内的问题。</AlertDescription>
            </Alert>
            <EmptyState v-if="!data.issues.length" title="追踪范围内暂无预审遗留问题" />
            <ul v-else class="divide-y divide-border px-4">
              <li v-for="issue in pageOf(data.issues, issuePage)" :key="issue.id" class="py-3">
                <div class="flex flex-wrap items-center gap-2">
                  <Badge :variant="statuses[issue.status]?.tone || 'neutral'">{{ statuses[issue.status]?.label || '待核对' }}</Badge>
                  <span v-if="issue.severity" class="text-xs text-muted-foreground">
                    {{ issue.status === 'manual' ? '原' : '' }}{{ statusMeta(issue.severity).text }}
                  </span>
                  <span class="min-w-0 font-medium">{{ issue.item_name }}</span>
                </div>
                <p class="mt-1 leading-6">{{ issue.title }}</p>
                <p v-if="issue.manual" class="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                  第 {{ issue.manual.run_no }} 轮人工确认<template v-if="issue.manual.username"> · {{ issue.manual.username }}</template><template v-if="issue.manual.reason"> · {{ issue.manual.reason }}</template>
                </p>
              </li>
            </ul>
          </DossierLoad>
          <template v-if="entry.history.data?.issues.length > pageSize" #footer>
            <AppPagination v-model:page="issuePage" :label="scope + '预审遗留问题分页'" unit="组问题" class="w-full"
              fixed-size :total="entry.history.data.issues.length" :page-size="pageSize" />
          </template>
        </AppCard>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import { ArrowUpRight, FileSearch, FileText, Table2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AppCard from '../ui/AppCard.vue'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import StatusBadge from '../ui/StatusBadge.vue'
import DossierLoad from './DossierLoad.vue'
import { dossierEvidence } from '../../lib/dossier'
import { formatFullDate, reviewDomainLabel, reviewDomainOf, statusMeta } from '../../lib/format'
import { historyStatuses as statuses } from '../../lib/rectificationHistory'

const props = defineProps({
  entry: { type: Object, required: true },
  runs: { type: Array, required: true },
  systemName: { type: String, default: '' },
})
defineEmits(['open-item', 'open-extracted', 'open-rectification'])
const [DefineEvidence, Evidence] = createReusableTemplate()
const summary = computed(() => props.entry.summary.data)
const run = computed(() => ({ ...props.entry.run, ...summary.value }))
const target = computed(() => ({
  systemId: props.entry.systemId, domain: props.entry.domain, runId: props.entry.run.id, runNo: props.entry.run.run_no,
}))
const scope = computed(() => reviewDomainLabel(props.entry.domain) + ' · 第 ' + run.value.run_no + ' 轮')
const resourceStates = {
  ready: { text: '已提取', tone: 'info' },
  empty: { text: '空表' },
  missing: { text: '未提取' },
  failed: { text: '提取失败', tone: 'bad' },
  stale: { text: '已过期', tone: 'warn' },
  inherited: { text: '沿用', tone: 'info' },
  conflict: { text: '记录冲突', tone: 'warn' },
}

function sourceRound(id) {
  const source = props.runs.find(row => row.id === id && reviewDomainOf(row.review_domain || row.domain) === props.entry.domain)
  return source ? '第 ' + source.run_no + ' 轮' : ''
}

const pageSize = 5
const issuePage = ref(1)
const documentPage = ref(1)
const pageOf = (items, page) => items.slice((page - 1) * pageSize, page * pageSize)
watch(() => props.entry.documents.data, () => { documentPage.value = 1 })
watch(() => props.entry.history.data, () => { issuePage.value = 1 })
</script>
