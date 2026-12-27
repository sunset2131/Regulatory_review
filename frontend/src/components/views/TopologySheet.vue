<template>
  <div class="bg-muted/50 p-4">
    <Empty v-if="restricted || !entries.length" role="status">
      <EmptyTitle>{{ restricted ? '此版本的服务未开放拓扑原图。' : '该范围暂无可预览的系统拓扑图。' }}</EmptyTitle>
    </Empty>
    <div v-else class="flex flex-col gap-4">
      <Card v-for="entry in entries" :key="`${entry.source_run_id}:${entry.id}`" as="figure" class="min-w-0 gap-2 p-3">
        <figcaption v-if="entry.source_review_domain || entry.source_run_id" class="mb-2 text-xs text-slate-500">
          {{ [entry.source_review_domain && reviewDomainLabel(entry.source_review_domain), entry.source_run_id && sourceRound(entry.source_run_id)].filter(Boolean).join(' · ') }}
        </figcaption>
        <Button
          v-if="entry.url"
          variant="ghost"
          type="button"
          class="h-auto w-full min-w-0 cursor-zoom-in p-0"
          aria-label="放大系统拓扑图"
          @click="openImage(entry)"
        >
          <img :src="entry.url" alt="系统拓扑图" class="max-h-[440px] max-w-full object-contain" />
        </Button>
        <Alert v-else-if="entry.error" variant="destructive">
          <AlertDescription>{{ entry.error }}</AlertDescription>
        </Alert>
        <div v-else role="status">
          <span class="sr-only">正在读取拓扑图…</span>
          <Skeleton class="h-40 w-full" />
        </div>
      </Card>
    </div>
    <dialog
      ref="dialog"
      aria-label="系统拓扑图放大预览"
      class="overlay-enter m-auto max-h-[94dvh] max-w-[96vw] overflow-y-auto rounded-xl border border-border bg-card p-0 shadow-xl backdrop:bg-slate-950/60"
      @click.self="closeImage"
      @close="selected = null"
    >
      <Card v-if="selected" class="gap-0 border-0 py-0">
        <CardHeader class="flex flex-row items-center justify-between gap-6 border-b border-border px-4 py-2">
          <CardTitle>系统拓扑图</CardTitle>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭拓扑图" @click="closeImage">
            <X data-icon="inline-start" />
          </Button>
        </CardHeader>
        <CardContent class="max-h-[82vh] max-w-[94vw] overflow-auto p-3">
          <img :src="selected.url" alt="系统拓扑图放大预览" class="max-w-none object-contain" />
        </CardContent>
      </Card>
    </dialog>
  </div>
</template>

<script setup>
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { fetchTopologyImage } from '../../api'
import { readBlobError, reviewDomainLabel } from '../../lib/format'

const props = defineProps({
  systemId: { type: [Number, String], default: null },
  images: { type: Array, required: true },
  restricted: { type: Boolean, default: false },
  sourceRound: { type: Function, required: true },
})

const entries = ref([])
const dialog = ref(null)
const selected = ref(null)

function openImage(entry) {
  selected.value = entry
  dialog.value?.showModal()
}

function closeImage() {
  dialog.value?.close()
  selected.value = null
}

watch(() => [props.systemId, props.images, props.restricted], async ([systemId, images, restricted], _, onCleanup) => {
  closeImage()
  entries.value = restricted || !systemId ? [] : images.map(image => ({ ...image, url: '', error: '' }))
  const controller = new AbortController()
  const urls = []
  onCleanup(() => {
    controller.abort()
    urls.forEach(url => URL.revokeObjectURL(url))
  })
  for (const entry of entries.value) {
    try {
      const blob = await fetchTopologyImage(systemId, entry.source_run_id, entry.id, controller.signal)
      if (controller.signal.aborted) return
      entry.url = URL.createObjectURL(blob)
      urls.push(entry.url)
    } catch (error) {
      if (controller.signal.aborted) return
      entry.error = await readBlobError(error, '无法读取拓扑图。')
    }
  }
}, { immediate: true })
</script>
