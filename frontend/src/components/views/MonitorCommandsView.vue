<template>
  <div class="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
    <!-- 加载骨架 -->
    <div v-if="loading && !payload" role="status" aria-label="正在加载监控命令" class="space-y-3">
      <Skeleton class="h-28 rounded-xl" />
      <Skeleton class="h-64 rounded-xl" />
    </div>

    <Alert v-else-if="error" variant="destructive" class="flex items-center gap-3">
      <AlertCircle aria-hidden="true" />
      <AlertDescription class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ error }}</AlertDescription>
      <Button variant="outline" size="sm" @click="loadData()">重试</Button>
    </Alert>

    <template v-else>
      <AppCard body-class="p-0">
        <template #header>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-base font-bold text-slate-800">监控命令参考</h2>
              <Badge variant="info">共 {{ totalItems }} 个监控项</Badge>
              <Badge v-if="payload?.run_no" variant="neutral">第 {{ payload.run_no }} 轮</Badge>
            </div>

            <!-- 合并模式：列出参与合并的来源轮次，让每行命令都能对回所属域与域内轮次 -->
            <div v-if="mergedSourceRuns.length" class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span class="text-xs text-slate-400">来源轮次</span>
              <Badge variant="secondary"
                v-for="run in mergedSourceRuns"
                :key="`${run.review_domain}-${run.review_run_id}`"
              >
                {{ reviewDomainLabel(run.review_domain) }}
                <template v-if="run.domain_run_no">域内第 {{ run.domain_run_no }} 轮</template>
                <template v-else-if="runNoMap[run.review_run_id]">第 {{ runNoMap[run.review_run_id] }} 轮</template>
              </Badge>
            </div>
          </div>
        </template>

        <template #actions>
          <div class="flex flex-wrap items-center gap-2">
            <!-- Shell 切换：全局选择要查看/复制的命令版本 -->
            <SegmentedControl v-model="shell" label="命令环境" :options="shellOptions" />

            <Button
              type="button"
              variant="outline" size="sm"
              :disabled="loading || downloading || !totalItems"
              @click="downloadXlsx"
            >
              <Download data-icon="inline-start" aria-hidden="true" />
              {{ downloading ? '导出中…' : '导出当前范围全部' }}
            </Button>

            <Button type="button" variant="outline" size="sm" :disabled="loading" @click="loadData()">
              <RefreshCw data-icon="inline-start" aria-hidden="true" /> {{ loading ? '刷新中…' : '刷新' }}
            </Button>
          </div>
        </template>

        <p v-if="totalItems" class="px-4 py-2 text-xs leading-5 text-muted-foreground">
          <strong class="font-medium text-foreground">导出范围 · {{ exportScope }}</strong>
          <span> · 共 {{ totalItems }} 项，包含 Bash 和 PowerShell。类别、来源域和搜索仅筛选下方列表。</span>
        </p>
        <!-- 下载失败提示：错误正文是 JSON blob，需单独解析 -->
        <Alert v-if="downloadError" variant="destructive">{{ downloadError }}</Alert>

        <!-- 来源工作簿状态：说明本轮命令基于哪些快照生成 -->
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 bg-slate-50/40 px-5 py-2.5 text-xs">
          <span class="font-medium text-muted-foreground">命令来源</span>
          <div v-for="state in workbookStates" :key="state.key" class="flex flex-wrap items-center gap-1.5">
            <span class="font-semibold text-slate-700">{{ state.label }}</span>
            <span class="rounded px-1.5 py-0.5 text-xs font-medium" :class="statusClass(state.data.status)">
              {{ statusText(state.data.status) }}
            </span>
            <span v-if="state.roundNo" class="text-muted-foreground">第 {{ state.roundNo }} 轮</span>
            <span v-if="state.unused" class="text-muted-foreground" title="主机账号清单不参与监控命令生成，仅供信息提取查看">不参与命令生成</span>
            <span v-if="state.data.error?.message" class="text-rose-600">（{{ state.data.error.message }}）</span>
          </div>
          <p v-if="!workbookStates.length" class="text-muted-foreground">未记录来源清单的提取状态。</p>
        </div>

        <!-- 六类监控项过滤与检索：来源域筛选排在搜索框左边，都是对下方列表的筛 -->
        <div
          v-if="totalItems"
          class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-5 py-3"
        >
          <SegmentedControl v-model="activeCategory" label="监控类别" :options="categoryTabs" />

          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <!-- 只有合并多个域的快照时才需要来源域筛选，单一历史轮次不显示 -->
            <template v-if="showDomainFilter">
              <span class="text-xs font-medium text-muted-foreground">来源域</span>
              <SegmentedControl v-model="activeDomain" label="来源域" :options="domainFilters" />
            </template>

            <div class="w-52 max-w-full sm:w-64">
              <SearchField
                v-model="searchQuery"
                label="搜索监控项"
                placeholder="搜索监控项、目标或来源…"
              />
            </div>
          </div>
        </div>

        <!-- 全部为空：六类均无可用监控项 -->
        <EmptyState v-if="!totalItems" :icon="SquareTerminal" title="本轮暂无可生成的监控命令"
          hint="命令只从明确填写的主机、端口、挂载点、URL 与命名空间字段生成。请先提交并解析成功 B/M/S 应用系统《系统资产表》《接口清单》及可选的《容器 K8S 资产表》，或 S 域 OS 纳管《交维设备清单》，再回到本页查看。" />
        <EmptyState v-else-if="!filteredItems.length" title="未找到匹配的监控项" hint="请清除或更换搜索关键字。" />

        <!-- 监控项列表 -->
        <div v-else class="space-y-1.5 border-t border-slate-100 bg-slate-50/30 p-2.5">
          <Card as="article"
            v-for="(item, idx) in visibleItems"
            :key="item.item_id"
            class="min-w-0 gap-0 py-0 shadow-none"
          >
            <!-- 标题行：序号与名称做主视觉 -->
            <div class="flex flex-wrap items-start justify-between gap-2.5 px-3.5 pt-2.5">
              <div class="flex min-w-0 flex-[1_1_11rem] items-start gap-2">
                <span class="mt-px shrink-0 font-mono text-xs text-muted-foreground">{{ String(idx + 1).padStart(2, '0') }}</span>
                <h3 class="min-w-0 text-sm font-semibold leading-snug text-slate-900 sm:text-[0.9375rem]">{{ item.title }}</h3>
              </div>

              <!-- 合并模式下按来源域标注：同一系统可并存多个域，条目来源需要能对回去 -->
              <div class="flex flex-wrap items-center gap-1.5">
                <Badge v-if="hasMergedSources && item.sourceDomain" variant="neutral">{{ reviewDomainLabel(item.sourceDomain) }}</Badge>
                <Badge v-if="!item.command" variant="neutral">暂无脚本</Badge>
                <Badge v-else :variant="item.command.ready ? 'ok' : 'warn'">
                  {{ item.command.ready ? '参数完整' : '待填模板' }}
                </Badge>
              </div>
            </div>

            <!-- 属性与监控目标：逐项写全标签便于读懂，与目标同行排列 -->
            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 text-xs">
              <span class="inline-flex items-center gap-1">
                <span class="text-muted-foreground">监控分类</span>
                <span class="font-medium text-slate-600">{{ item.categoryName }}</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <span class="text-muted-foreground">检查方式</span>
                <span class="font-medium text-slate-600">{{ checkText(item.check_type) }}</span>
              </span>
              <span
                v-if="item.alarm_level"
                class="inline-flex items-center gap-1"
                title="按检查类型给出的参考告警级别；数值项的告警阈值仍需在监控平台配置"
              >
                <span class="text-muted-foreground">参考告警级别</span>
                <span class="font-medium text-slate-600">{{ item.alarm_level }} 级</span>
              </span>
              <span
                v-if="intervalText(item.check_interval_seconds)"
                class="inline-flex items-center gap-1"
                title="按检查类型给出的参考检测间隔，不是拨测超时时间"
              >
                <span class="text-muted-foreground">检测间隔</span>
                <span class="font-medium text-slate-600">{{ intervalText(item.check_interval_seconds) }}</span>
              </span>

              <!-- 监控目标：与属性同行，用边框胶囊区分出可核对的目标值 -->
              <span
                v-for="entry in targetEntries(item)"
                :key="entry.key"
                class="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-ctl)] border border-slate-200/70 bg-slate-50/80 px-2 py-0.5"
              >
                <span class="text-muted-foreground">{{ entry.label }}</span>
                <span class="min-w-0 font-mono font-medium text-slate-800">{{ entry.value }}</span>
              </span>
            </div>

            <!-- 警告：来源过期、绑定不唯一、方法未测等 -->
            <div v-if="item.warnings?.length" class="mt-1.5 space-y-1 px-3.5">
              <p
                v-for="(warn, wi) in item.warnings"
                :key="wi"
                class="flex items-start gap-1.5 rounded-[var(--radius-ctl)] bg-amber-50/70 px-2.5 py-1 text-xs leading-[1.45] text-amber-800"
              >
                <TriangleAlert :size="13" class="mt-0.5 shrink-0" />
                <span class="min-w-0">{{ warn.message }}</span>
              </p>
            </div>

            <p v-if="!item.command" class="mx-3.5 mt-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              暂无 {{ shellLabel(shell) }} 脚本，请切换命令环境查看。
            </p>
            <template v-else>
              <div v-if="!item.command.ready" class="mx-3.5 mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span class="font-medium text-amber-800">待填参数</span>
                <Badge v-for="(param, pi) in item.command.parameters" :key="pi" variant="warn" class="max-w-full whitespace-normal">
                  {{ parameterText(param.name) }}（{{ reasonText(param.reason) }}）
                </Badge>
                <span v-if="!item.command.parameters.length" class="text-muted-foreground">未列出参数，请核对脚本后再使用。</span>
              </div>
              <div class="mx-3.5 mt-2 overflow-hidden rounded-[var(--radius-ctl)] bg-slate-900">
                <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-white/10 px-3 py-1">
                  <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300">
                    <span class="font-semibold text-white">{{ shellLabel(shell) }}</span>
                    <span>{{ executionText(item.command) }}</span>
                    <span v-if="item.command.dependencies?.length">依赖 {{ item.command.dependencies.join('、') }}</span>
                  </div>
                  <Button
                    variant="ghost" size="sm"
                    class="text-slate-200 enabled:hover:bg-white/10 enabled:hover:text-white"
                    :disabled="feedback?.state === 'pending'"
                    @click="copy(item.item_id, item.command.command)"
                  >
                    <Check v-if="copyState(item) === 'done'" data-icon="inline-start" aria-hidden="true" />
                    <Copy v-else data-icon="inline-start" aria-hidden="true" />
                    {{ copyState(item) === 'done' ? '已复制' : item.command.ready ? '复制命令' : '复制模板' }}
                  </Button>
                </div>
                <p v-if="copyState(item) === 'failed'" role="alert" class="px-3 pt-2 text-xs text-amber-200">
                  复制失败，请选中下方{{ item.command.ready ? '命令' : '模板' }}手动复制。
                </p>
                <pre tabindex="0" class="max-h-72 select-all overflow-auto px-3 py-2 font-mono text-xs leading-[1.45] whitespace-pre-wrap break-all text-slate-100"><template v-for="(seg, si) in commandSegments(item.command.command)" :key="si"><span v-if="seg.placeholder" class="rounded bg-amber-400/25 px-0.5 font-semibold text-amber-200">{{ seg.text }}</span><span v-else>{{ seg.text }}</span></template></pre>

                <!-- 输出契约：横线与命令分隔，正常输出绿色、异常输出红色 -->
                <div
                  v-if="outputMeta(item.command.output)"
                  class="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-white/10 px-3 py-1 text-xs"
                >
                  <span class="text-slate-300">输出</span>
                  <span class="inline-flex items-center gap-1.5">
                    <span class="text-slate-300">正常</span>
                    <span class="font-mono font-semibold text-emerald-400">{{ outputMeta(item.command.output)?.success }}</span>
                  </span>
                  <span class="inline-flex items-center gap-1.5">
                    <span class="text-slate-300">异常</span>
                    <span class="font-mono font-semibold text-rose-400">{{ outputMeta(item.command.output)?.failure }}</span>
                  </span>
                </div>
              </div>
            </template>

            <!-- 预计业务影响：后端按检查类型生成的参考说明，不代表已有故障 -->
            <p v-if="item.expected_business_impact" class="mx-3.5 mt-1 flex gap-1.5 text-xs leading-[1.5] text-slate-500">
              <Info :size="13" class="mt-0.5 shrink-0 text-slate-300" />
              <span><span class="font-medium text-slate-600">预计业务影响</span> · {{ item.expected_business_impact }}</span>
            </p>

            <!-- 来源可追溯信息：整条置底并弱化，需要溯源时再看 -->
            <div class="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 border-t border-slate-100 bg-slate-50/60 px-3.5 py-1 text-xs leading-[1.45] text-muted-foreground">
              <span class="font-medium text-slate-500">来源</span>
              <span>{{ sourceText(item.source) }}</span>
              <span v-if="sourceRoundNo(item.source)">第 {{ sourceRoundNo(item.source) }} 轮快照</span>
              <span v-if="sourceFieldsText(item.source)" class="min-w-0">字段: {{ sourceFieldsText(item.source) }}</span>
              <span v-if="item.source?.extraction_status === 'stale'" class="text-amber-600">提取状态: 沿用旧值</span>
              <span v-else-if="item.source?.extraction_status === 'inherited'" class="text-blue-600">提取状态: 继承历史</span>
            </div>
          </Card>

          <!-- 分批展开剩余监控项 -->
          <div v-if="hiddenCount" class="flex justify-center pt-1">
            <Button
              type="button"
              variant="outline" size="sm"
              @click="visibleCount += PAGE_SIZE"
            >
              显示更多（剩余 {{ hiddenCount }} 项）
            </Button>
          </div>
        </div>
      </AppCard>

      <p class="px-1 text-xs leading-5 text-muted-foreground">
        参数完整仅表示必填值已提供。目标可达性、执行权限和依赖仍需核实。本页仅提供参考，命令须经监控平台审核后配置。
      </p>
    </template>
  </div>
</template>

<script setup>
import { Card } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import EmptyState from '../ui/EmptyState.vue'
import { Button } from '@/components/ui/button'
import SegmentedControl from '@/components/ui/SegmentedControl.vue'
import SearchField from '@/components/ui/SearchField.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertCircle, Check, Copy, Download, Info, RefreshCw, SquareTerminal, TriangleAlert } from 'lucide-vue-next'
import { useCopyFeedback } from '../../composables/useCopyFeedback'
import { monitorCommand } from '../../lib/monitorCommand'
import AppCard from '../ui/AppCard.vue'
import { downloadMonitorCommandsXlsx, fetchSystemMonitorCommands, scopeParams } from '../../api'
import { readBlobError, readError, reviewDomainLabel, reviewDomainOf, saveBlob } from '../../lib/format'

const props = defineProps({
  system: { type: Object, default: null },
  systemId: { type: [Number, String], default: null },
  runId: { type: [Number, String], default: null },
  rounds: { type: Array, default: () => [] },
  // 聚合模式（全部域）由父组件传 'all' 且 runId 为 null；单轮模式传具体 runId。
  reviewDomain: { type: String, default: 'all' },
  // 终端任务完成后由父组件递增，强制重新取数（system/run/域可能都没变）。
  refreshKey: { type: Number, default: 0 },
})

const loading = ref(false)
const error = ref('')
const downloadError = ref('')
const downloading = ref(false)
const payload = ref(null)
const shell = ref('bash')
const activeCategory = ref('all')
const activeDomain = ref('all')
const searchQuery = ref('')
const { feedback, copy, resetCopy } = useCopyFeedback()
let loadRequest = 0
let loadController = null

const shellOptions = [
  { label: 'Bash', value: 'bash' },
  { label: 'PowerShell', value: 'powershell' },
]

// 与后端 CHECK_NAMES 保持一致；未收录的检查类型直接回显原值。
const CHECK_NAMES = {
  icmp_alive: 'ICMP 存活',
  tcp_connect_status: '端口连通状态',
  tcp_connect_latency_ms: '端口连接耗时',
  process_exists: '进程存在',
  disk_total_bytes: '文件系统总容量',
  disk_free_bytes: '文件系统可用容量',
  disk_used_percent: '文件系统使用率',
  http_status: 'HTTP 状态',
  http_latency_ms: 'HTTP 响应耗时',
  k8s_service_ready: '容器服务就绪',
  log_recently_updated: '日志更新检测',
}

const WORKBOOK_LABELS = {
  assets: '资产表',
  interfaces: '接口清单',
  k8s: '容器 K8S 资产表',
  devices: '交维设备清单',
  accounts: '主机账号清单',
}

const TARGET_LABELS = {
  host: '目标',
  port: '端口',
  url: 'URL',
  mount_point: '挂载点',
  namespace: '命名空间',
  service_name: '服务名',
  // 清单里的集群名只是展示元数据，不能当作 kubectl context 使用。
  cluster_name: '集群(仅展示)',
}

const PARAMETER_LABELS = {
  host: '主机地址',
  port: '端口',
  url: 'URL/地址',
  mount_point: '挂载点/目录',
  process_name: '进程标识',
  context: 'kubeconfig context',
  namespace: '命名空间',
  service_name: '服务名称',
  host_binding: '执行主机绑定',
  log_path: '日志文件路径',
  log_file: '日志文件路径',
  max_idle_minutes: '最大空闲分钟数',
  windows_mount_point: 'Windows 挂载点',
  linux_mount_point: 'Linux 挂载点',
  kubeconfig_context: 'kubeconfig context',
}

const REASON_LABELS = {
  missing: '缺失',
  invalid: '无效',
  ambiguous: '不唯一',
  platform_mismatch: '平台不匹配',
  unsupported_mapping: '无可用映射',
}

const EXECUTION_LABELS = {
  remote: '监控机远程拨测',
  local: '被监控主机本机执行',
  kubeconfig: '需 kubeconfig 的监控机执行',
}

const runNoMap = computed(() => {
  const map = {}
  props.rounds.forEach((r) => {
    if (r.id) map[r.id] = r.run_no
  })
  return map
})

// 这一族接口的范围参数必须互斥构造：有 run_id 就只看该历史轮次，否则显式给 review_domain。
// runId 为 null 也要带上 review_domain=all，避免落到「全局最近单轮」的兼容分支。
const requestParams = computed(() => scopeParams({
  reviewDomain: props.reviewDomain || 'all',
  runId: props.runId,
}))

const exportScope = computed(() => {
  const name = props.system?.display_name || props.system?.system_name || ('系统 #' + props.systemId)
  const domain = reviewDomainLabel(props.reviewDomain)
  if (!props.runId) return [name, domain, props.reviewDomain === 'all' ? '各域最新轮次' : '最新一轮'].join(' · ')
  const round = runNoMap.value[props.runId] || payload.value?.run_no
  return [name, domain, round ? '第 ' + round + ' 轮' : '轮次 ID ' + props.runId].join(' · ')
})

// 合并结果才有来源轮次与逐行来源域（review_domain=all 且带 source_runs）。
const hasMergedSources = computed(() => payload.value?.review_domain === 'all' && Array.isArray(payload.value?.source_runs))
const mergedSourceRuns = computed(() => (hasMergedSources.value ? payload.value.source_runs.filter((run) => run?.review_domain) : []))

// 后端只返回本轮实际涉及的来源工作簿状态。
// OS 账号清单会出现在工作簿状态里，但后端明确不从账号表生成命令，需要标注避免误解。
const workbookStates = computed(() => Object.entries(payload.value?.workbook_states || {})
  .map(([key, data]) => ({
    key,
    label: WORKBOOK_LABELS[key] || key,
    data,
    roundNo: data?.source_run_id ? runNoMap.value[data.source_run_id] : null,
    unused: key === 'accounts',
  })))

// 六类固定返回，此处按分类展开成条目并携带分类名。
const categorizedItems = computed(() => {
  const list = []
  ;(payload.value?.categories || []).forEach((cat) => {
    ;(cat.items || []).forEach((item) => {
      list.push({
        ...item,
        categoryKey: cat.key,
        categoryName: cat.name,
        // 合并模式下每行归属于某个来源域；单轮模式没有来源域之分。
        sourceDomain: reviewDomainOf(item.source_review_domain || item.review_domain || item.source?.review_domain),
        searchText: [
          item.title,
          cat.name,
          item.check_type,
          item.source?.sheet,
          ...Object.values(item.target || {}).map(String),
        ].join(' ').toLowerCase(),
      })
    })
  })
  return list
})

const totalItems = computed(() => categorizedItems.value.length)

// 后端固定返回六类，但多数轮次只有其中几类有数据；计数为 0 的分类不展示，避免出现空标签页。
const categoryTabs = computed(() => [
  { value: 'all', label: '全部', count: totalItems.value },
  ...(payload.value?.categories || [])
    .map((cat) => ({ value: cat.key, label: cat.name, count: (cat.items || []).length }))
    .filter((cat) => cat.count > 0),
])

// 来源域筛选：只在合并模式且确实出现多个域时展示。
const domainFilters = computed(() => {
  const domains = [...new Set(categorizedItems.value.map((item) => item.sourceDomain).filter(Boolean))]
  if (domains.length < 2) return []
  return [
    { value: 'all', label: '全部' },
    ...domains.map((value) => ({ value, label: reviewDomainLabel(value) })),
  ]
})

const showDomainFilter = computed(() => hasMergedSources.value && domainFilters.value.length > 1)

const filteredItems = computed(() => {
  let list = categorizedItems.value
  if (activeCategory.value !== 'all') {
    list = list.filter((item) => item.categoryKey === activeCategory.value)
  }
  if (activeDomain.value !== 'all') {
    list = list.filter((item) => item.sourceDomain === activeDomain.value)
  }
  const q = searchQuery.value.trim().toLowerCase()
  if (q) list = list.filter((item) => item.searchText.includes(q))
  return list
})

// 单轮可能产生上百个监控项（OS 主机实测可达 180 项），逐批渲染避免一次挂载过多命令块。
const PAGE_SIZE = 40
const visibleCount = ref(PAGE_SIZE)
const visibleItems = computed(() => filteredItems.value.slice(0, visibleCount.value).map(item => ({
  ...item,
  command: monitorCommand(item, shell.value),
})))
const hiddenCount = computed(() => Math.max(filteredItems.value.length - visibleCount.value, 0))

watch([activeCategory, activeDomain, searchQuery], () => {
  visibleCount.value = PAGE_SIZE
})

watch([shell, activeCategory, activeDomain, searchQuery], resetCopy)

function shellLabel(value) {
  return value === 'bash' ? 'Bash' : 'PowerShell'
}

function checkText(value) {
  return CHECK_NAMES[value] || value || '监控项'
}

function reasonText(value) {
  return REASON_LABELS[value] || value || '待填'
}

function parameterText(name) {
  return PARAMETER_LABELS[name] || name || '参数'
}

function copyState(item) {
  return feedback.value?.key === item.item_id ? feedback.value?.state : null
}

// v2 起由服务端下发 execution_label（本机/所有机器/需集群权限），旧响应回落到本地映射。
function executionText(command) {
  if (command?.execution_label) return command.execution_label
  return EXECUTION_LABELS[command?.execution] || '执行位置未标注'
}

// 检测间隔 JSON 为秒；标签里已写明"检测间隔"，此处只给出时长，与导出的 Excel 口径一致。
function intervalText(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return ''
  const minutes = Math.round(value / 60)
  return minutes >= 1 ? `${minutes} 分钟` : `${value} 秒`
}

// 输出契约：status 类命令成功输出固定字面量，number 类命令输出带单位的数值。
function outputMeta(output) {
  if (!output) return null
  const failure = output.failure || 'ERROR'
  if (output.type === 'number') return { success: `数值 (${output.unit || '—'})`, failure }
  return { success: output.success || 'OK', failure }
}

// target.host 在远程拨测项里是被拨测地址，在本机执行项（磁盘、进程检查）里是执行主机绑定，
// 因此标签按命令的执行位置区分，避免把本机绑定误写成拨测目标。
function targetEntries(item) {
  const execution = item.command?.execution
  const hostLabel = execution === 'remote' ? '拨测目标' : '执行主机'
  return Object.entries(item.target || {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => ({
      key,
      label: key === 'host' ? hostLabel : (TARGET_LABELS[key] || key),
      value,
    }))
}

function sourceText(source) {
  if (!source) return '—'
  const workbook = WORKBOOK_LABELS[source.workbook] || source.workbook || '清单'
  const parts = [workbook]
  if (source.sheet) parts.push(`《${source.sheet}》`)
  if (source.row_number) parts.push(`第 ${source.row_number} 行`)
  return parts.join(' ')
}

function sourceRoundNo(source) {
  const id = source?.source_run_id
  return id ? runNoMap.value[id] || null : null
}

function sourceFieldsText(source) {
  return (source?.fields || []).map((field) => field.name).filter(Boolean).join('、')
}

// 命令文本按占位符切段，便于醒目提示待填值。
function commandSegments(command) {
  if (!command) return []
  const segments = []
  const pattern = /__FILL_[A-Z0-9_]+?__/g
  let last = 0
  let match
  while ((match = pattern.exec(command)) !== null) {
    if (match.index > last) segments.push({ text: command.slice(last, match.index), placeholder: false })
    segments.push({ text: match[0], placeholder: true })
    last = match.index + match[0].length
  }
  if (last < command.length) segments.push({ text: command.slice(last), placeholder: false })
  return segments
}

function statusText(status) {
  const map = {
    ready: '本轮解析',
    inherited: '沿用历史',
    stale: '解析异常(沿用旧值)',
    missing: '未提交',
    failed: '解析失败',
    ambiguous: '路径冲突',
  }
  return map[status] || status || '未知'
}

function statusClass(status) {
  if (status === 'ready') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status === 'inherited') return 'border-blue-200 bg-blue-50 text-blue-700'
  if (status === 'stale') return 'border-amber-200 bg-amber-50 text-amber-700'
  if (status === 'failed' || status === 'ambiguous') return 'border-rose-200 bg-rose-50 text-rose-700'
  return 'border-slate-200 bg-slate-100 text-slate-600'
}

async function downloadXlsx() {
  if (!props.systemId || downloading.value || loading.value || !totalItems.value) return
  const request = loadRequest
  downloading.value = true
  downloadError.value = ''
  try {
    const { blob, filename } = await downloadMonitorCommandsXlsx(props.systemId, requestParams.value)
    if (request === loadRequest) saveBlob(blob, filename)
  } catch (err) {
    const message = await readBlobError(err, '监控表下载失败。')
    if (request === loadRequest) downloadError.value = message
  } finally {
    if (request === loadRequest) downloading.value = false
  }
}

async function loadData() {
  resetCopy()
  downloadError.value = ''
  downloading.value = false
  loadController?.abort()
  // 切系统 / 切域 / 切轮次都可能并发在途，用请求序号丢弃过期响应。
  const request = ++loadRequest
  const controller = new AbortController()
  loadController = controller
  if (!props.systemId) {
    payload.value = null
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    const data = await fetchSystemMonitorCommands(props.systemId, requestParams.value, controller.signal)
    if (request !== loadRequest || controller.signal.aborted) return
    payload.value = data
  } catch (err) {
    if (request !== loadRequest || controller.signal.aborted) return
    error.value = readError(err, '生成监控命令参考失败。')
  } finally {
    if (request === loadRequest) loading.value = false
  }
}

watch(
  () => [props.systemId, props.runId, props.reviewDomain, props.refreshKey],
  () => {
    activeCategory.value = 'all'
    activeDomain.value = 'all'
    searchQuery.value = ''
    visibleCount.value = PAGE_SIZE
    payload.value = null
    loadData()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  loadRequest += 1
  loadController?.abort()
})
</script>
