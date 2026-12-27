<template>
  <header class="sticky top-0 z-40 shrink-0 border-b border-border bg-card">
    <div class="toolbar mx-auto flex min-h-15 w-full flex-wrap items-center gap-x-1 px-2 md:gap-x-2 md:px-4 lg:px-6"
      :class="{ 'max-w-[1680px]': !wide }">
      <Button
        variant="ghost"
        size="icon"
        class="toolbar-control lg:hidden"
        aria-label="切换导航"
        aria-controls="workspace-navigation"
        :aria-expanded="navOpen"
        @click="$emit('toggle-nav')"
      >
        <Menu aria-hidden="true" />
      </Button>
      <Button
        v-if="canGoBack"
        variant="ghost"
        class="toolbar-control"
        title="返回上一页"
        aria-label="返回上一页"
        @click="$emit('go-back')"
      >
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        <span class="toolbar-wide">返回</span>
      </Button>

      <Breadcrumb
        class="min-w-0 flex-1 overflow-hidden p-1 max-md:order-last max-md:basis-full"
        :class="!canGoBack && 'max-md:hidden'"
        aria-label="当前位置"
      >
        <BreadcrumbList class="flex-nowrap gap-1 sm:gap-1">
          <template v-for="(crumb, idx) in breadcrumbs" :key="crumb.label + idx">
            <BreadcrumbSeparator v-if="idx" class="shrink-0" :class="idx < breadcrumbs.length - 1 && 'toolbar-ancestor'" />
            <BreadcrumbItem
              class="min-w-0"
              :class="{ 'shrink-0': idx === breadcrumbs.length - 1, 'toolbar-ancestor': idx < breadcrumbs.length - 2 }"
            >
              <BreadcrumbLink v-if="crumb.clickable" as-child>
                <Button
                  variant="ghost"
                  size="sm"
                  class="min-w-0 shrink px-1.5 text-sm text-muted-foreground"
                  :title="crumb.label"
                  @click="$emit('crumb-click', crumb)"
                >
                  <span class="truncate">{{ crumb.label }}</span>
                </Button>
              </BreadcrumbLink>
              <BreadcrumbPage v-else-if="idx === breadcrumbs.length - 1" class="truncate px-1 font-semibold" :title="crumb.label">
                {{ crumb.label }}
              </BreadcrumbPage>
              <span v-else class="truncate px-1" :title="crumb.label">{{ crumb.label }}</span>
            </BreadcrumbItem>
          </template>
        </BreadcrumbList>
      </Breadcrumb>

      <div class="toolbar-actions ml-auto flex shrink-0 items-center gap-1 md:gap-2">
        <Button
          variant="outline"
          class="toolbar-control toolbar-search w-56 justify-start text-muted-foreground"
          aria-label="打开全局搜索与快捷面板 (Ctrl+K)"
          aria-keyshortcuts="Control+k Meta+k"
          aria-haspopup="dialog"
          title="全局搜索与快捷跳转 (Ctrl+K)"
          @click="$emit('open-palette')"
        >
          <Search data-icon="inline-start" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate text-left">搜索系统或操作</span>
          <KbdGroup><Kbd class="border border-border">Ctrl</Kbd><Kbd class="border border-border">K</Kbd></KbdGroup>
        </Button>

        <ActionMenu ref="templateMenu" label="下载材料模板" content-class="w-80" @open="loadTemplates()">
          <template #trigger>
            <Button variant="ghost" class="toolbar-control" aria-label="下载材料模板" title="下载材料模板">
              <Download data-icon="inline-start" aria-hidden="true" />
              <span class="toolbar-secondary">下载材料模板</span>
            </Button>
          </template>
          <DropdownMenuLabel class="px-3 py-2 text-sm font-semibold text-foreground">下载纳管材料模板</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <p v-if="templatesLoading" class="p-3 text-sm text-muted-foreground" role="status">正在加载模板…</p>
          <template v-else-if="templateError">
            <p class="px-3 py-2 text-sm text-destructive" role="alert">{{ templateError }}</p>
            <DropdownMenuItem class="px-3" @select.prevent="loadTemplates(true)">
              <RefreshCw aria-hidden="true" /> 重试
            </DropdownMenuItem>
          </template>
          <template v-else-if="templates.length">
            <DropdownMenuItem
              v-for="(template, index) in templates"
              :key="template.id"
              class="items-start gap-3 px-3 py-2.5"
              :disabled="!!downloadingId"
              @select.prevent="downloadTemplate(template, index)"
            >
              <FileArchive class="mt-0.5 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block font-medium break-words">{{ template.name }}</span>
                <span class="mt-0.5 block text-xs break-all text-muted-foreground">{{ downloadingId === template.id ? '正在下载…' : template.filename }}</span>
              </span>
            </DropdownMenuItem>
          </template>
          <p v-else class="p-3 text-sm text-muted-foreground" role="status">暂无可下载模板。</p>
        </ActionMenu>

        <Button class="toolbar-control" :class="!canGoBack && 'toolbar-upload'" aria-label="投递纳管材料" title="投递纳管材料" :disabled="loading" @click="$emit('upload')">
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span v-if="!canGoBack" class="hidden min-[360px]:inline md:hidden">投递</span>
          <span class="hidden md:inline" :class="canGoBack && 'toolbar-compact'">投递纳管材料</span>
        </Button>
        <Button variant="ghost" size="icon" class="toolbar-control" :aria-label="loading ? '正在刷新' : '刷新'" title="刷新数据" :disabled="loading" @click="$emit('refresh')">
          <RefreshCw aria-hidden="true" />
        </Button>
        <Separator orientation="vertical" class="toolbar-compact mx-1 my-2 hidden md:block" />
        <ActionMenu ref="accountMenu" label="账号操作">
          <template #trigger>
            <Button
              id="workspace-account"
              variant="ghost"
              class="toolbar-control gap-2 px-2 py-1"
              :aria-label="username + ' 账号操作'"
            >
              <span class="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                <UserRound aria-hidden="true" />
              </span>
              <span class="toolbar-secondary max-w-24 truncate">{{ username }}</span>
              <ChevronDown data-icon="inline-end" class="toolbar-secondary text-muted-foreground" aria-hidden="true" />
            </Button>
          </template>
          <DropdownMenuLabel class="truncate px-3 py-2 text-sm font-semibold text-foreground" :title="username">{{ username }}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem class="px-3" @select.prevent="accountAction('change-password')">
            <KeyRound aria-hidden="true" /> 修改密码
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" class="px-3" @select.prevent="accountAction('logout')">
            <LogOut aria-hidden="true" /> 退出登录
          </DropdownMenuItem>
        </ActionMenu>
      </div>
    </div>
  </header>
</template>

<script setup>
import { nextTick, ref } from 'vue'
import {
  ArrowLeft, ChevronDown, Download, FileArchive, KeyRound, LogOut,
  Menu, Plus, RefreshCw, Search, UserRound,
} from 'lucide-vue-next'
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import ActionMenu from './ActionMenu.vue'
import { Separator } from '@/components/ui/separator'
import { useMaterialTemplates } from '../../composables/useMaterialTemplates'

defineProps({
  wide: Boolean,
  loading: { type: Boolean, default: false },
  username: { type: String, default: 'admin' },
  breadcrumbs: { type: Array, default: () => [{ label: '审核工作台' }] },
  canGoBack: { type: Boolean, default: false },
  navOpen: { type: Boolean, default: false },
})

const emit = defineEmits([
  'upload', 'refresh', 'toggle-nav', 'go-back', 'crumb-click',
  'open-palette', 'notify', 'change-password', 'logout',
])

const accountMenu = ref(null)
const templateMenu = ref(null)
const { templates, loading: templatesLoading, error: templateError, downloadingId, load, download } = useMaterialTemplates()

async function loadTemplates(force = false) {
  const loading = load({ force })
  if (force) nextTick(() => templateMenu.value?.focusItem())
  await loading
  await nextTick()
  templateMenu.value?.focusItem()
}

function accountAction(action) {
  accountMenu.value?.close()
  emit(action)
}

async function downloadTemplate(template, index) {
  const result = await download(template)
  if (result.ok) templateMenu.value?.close()
  else {
    await nextTick()
    templateMenu.value?.focusItem(index)
    if (result.message) emit('notify', { title: '模板下载失败', message: result.message, tone: 'bad' })
  }
}
</script>

<style scoped>
.toolbar { container: toolbar / inline-size; }

/* 随工作区的实际可用宽度收起文案，优先为系统名和当前页签留出空间。 */
@container toolbar (width < 68rem) {
  .toolbar-wide, .toolbar-ancestor { display: none; }
}

@container toolbar (width < 60rem) {
  .toolbar-search {
    width: var(--control-height);
    justify-content: center;
    padding-inline: 0;
  }
  .toolbar-search :is(span, kbd) { display: none; }
}

@container toolbar (width < 56rem) {
  .toolbar-secondary { display: none; }
}

@container toolbar (width < 43rem) {
  .toolbar-compact { display: none; }
}

@media (pointer: coarse) {
  .toolbar-control { min-width: 44px; }
}

@media (width < 48rem) {
  .toolbar button.toolbar-control {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
    padding-inline: 0;
  }
  .toolbar button.toolbar-control.toolbar-upload {
    width: auto;
    padding-inline: 0.625rem;
  }
}

@media (width < 360px) {
  .toolbar, .toolbar-actions { column-gap: 0; }
  .toolbar { padding-inline: 4px; }
}
</style>
