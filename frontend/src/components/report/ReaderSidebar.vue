<template>
  <div v-if="mobileOpen" class="overlay-enter fixed inset-0 z-[80] bg-[color:var(--color-overlay)]" aria-hidden="true" @click="close" />
  <aside
    v-show="open"
    id="reader-materials"
    ref="panel"
    class="flex min-h-0 shrink-0 flex-col border-r border-[color:var(--color-hair)] bg-white pr-2"
    :class="mobileOpen ? 'overlay-enter fixed inset-y-0 left-0 z-[81]' : 'relative'"
    :style="{ width: width + 'px' }"
    :role="mobileOpen ? 'dialog' : 'complementary'"
    :aria-modal="mobileOpen || undefined"
    aria-label="材料列表"
    tabindex="-1"
  >
    <Tabs :model-value="mode" class="min-h-0 flex-1 gap-0" @update:model-value="emit('select', $event)">
      <div class="flex shrink-0 items-center justify-between gap-1 border-b border-border px-2 py-2">
        <TabsList aria-label="材料列表" class="min-w-0">
          <TabsTrigger
            v-for="tab in tabs" :id="'source-tab-' + tab.key" :key="tab.key"
            :value="tab.key"
            :data-initial-focus="tab.key === mode ? '' : undefined"
          >{{ tab.label }}</TabsTrigger>
        </TabsList>
        <Button type="button" variant="ghost" size="icon" aria-label="收起材料栏" title="收起材料栏" @click="close">
          <PanelLeftClose aria-hidden="true" />
        </Button>
      </div>
      <div ref="content" class="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-3" tabindex="0" aria-label="材料条目">
        <slot />
      </div>
    </Tabs>
    <div
      role="separator"
      aria-orientation="vertical"
      tabindex="0"
      aria-label="调整材料栏宽度"
      aria-controls="reader-materials"
      :aria-valuenow="width"
      :aria-valuemin="minimum"
      :aria-valuemax="maximum"
      title="拖动或按左右方向键调整材料栏宽度"
      class="reader-resize absolute inset-y-0 right-0 flex w-2.5 touch-none cursor-col-resize items-center justify-center text-[color:var(--color-muted)] hover:bg-[color:var(--color-primary-soft)]"
      @keydown="resizeKey"
      @pointerdown="beginDrag"
      @pointermove="drag"
      @lostpointercapture="start = null"
    >
      <GripVertical :size="16" class="shrink-0" aria-hidden="true" />
    </div>
  </aside>
</template>

<script setup>
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GripVertical, PanelLeftClose } from 'lucide-vue-next'
import { useModalFocus } from '../../composables/useModalFocus'

const props = defineProps({ open: Boolean, mode: String })
const emit = defineEmits(['close', 'select'])
const tabs = [{ key: 'evidence', label: '审核证据' }, { key: 'materials', label: '全部材料' }]
const panel = ref(null)
const content = ref(null)
const desktop = window.matchMedia('(min-width: 64rem)')
const narrow = ref(!desktop.matches)
const mobileOpen = computed(() => props.open && narrow.value)
const viewport = ref(window.innerWidth)
const minimum = computed(() => Math.min(320, Math.floor(viewport.value * 0.8)))
const maximum = computed(() => narrow.value ? Math.min(viewport.value, 520) : Math.min(640, Math.floor(viewport.value / 2)))
const preferred = ref({ desktop: 384, mobile: null })
const layout = computed(() => narrow.value ? 'mobile' : 'desktop')
const clamp = value => Math.max(minimum.value, Math.min(Math.round(value), maximum.value))
const width = computed(() => clamp(preferred.value[layout.value] ?? Math.min(384, viewport.value - 24)))
let start = null

function opener() {
  return document.querySelector('[aria-controls="reader-materials"][aria-expanded]')
}

function close() {
  emit('close')
  // v-show 隐藏时焦点可能还在父弹窗内部，显式回到材料按钮。
  nextTick(() => opener()?.focus({ preventScroll: true }))
}

function closeOnNarrow() {
  if (!mobileOpen.value) return false
  close()
  return true
}

function resize() {
  viewport.value = window.innerWidth
  narrow.value = !desktop.matches
}

function beginDrag(event) {
  if (event.button !== 0 || !event.isPrimary) return
  event.currentTarget.setPointerCapture(event.pointerId)
  start = { x: event.clientX, width: width.value }
}

function drag(event) {
  if (start && event.currentTarget.hasPointerCapture(event.pointerId)) {
    preferred.value[layout.value] = clamp(start.width + event.clientX - start.x)
  }
}

function resizeKey(event) {
  const target = { ArrowLeft: width.value - 24, ArrowRight: width.value + 24, Home: minimum.value, End: maximum.value }[event.key]
  if (target == null) return
  event.preventDefault()
  preferred.value[layout.value] = clamp(target)
}

watch(() => props.mode, () => { if (content.value) content.value.scrollTop = 0 })
useModalFocus(panel, () => mobileOpen.value, close, opener)
onMounted(() => window.addEventListener('resize', resize))
onBeforeUnmount(() => window.removeEventListener('resize', resize))
defineExpose({ closeOnNarrow })
</script>

<style scoped>
.reader-resize:focus-visible { outline-offset: -2px; }
@media (pointer: coarse) {
  .reader-resize { width: 1.25rem; }
}
</style>
