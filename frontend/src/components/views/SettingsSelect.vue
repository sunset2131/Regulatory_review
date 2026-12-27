<template>
  <div ref="rootEl" class="settings-dropdown" :class="size === 'sm' ? 'is-sm' : 'is-md'">
    <Button
      variant="outline"
      :size="size === 'sm' ? 'sm' : 'default'"
      :id="id || undefined"
      ref="triggerEl"
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listboxId : undefined"
      :aria-activedescendant="open && activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined"
      :aria-label="ariaLabel || undefined"
      :aria-describedby="ariaDescribedby || undefined"
      :aria-invalid="ariaInvalid || undefined"
      :disabled="disabled"
      class="settings-dropdown__trigger w-full justify-between font-normal"
      :class="[
        size === 'sm' && 'min-w-32',
        open && 'is-open',
        dirty && !error && 'is-dirty',
        error && 'is-error',
        numeric && 'num',
      ]"
      @click="toggle"
      @keydown="onTriggerKeydown"
    >
      <span class="min-w-0 flex-1 truncate text-left">{{ selectedLabel }}</span>
      <ChevronDown
        :size="size === 'sm' ? 13 : 14"
        class="settings-dropdown__chevron"
        :class="open && 'is-rotated'"
      />
    </Button>

    <div
      v-if="open"
      :id="listboxId"
      role="listbox"
      :aria-label="ariaLabel || selectedLabel"
      class="settings-dropdown__menu"
      :class="openUpward ? 'is-upward' : 'is-downward'"
    >
      <Button
        v-for="(opt, idx) in options"
        :key="`opt-${opt.value}`"
        :id="`${listboxId}-${idx}`"
        type="button"
        role="option"
        tabindex="-1"
        variant="ghost"
        size="sm"
        :aria-selected="String(opt.value) === String(modelValue)"
        :disabled="Boolean(opt.disabled)"
        class="settings-dropdown__option w-full justify-between font-normal"
        :class="[
          String(opt.value) === String(modelValue) && 'is-selected',
          idx === activeIndex && 'is-highlighted',
          numeric && 'num',
        ]"
        @pointermove="!opt.disabled && (activeIndex = idx)"
        @click="selectOption(opt)"
      >
        <span class="min-w-0 flex-1 truncate text-left">{{ opt.label }}</span>
        <Check
          v-if="String(opt.value) === String(modelValue)"
          :size="14"
          class="shrink-0 text-[color:var(--color-primary)]"
        />
      </Button>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'

const props = defineProps({
  id: { type: String, default: '' },
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  size: { type: String, default: 'md' },
  dirty: { type: Boolean, default: false },
  error: { type: Boolean, default: false },
  numeric: { type: Boolean, default: false },
  ariaLabel: { type: String, default: '' },
  ariaDescribedby: { type: String, default: '' },
  ariaInvalid: { type: Boolean, default: false },
  placeholder: { type: String, default: '请选择' },
})

const emit = defineEmits(['update:modelValue', 'change'])

const listboxId = `settings-listbox-${useId()}`
const rootEl = ref(null)
const triggerEl = ref(null)
const open = ref(false)
const openUpward = ref(false)
const activeIndex = ref(-1)

const selectedLabel = computed(() => {
  const target = String(props.modelValue ?? '')
  const matched = props.options.find((opt) => String(opt.value) === target)
  return matched ? matched.label : (target || props.placeholder)
})

watch(() => props.disabled, (isDisabled) => {
  if (isDisabled) open.value = false
})

function findSelectedIndex() {
  const target = String(props.modelValue ?? '')
  const idx = props.options.findIndex((opt) => String(opt.value) === target && !opt.disabled)
  if (idx >= 0) return idx
  return props.options.findIndex((opt) => !opt.disabled)
}

function updatePlacement() {
  const rect = triggerEl.value?.getBoundingClientRect()
  if (!rect) return
  const estimatedHeight = Math.min(props.options.length * 34 + 12, 248)
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top
  openUpward.value = spaceBelow < estimatedHeight + 12 && spaceAbove > spaceBelow
}

function openMenu() {
  if (props.disabled) return
  updatePlacement()
  activeIndex.value = findSelectedIndex()
  open.value = true
  revealHighlight()
}

function revealHighlight() {
  nextTick(() => {
    if (open.value) document.getElementById(`${listboxId}-${activeIndex.value}`)?.scrollIntoView({ block: 'nearest' })
  })
}

function closeMenu(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) triggerEl.value?.focus()
}

function toggle() {
  if (open.value) closeMenu()
  else openMenu()
}

function selectOption(opt) {
  if (opt.disabled) return
  const value = String(opt.value)
  open.value = false
  if (value !== String(props.modelValue ?? '')) {
    emit('update:modelValue', value)
    emit('change', value)
  }
  triggerEl.value?.focus()
}

function moveHighlight(step) {
  const len = props.options.length
  if (!len) return
  let next = activeIndex.value
  for (let i = 0; i < len; i += 1) {
    next = (next + step + len) % len
    if (!props.options[next]?.disabled) {
      activeIndex.value = next
      revealHighlight()
      return
    }
  }
}

function onTriggerKeydown(event) {
  if (props.disabled || event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open.value) openMenu()
    else moveHighlight(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) openMenu()
    else moveHighlight(-1)
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (!open.value) openMenu()
    else if (activeIndex.value >= 0 && props.options[activeIndex.value]) {
      selectOption(props.options[activeIndex.value])
    }
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closeMenu(true)
  } else if (event.key === 'Tab' && open.value) {
    closeMenu(false)
  }
}

function onDocumentPointerDown(event) {
  if (!open.value) return
  if (rootEl.value && !rootEl.value.contains(event.target)) {
    open.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
})
</script>

<style scoped>
.settings-dropdown {
  position: relative;
  display: inline-block;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}

.settings-dropdown.is-sm {
  width: auto;
}

.settings-dropdown__trigger {
  border-color: var(--field-border);
}

.settings-dropdown__trigger.is-dirty {
  border-color: var(--color-primary-border);
}

.settings-dropdown__trigger.is-open {
  border-color: var(--color-primary);
}

.settings-dropdown__trigger.is-error {
  border-color: var(--color-bad-border);
  background: var(--color-bad-soft);
}

.settings-dropdown__chevron {
  color: var(--color-faint);
}

.settings-dropdown__chevron.is-rotated {
  transform: rotate(180deg);
  color: var(--color-primary);
}

.settings-dropdown__menu {
  position: absolute;
  left: 0;
  min-width: 100%;
  max-height: min(15rem, 50dvh);
  overflow-y: auto;
  z-index: 60;
  padding: 4px;
  border-radius: var(--radius-card);
  border: 1px solid var(--color-hair);
  background: var(--color-card);
  box-shadow: var(--shadow-pop);
}

.settings-dropdown__menu.is-downward {
  top: calc(100% + 5px);
}

.settings-dropdown__menu.is-upward {
  bottom: calc(100% + 5px);
}

.settings-dropdown__option.is-highlighted:not(:disabled) {
  background: var(--color-hover);
}

.settings-dropdown__option.is-selected {
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-weight: 600;
}

.settings-dropdown__option.is-highlighted {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}
</style>
