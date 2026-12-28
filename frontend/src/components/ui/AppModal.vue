<template>
  <Dialog :open="modelValue" @update:open="$emit('update:modelValue', $event)">
    <DialogPortal force-mount>
      <div
        v-if="modelValue"
        class="overlay-enter fixed inset-0 flex items-center justify-center overflow-y-auto overscroll-contain bg-[color:var(--color-overlay)] p-3 sm:p-5"
        :class="layerClass"
        @pointerdown.capture="pressedOverlay = $event.target === $event.currentTarget"
        @click.self="pressedOverlay && close()"
      >
        <!-- 嵌套弹窗和原生 dialog 共用 useModalFocus，避免 DialogContent 再注册一套 Tab 和 Escape。 -->
        <section
          ref="panel"
          class="modal-card surface-popover flex max-h-[calc(100dvh-2.5rem)] w-full min-w-0 flex-col overflow-hidden rounded-xl"
          :class="widthClass"
          role="dialog"
          aria-modal="true"
          :data-close-on-back="closeOnBack ? '' : undefined"
          :aria-labelledby="titleId"
          :aria-describedby="subtitle ? descriptionId : undefined"
          tabindex="-1"
        >
          <DialogHeader class="shrink-0 flex-row items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
            <div class="min-w-0 self-center">
              <DialogTitle :id="titleId" class="text-base leading-6 font-semibold break-words">{{ title }}</DialogTitle>
              <DialogDescription v-if="subtitle" :id="descriptionId" class="mt-1 leading-5 break-words">{{ subtitle }}</DialogDescription>
            </div>
            <DialogClose as-child>
              <Button variant="ghost" size="icon" aria-label="关闭">
                <X aria-hidden="true" />
              </Button>
            </DialogClose>
          </DialogHeader>
          <div class="modal-body min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5"
            :class="{ 'flex flex-col': width === 'table' }">
            <slot />
          </div>
          <DialogFooter v-if="$slots.footer" class="modal-footer shrink-0 flex-row flex-wrap items-center justify-end border-t border-border px-4 py-3 sm:px-5">
            <slot name="footer" />
          </DialogFooter>
        </section>
      </div>
    </DialogPortal>
  </Dialog>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPortal, DialogTitle,
} from '@/components/ui/dialog'
import { computed, ref, useId } from 'vue'
import { X } from 'lucide-vue-next'
import { useModalFocus } from '../../composables/useModalFocus'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  closeOnBack: { type: Boolean, default: true },
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  width: { type: String, default: 'lg' },
  layerClass: { type: String, default: 'z-[80]' },
})

const emit = defineEmits(['update:modelValue'])
const panel = ref(null)
// 标签切换可能在按下时缩小弹窗，松开落到遮罩时不能误关。
const pressedOverlay = ref(false)
const titleId = useId()
const descriptionId = useId()
const widths = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl', table: 'h-full max-w-none' }
const widthClass = computed(() => widths[props.width] || widths.lg)

function close() {
  emit('update:modelValue', false)
}

useModalFocus(panel, () => props.modelValue, close)
</script>

<style scoped>
@media (max-height: 32rem) {
  .modal-card {
    display: block;
    overflow-y: auto;
  }

  .modal-body {
    overflow: visible;
  }
}

.modal-footer :deep([data-slot="button"]) {
  max-width: 100%;
  white-space: normal;
  height: auto;
  min-height: 2.25rem;
  padding-block: 0.5rem;
}

@media (pointer: coarse), (max-width: 40rem) {
  .modal-card :deep([data-slot="dialog-close"]) {
    min-width: 44px;
    min-height: 44px;
  }
  .modal-footer :deep([data-slot="button"]) {
    min-height: 44px;
  }
}
</style>
