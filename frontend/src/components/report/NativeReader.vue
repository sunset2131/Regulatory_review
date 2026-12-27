<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="flex max-h-[32dvh] shrink-0 flex-wrap items-center gap-1 overflow-y-auto border-b border-[color:var(--color-hair)] px-3 py-2 sm:gap-2 sm:px-5">
      <div v-if="matches.length" class="flex items-center gap-1 sm:gap-1.5">
        <template v-if="location.match >= 0 && matches.length > 1">
          <Button type="button" variant="outline" size="icon" aria-label="上一处证据" :disabled="!location.match" @click="goMatch(location.match - 1)">
            <ChevronLeft data-icon="inline-start" aria-hidden="true" />
          </Button>
          <span class="num text-sm" aria-live="polite"><span class="max-sm:sr-only">第 {{ location.page }} 页 · </span>{{ location.match + 1 }}/{{ matches.length }}</span>
          <Button type="button" variant="outline" size="icon" aria-label="下一处证据" :disabled="location.match === matches.length - 1" @click="goMatch(location.match + 1)">
            <ChevronRight data-icon="inline-start" aria-hidden="true" />
          </Button>
        </template>
        <Button v-else type="button" variant="secondary" @click="goMatch(0)">
          <LocateFixed data-icon="inline-start" aria-hidden="true" />定位证据
        </Button>
      </div>
      <form class="flex items-center gap-1" @submit.prevent="goPage">
        <Input
          v-model="pageInput"
          class="num w-12 px-1 text-center sm:w-16"
          aria-label="原文件页码"
          inputmode="numeric"
          pattern="[1-9][0-9]*"
          maxlength="8"
          title="输入正整数页码"
          required
          @focus="$event.target.select()"
        />
        <Button type="submit" variant="outline" aria-label="跳转到指定页">跳转</Button>
      </form>
      <NativeSelect v-model="location.zoom" aria-label="原文件缩放" class="shrink-0" @change="refreshFrame">
        <NativeSelectOption value="fit">适宽</NativeSelectOption>
        <NativeSelectOption v-for="percent in [75, 100, 125, 150, 200]" :key="percent" :value="String(percent)">{{ percent }}%</NativeSelectOption>
      </NativeSelect>
      <Button
        type="button" variant="ghost" size="icon" aria-label="原文件定位说明" title="原文件定位说明"
        :aria-expanded="showHelp" aria-controls="reader-location-help" @click="showHelp = !showHelp"
      >
        <Info data-icon="inline-start" aria-hidden="true" />
      </Button>
    </div>
    <div class="max-h-[24dvh] shrink-0 overflow-auto">
      <p v-if="showHelp" id="reader-location-help" class="border-b border-[color:var(--color-hair)] bg-[color:var(--color-canvas)] px-4 py-2 text-sm text-[color:var(--color-muted)]">
        本次登录期间仅记住上方选择的页码、证据位置和缩放。浏览器 PDF 阅读器内的手动滚动、翻页和缩放无法同步。实际页数与定位效果以浏览器显示为准。
      </p>
      <p v-if="note" class="bg-[color:var(--color-warn-soft)] px-4 py-2 text-sm text-[color:var(--color-warn)]" role="status">{{ note }}</p>
    </div>
    <iframe :key="revision" class="min-h-0 w-full flex-1 bg-white" :src="url + nativeFragment(location, matches) + '&navpanes=0'" title="带证据高亮的源文件预览" />
  </div>
</template>

<script setup>
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { onBeforeUnmount, ref } from 'vue'
import { ChevronLeft, ChevronRight, Info, LocateFixed } from 'lucide-vue-next'
import { nativeFragment, nativePosition } from '../../lib/readerPositions'

const props = defineProps({
  url: { type: String, required: true },
  matches: { type: Array, required: true },
  position: { type: Object, required: true },
  note: { type: String, default: '' },
})

const location = ref(nativePosition(props.matches, props.position))
// 窄屏优先展示命中页全宽。只在用户明确操作后记住缩放与定位。
let chosen = props.position.page != null
if (!chosen && window.matchMedia('(width < 48rem)').matches) location.value.zoom = 'fit'
const pageInput = ref(String(location.value.page))
const showHelp = ref(false)
const revision = ref(0)

// 复用同一 Blob，重新定位不会再次请求，也不会向工作区历史追加 iframe 片段。
function refreshFrame() {
  chosen = true
  revision.value += 1
  pageInput.value = String(location.value.page)
}

function goMatch(index) {
  const hit = props.matches[index]
  if (!hit) return
  location.value.match = index
  location.value.page = hit.page
  if (location.value.zoom === 'fit') location.value.zoom = '125'
  refreshFrame()
}

function goPage() {
  const page = Number(pageInput.value)
  if (!Number.isSafeInteger(page) || page < 1) return
  location.value.match = -1
  location.value.page = page
  refreshFrame()
}

onBeforeUnmount(() => {
  if (!chosen) return
  const { match, page, zoom } = location.value
  const hit = props.matches[match]
  Object.assign(props.position, { page, zoom, x: hit?.x, y: hit?.y })
})
</script>
