<template>
  <aside
    v-show="isDesktop || open"
    id="workspace-navigation"
    ref="panel"
    :role="mobileOpen ? 'dialog' : 'navigation'"
    :aria-modal="mobileOpen || undefined"
    aria-label="主导航"
    class="side-nav fixed inset-y-0 left-0 z-50 flex h-dvh shrink-0 flex-col border-r border-border bg-card lg:static lg:z-auto"
    :class="{ 'side-nav--collapsed': effectiveCollapsed, 'overlay-enter': mobileOpen }"
  >
    <div
      class="box-content flex min-h-15 shrink-0 items-center gap-1 border-b border-border"
      :class="effectiveCollapsed ? 'justify-center px-2' : 'justify-between pl-4 pr-2'"
    >
      <Button variant="ghost"
        type="button"
        class="min-h-11 min-w-0 shrink gap-2.5 whitespace-normal border-0 px-0 text-left text-foreground enabled:hover:bg-transparent enabled:hover:text-primary"
        aria-label="纳管材料预审平台，返回审核工作台"
        title="返回审核工作台"
        @click="$emit('go-home')"
      >
        <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
          <ShieldCheck class="size-5" aria-hidden="true" />
        </span>
        <span v-if="!effectiveCollapsed" class="text-sm leading-snug font-semibold lg:text-[0.9375rem]">纳管材料预审平台</span>
      </Button>
      <Button
        v-if="mobileOpen"
        variant="ghost"
        size="icon"
        aria-label="关闭导航"
        data-initial-focus
        @click="$emit('close')"
      >
        <X aria-hidden="true" />
      </Button>
      <Button
        v-else-if="!effectiveCollapsed"
        ref="collapseButton"
        variant="ghost"
        size="icon-sm"
        class="hidden lg:inline-flex"
        aria-label="收起侧边栏"
        title="收起侧边栏"
        @click="toggleCollapse"
      >
        <PanelLeftClose aria-hidden="true" />
      </Button>
    </div>

    <div
      class="side-nav-body flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
      :class="effectiveCollapsed ? 'gap-3 px-2' : 'gap-6'"
    >
      <div v-for="(group, index) in groups" :key="group.label" role="group" :aria-label="group.label">
        <div v-if="!effectiveCollapsed" class="nav-group-title mb-2 flex items-center gap-3 font-medium" aria-hidden="true">
          <span class="shrink-0">{{ group.label }}</span>
          <Separator class="flex-1" />
        </div>
        <Separator v-else-if="index" class="mb-3" />
        <div class="flex flex-col gap-1">
          <Button
            v-for="item in group.items"
            :key="item.key"
            variant="ghost"
            :data-active="active === item.key"
            :aria-current="active === item.key ? 'page' : undefined"
            class="nav-item relative min-h-10"
            :class="effectiveCollapsed ? 'justify-center px-0' : 'justify-start gap-3'"
            :disabled="item.disabled"
            :title="effectiveCollapsed ? item.label : undefined"
            :aria-label="effectiveCollapsed ? item.label + (item.count ? ' (' + item.count + ')' : '') : undefined"
            @click="$emit('select', item.key)"
          >
            <component :is="item.icon" :data-icon="effectiveCollapsed ? undefined : 'inline-start'" aria-hidden="true" />
            <span v-if="!effectiveCollapsed" class="min-w-0 flex-1 text-left">{{ item.label }}</span>
            <Badge
              v-if="!effectiveCollapsed && item.count"
              :variant="item.key === 'tasks' ? 'default' : 'secondary'"
              class="nav-count num"
            >{{ item.count }}</Badge>
            <span
              v-else-if="effectiveCollapsed && item.count > 0 && item.key === 'tasks'"
              class="absolute top-1.5 right-2 size-2 rounded-full bg-primary ring-2 ring-card"
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>
    </div>

    <div class="shrink-0 border-t border-border" :class="effectiveCollapsed ? 'p-2' : 'p-3'">
      <slot name="footer" :collapsed="effectiveCollapsed" />
      <Button
        v-if="effectiveCollapsed"
        ref="expandButton"
        variant="ghost"
        class="mt-1 w-full"
        aria-label="展开侧边栏"
        title="展开侧边栏"
        @click="toggleCollapse"
      >
        <PanelLeftOpen aria-hidden="true" />
      </Button>
    </div>
  </aside>

  <div v-if="mobileOpen" class="overlay-enter fixed inset-0 z-[45] bg-[color:var(--color-overlay)]" aria-hidden="true" @click="$emit('close')" />
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PanelLeftClose, PanelLeftOpen, ShieldCheck, X } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useModalFocus } from '../../composables/useModalFocus'

const props = defineProps({
  groups: { type: Array, default: () => [] },
  active: { type: String, default: '' },
  open: { type: Boolean, default: false },
  collapsed: { type: Boolean, default: false },
})
const emit = defineEmits(['select', 'close', 'go-home', 'toggle-collapse'])
const panel = ref(null)
const collapseButton = ref(null)
const expandButton = ref(null)
const desktop = window.matchMedia('(min-width: 64rem)')
const isDesktop = ref(desktop.matches)
const effectiveCollapsed = computed(() => props.collapsed && isDesktop.value)
const mobileOpen = computed(() => props.open && !isDesktop.value)
let previousNav = ''

function onDesktopChange(event) {
  isDesktop.value = event.matches
  if (props.open) emit('close')
}

async function toggleCollapse() {
  emit('toggle-collapse')
  await nextTick()
  const target = effectiveCollapsed.value ? expandButton : collapseButton
  target.value?.focus({ preventScroll: true })
}

watch(mobileOpen, open => {
  if (open) previousNav = props.active
})
useModalFocus(panel, () => mobileOpen.value, () => emit('close'), () => {
  if (isDesktop.value) return panel.value?.querySelector('[aria-current="page"]')
  if (props.active !== previousNav) return document.getElementById('workspace')
  return document.querySelector('[aria-controls="workspace-navigation"]')
})

onMounted(() => desktop.addEventListener('change', onDesktopChange))
onBeforeUnmount(() => desktop.removeEventListener('change', onDesktopChange))
</script>

<style scoped>
.side-nav :deep(.nav-item) {
  position: relative;
  white-space: normal;
}
.side-nav :deep(.nav-item[data-active="true"]),
.side-nav :deep(.nav-item[data-active="true"]:hover) {
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-weight: 600;
}
.side-nav :deep(.nav-item[data-active="true"]::before) {
  content: '';
  position: absolute;
  left: 0;
  height: 1.125rem;
  border-left: 3px solid currentColor;
  border-radius: 2px;
}
</style>
