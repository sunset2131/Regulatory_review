<template>
  <ButtonGroup aria-label="保存阅读副本">
    <Button type="button" variant="outline" class="min-w-11" aria-label="下载 Markdown" title="下载 Markdown 正文" @click="emit('text')">
      <Download data-icon="inline-start" /><span class="hidden lg:inline">下载 Markdown</span>
    </Button>
    <Button v-if="archive" type="button" variant="outline" class="min-w-11" :aria-label="label" :title="label + '（ZIP，含正文和可用图片）'" @click="download">
      <FileArchive data-icon="inline-start" /><span class="hidden lg:inline">{{ label }}</span>
    </Button>
  </ButtonGroup>
</template>
<script setup>
import { computed } from 'vue'
import { Download, FileArchive } from 'lucide-vue-next'
import { ButtonGroup } from '@/components/ui/button-group'
import { Button } from '@/components/ui/button'
import { saveBlob } from '@/lib/format'
const props = defineProps({ archive: Blob, filename: String, partial: Boolean, windowed: Boolean })
const emit = defineEmits(['text'])
const label = computed(() => props.windowed ? '下载当前范围' : props.partial ? '下载图文包（部分）' : '下载图文包')
function download() {
  if (props.archive) saveBlob(props.archive, props.filename.slice(0, -3) + '-' + label.value.slice(2) + '.zip')
}
</script>
