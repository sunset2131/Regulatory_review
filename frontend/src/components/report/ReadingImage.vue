<template>
  <AppModal :model-value="true" :title="image.label" width="table" @update:model-value="emit('close')">
    <div class="flex justify-center gap-2 pb-3">
      <Button variant="outline" size="icon" aria-label="缩小" :disabled="zoom <= 0.5" @click="resize(zoom - 0.25)"><ZoomOut data-icon="inline-start" /></Button>
      <Button variant="secondary" class="min-w-24" @click="resize(1)"><RotateCcw data-icon="inline-start" />{{ Math.round(zoom * 100) }}% · 复位</Button>
      <Button variant="outline" size="icon" aria-label="放大" :disabled="zoom >= 5" @click="resize(zoom + 0.25)"><ZoomIn data-icon="inline-start" /></Button>
    </div>
    <div ref="canvas" tabindex="0" role="region" aria-label="图片查看区，使用加减键缩放，方向键滚动"
      class="min-h-48 flex-1 overflow-auto overscroll-contain rounded-xl bg-muted"
      :class="{ 'cursor-grab touch-none active:cursor-grabbing': zoom > 1 }"
      @keydown.+.prevent="resize(zoom + 0.25)" @keydown.-.prevent="resize(zoom - 0.25)"
      @pointerdown="start" @pointermove="move" @lostpointercapture="drag = null">
      <img draggable="false" :src="image.url" :alt="image.label"
        class="mx-auto max-w-none select-none object-contain"
        :style="{ width: zoom * 100 + '%', height: zoom * 100 + '%' }" />
    </div>
  </AppModal>
</template>

<script setup>
import { ref, nextTick } from 'vue'
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-vue-next'
import AppModal from '@/components/ui/AppModal.vue'
import { Button } from '@/components/ui/button'
defineProps({ image: Object })
const emit = defineEmits(['close'])
const zoom = ref(1)
const canvas = ref(null)
let drag
async function resize(value) {
  const el = canvas.value
  const x = (el.scrollLeft + el.clientWidth / 2) / zoom.value
  const y = (el.scrollTop + el.clientHeight / 2) / zoom.value
  zoom.value = Math.min(5, Math.max(0.5, value))
  await nextTick()
  el.scrollTo(x * zoom.value - el.clientWidth / 2, y * zoom.value - el.clientHeight / 2)
}
function start(e) {
  if (zoom.value <= 1 || e.button !== 0) return
  canvas.value.setPointerCapture(e.pointerId)
  drag = { x: canvas.value.scrollLeft + e.clientX, y: canvas.value.scrollTop + e.clientY }
}
function move(e) {
  if (drag && canvas.value.hasPointerCapture(e.pointerId)) canvas.value.scrollTo(drag.x - e.clientX, drag.y - e.clientY)
}
</script>
