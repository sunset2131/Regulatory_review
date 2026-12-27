<template>
  <DropdownMenu :open="open" :modal="false" @update:open="setOpen">
    <DropdownMenuTrigger ref="trigger" as-child :disabled="disabled" @keydown="triggerKey">
      <slot name="trigger" />
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="end"
      loop
      :aria-label="label"
      :class="contentClass"
      :collision-padding="8"
      @open-auto-focus.prevent="initialFocus"
      @close-auto-focus.prevent
      @escape-key-down.prevent="close"
      @keydown="menuKey"
    >
      <slot />
    </DropdownMenuContent>
  </DropdownMenu>
</template>

<script setup>
import { ref, watch } from 'vue'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const props = defineProps({
  label: { type: String, required: true },
  contentClass: { type: String, default: 'w-48' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['open'])
const open = ref(false)
const trigger = ref(null)
let content = null
let fromEnd = false

function setOpen(value, last = false) {
  if (value === open.value || (value && props.disabled)) return
  open.value = value
  fromEnd = last
  if (value) emit('open')
  else content = null
}

// 异步加载模板时，先让菜单本身接收 Escape。选项到达后再移入可用项。
function focusItem(index = fromEnd ? -1 : 0) {
  if (!open.value || !content?.isConnected) return
  const items = [...content.querySelectorAll('[role="menuitem"]:not([data-disabled])')]
  const target = items.at(index) ?? items[0] ?? content
  target.focus({ preventScroll: true })
  if (target !== content) target.scrollIntoView({ block: 'nearest' })
}

function initialFocus(event) {
  content = event.target
  focusItem()
}

function close() {
  if (!open.value) return
  setOpen(false)
  // 触发操作可能在同一帧打开新弹层。关闭时同步归焦，避免卸载时抢走新弹层焦点。
  trigger.value?.$el?.focus({ preventScroll: true })
}

function triggerKey(event) {
  if (event.isComposing || !['Home', 'End', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  setOpen(true, event.key !== 'Home')
}

function menuKey(event) {
  if (event.isComposing) return
  if (event.key === 'Tab' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) close()
}

watch(() => props.disabled, disabled => { if (disabled) setOpen(false) })
defineExpose({ close, focusItem })
</script>
