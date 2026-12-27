<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="overlay-enter fixed inset-0 z-[85] flex items-start justify-center overflow-y-auto overscroll-contain bg-[color:var(--color-overlay)] px-2 pt-[6dvh] sm:px-3 sm:pt-[8dvh]"
      @click.self="close"
    >
      <section
        ref="panel"
        class="surface-popover flex max-h-[84dvh] w-full max-w-xl min-w-0 flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索与快捷面板"
        tabindex="-1"
      >
        <div class="flex shrink-0 items-center gap-1 p-2 sm:gap-2 sm:p-3">
          <div class="relative min-w-0 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref="inputRef"
              v-model="keyword"
              type="text"
              class="pl-9 text-base sm:text-sm"
              data-initial-focus
              aria-label="搜索系统、页面或操作"
              aria-describedby="command-hint"
              placeholder="搜索系统、页面或操作"
              @keydown="onInputKeydown"
            />
          </div>
          <Button v-if="keyword" variant="ghost" size="icon" aria-label="清空输入" @click="clearSearch">
            <X aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="sm" aria-label="关闭快捷面板" @click="close">
            <Kbd class="hidden sm:inline-flex">Esc</Kbd><span class="sm:hidden">关闭</span>
          </Button>
        </div>
        <Separator />

        <div data-results class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 sm:p-2">
          <div v-if="!flatEntries.length" class="px-4 py-8 text-center text-sm">
            <p class="font-medium">没有匹配的系统、页面或操作</p>
            <p class="mt-1 text-muted-foreground">试试系统简称、材料域或“投递”“设置”等关键词。</p>
          </div>
          <div v-for="(section, index) in sections" :key="section.key" role="group" :aria-label="section.label">
            <Separator v-if="index" class="my-2" />
            <p class="flex items-center justify-between gap-1 px-2 py-1.5 text-xs font-medium text-muted-foreground" aria-hidden="true">
              {{ section.label }}
              <span v-if="section.total > section.entries.length" class="font-normal">显示前 {{ section.entries.length }} 个，共 {{ section.total }} 个</span>
            </p>
            <div
              v-for="entry in section.entries"
              :key="entry.id"
              class="flex items-center gap-2 rounded-md px-2"
              :class="activeId === entry.id ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'"
              :aria-current="activeId === entry.id ? 'true' : undefined"
              @pointermove="activeId = entry.id"
              @focusin="activeId = entry.id"
            >
              <Button variant="ghost"
                type="button"
                class="min-w-0 flex-1 justify-start gap-2 border-0 px-0 py-2 text-left enabled:hover:bg-transparent sm:gap-3"
                :title="entry.title"
                @click="runEntry(entry)"
              >
                <component
                  :is="entry.icon"
                  class="size-4.5 shrink-0"
                  :class="entry.iconClass"
                  aria-hidden="true"
                />
                <span class="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <span class="col-span-2 truncate text-sm font-semibold sm:col-span-1">
                    {{ entry.title }}<span v-if="entry.statusLabel" class="sr-only">，{{ entry.statusLabel }}</span>
                  </span>
                  <Badge v-if="entry.badge" variant="outline" class="num row-start-2 sm:col-start-2 sm:row-span-2 sm:row-start-1">{{ entry.badge }}</Badge>
                  <span v-if="entry.subtitle" class="truncate text-xs text-muted-foreground" :class="!entry.badge && 'col-span-2'">{{ entry.subtitle }}</span>
                </span>
              </Button>
              <Button
                v-if="entry.kind === 'system'"
                variant="outline"
                size="sm"
                :aria-label="'快览 ' + entry.title"
                @click="quickPreviewSystem(entry.system)"
              >
                <PanelRightOpen data-icon="inline-start" class="hidden sm:block" aria-hidden="true" /> 快览
              </Button>
              <CornerDownLeft v-else-if="activeId === entry.id" class="mr-2 hidden size-4 shrink-0 sm:block" aria-hidden="true" />
            </div>
          </div>
        </div>

        <Separator />
        <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-muted px-3 py-2 text-xs text-muted-foreground sm:px-4">
          <span id="command-hint" class="flex items-center gap-2 max-sm:sr-only">
            <KbdGroup><Kbd>↑</Kbd><Kbd>↓</Kbd></KbdGroup> 选择 <Kbd>Enter</Kbd> 执行 <Kbd>Esc</Kbd> 关闭
          </span>
          <span role="status">显示 {{ flatEntries.length }} 项<span v-if="activeEntry" class="sr-only">，当前项 {{ activeEntry.title }}</span></span>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import {
  BookUser, Boxes, Calculator, CircleCheck, CornerDownLeft, Grid2X2, Download,
  KeyRound, LayoutDashboard, ListChecks, PanelRightOpen, Plus, RefreshCw,
  Search, Settings, TriangleAlert, X,
} from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Separator } from '@/components/ui/separator'
import { useModalFocus } from '../../composables/useModalFocus'
import { domainLabel, formatScore, overallScore, overallStatus, reviewDomainLabel } from '../../lib/format'

const props = defineProps({
  open: { type: Boolean, default: false },
  systems: { type: Array, default: () => [] },
})

const emit = defineEmits(['close', 'navigate', 'open-system', 'quick-view', 'action'])

const panel = ref(null)
const inputRef = ref(null)
let navigate = false
const keyword = ref('')
const activeId = ref('')

const navDefinitions = [
  { key: 'overview', label: '审核工作台', alias: '概览', subtitle: '待整改系统、最近审核与任务进度', icon: LayoutDashboard },
  { key: 'systems', label: '系统登记簿', subtitle: '全部在管系统筛选、排序与报告', icon: Boxes },
  { key: 'milestones', label: '材料域审核', alias: '交维总进度', subtitle: '登记簿中的各域审核结论与任务状态', icon: Grid2X2 },
  { key: 'tasks', label: '审核任务', subtitle: '进行中阶段进度与历史记录', icon: ListChecks },
  { key: 'contacts_book', label: '负责人列表', subtitle: '维护全局通知负责人通讯录', icon: BookUser },
  { key: 'workload', label: '纳管工作量', subtitle: 'OS 与中间件纳管人天测算', icon: Calculator },
  { key: 'settings', label: '系统设置', subtitle: 'AI 模型、邮件、覆盖映射与部署参数', icon: Settings },
]

const actionDefinitions = [
  { key: 'upload', label: '投递纳管材料', subtitle: '上传 ZIP 发起新系统或复审任务', icon: Plus },
  { key: 'templates', label: '下载材料模板', subtitle: '打开标准交维模板下载弹窗', icon: Download },
  { key: 'refresh', label: '刷新全部数据', subtitle: '重新拉取系统列表、任务与开关状态', icon: RefreshCw },
  { key: 'change-password', label: '修改管理员密码', subtitle: '更新当前登录账号密码', icon: KeyRound },
]

const systemStates = {
  passed: { statusLabel: '已通过', icon: CircleCheck, iconClass: 'text-success' },
  failed: { statusLabel: '未通过', icon: TriangleAlert, iconClass: 'text-destructive' },
  unknown: { icon: Boxes, iconClass: 'text-muted-foreground' },
}

function materialDomains(system) {
  if (system.review_domains?.length) return system.review_domains.map(reviewDomainLabel).join(' / ')
  return system.review_domain ? reviewDomainLabel(system.review_domain) : domainLabel(system)
}

const sections = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const matchText = (...parts) => !q || parts.some((p) => String(p || '').toLowerCase().includes(q))

  const systems = !q ? props.systems : props.systems.filter((sys) =>
    matchText(sys.display_name, sys.system_name, domainLabel(sys), materialDomains(sys), ...(sys.review_domains || [])),
  )
  const matchedSystems = systems
    .slice(0, 8)
    .map((sys) => {
      const score = overallScore(sys)
      const status = overallStatus(sys)
      return {
        id: `sys-${sys.id}`,
        kind: 'system',
        system: sys,
        title: sys.display_name || sys.system_name,
        subtitle: `${materialDomains(sys)} · ${sys.run_count || 0} 轮审核`,
        badge: score === null ? '未评分' : `${formatScore(score)} 分`,
        ...(systemStates[status] || systemStates.unknown),
      }
    })

  const matchedPages = navDefinitions
    .filter((item) => matchText(item.label, item.subtitle, item.key, item.alias))
    .map((item) => ({
      id: `nav-${item.key}`,
      kind: 'nav',
      target: item.key,
      title: item.label,
      subtitle: item.subtitle,
      icon: item.icon,
    }))

  const matchedActions = actionDefinitions
    .filter((item) => matchText(item.label, item.subtitle, item.key))
    .map((item) => ({
      id: `act-${item.key}`,
      kind: 'action',
      action: item.key,
      title: item.label,
      subtitle: item.subtitle,
      icon: item.icon,
    }))

  const result = []
  if (matchedSystems.length) result.push({ key: 'systems', label: '在管系统', entries: matchedSystems, total: systems.length })
  if (matchedPages.length) result.push({ key: 'pages', label: '页面导航', entries: matchedPages })
  if (matchedActions.length) result.push({ key: 'actions', label: '快捷操作', entries: matchedActions })
  return result
})

const flatEntries = computed(() => sections.value.flatMap((sec) => sec.entries))
const activeEntry = computed(() => flatEntries.value.find(entry => entry.id === activeId.value))
useModalFocus(panel, () => props.open, close, () => navigate ? document.getElementById('workspace') : null)

watch(() => props.open, open => {
  if (!open) return
  navigate = false
  keyword.value = ''
  activeId.value = flatEntries.value[0]?.id || ''
})

watch(flatEntries, list => {
  if (!list.some(item => item.id === activeId.value)) activeId.value = list[0]?.id || ''
})

watch(activeId, () => {
  panel.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

function clearSearch() {
  keyword.value = ''
  activeId.value = flatEntries.value[0]?.id || ''
  nextTick(() => inputRef.value?.focus())
}

function close() {
  emit('close')
}

function runEntry(entry) {
  if (!entry) return
  navigate = entry.kind === 'system' || entry.kind === 'nav'
  close()
  if (entry.kind === 'system') emit('open-system', entry.system)
  else if (entry.kind === 'nav') emit('navigate', entry.target)
  else if (entry.kind === 'action') emit('action', entry.action)
}

function quickPreviewSystem(system) {
  close()
  emit('quick-view', system)
}

function onInputKeydown(event) {
  const list = flatEntries.value
  if (event.isComposing || event.keyCode === 229 || !list.length) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const index = list.indexOf(activeEntry.value)
    const delta = event.key === 'ArrowDown' ? 1 : -1
    activeId.value = list[(index + delta + list.length) % list.length].id
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) runEntry(activeEntry.value)
  }
}
</script>

<style scoped>
footer :deep([data-slot="kbd"]) {
  border: 1px solid var(--color-hair-strong);
  border-radius: 0.25rem;
  background: var(--color-card);
  padding-inline: 0.375rem;
}
</style>
