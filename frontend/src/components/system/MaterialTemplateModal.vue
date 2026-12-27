<template>
  <AppModal
    :model-value="modelValue"
    width="md"
    layer-class="z-[92]"
    title="下载纳管材料模板"
    :subtitle="domain ? `仅显示适用于${domainCategoryLabel(domain)}的材料模板。` : '模板由服务器实际文件提供，按审核类别选择对应模板。'"
    @update:model-value="close"
  >
    <div v-if="loading" role="status" class="space-y-3">
      <p class="text-sm text-muted-foreground">正在加载模板…</p>
      <Skeleton v-for="i in 3" :key="i" class="h-14" />
    </div>
    <Alert v-else-if="error" variant="destructive" class="flex flex-wrap items-center justify-between gap-3">
      <span class="min-w-0 break-words">{{ error }}</span>
      <Button type="button" variant="outline" size="sm" @click="load({ force: true })">重试</Button>
    </Alert>
    <ul v-else-if="templates.length" class="space-y-2">
      <Item v-for="template in templates" :key="template.id" as="li" variant="outline" class="p-0">
        <Button
          type="button"
          variant="ghost"
          class="w-full gap-3 p-3 text-left whitespace-normal"
          :aria-busy="downloadingId === template.id"
          :aria-disabled="Boolean(downloadingId)"
          @click="!downloadingId && downloadTemplate(template)"
        >
          <FileArchive class="size-5 text-primary" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block font-semibold [overflow-wrap:anywhere]">{{ template.name }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ template.filename }}</span>
          </span>
          <span v-if="downloadingId === template.id" role="status">下载中…</span>
          <Download v-else class="text-muted-foreground" aria-hidden="true" />
        </Button>
      </Item>
    </ul>
    <EmptyState v-else title="暂无可下载模板。" :icon="FileArchive" />

    <template #footer>
      <Button type="button" variant="outline" @click="close">关闭</Button>
    </template>
  </AppModal>
</template>

<script setup>
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Item } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import { computed, watch } from 'vue'
import { domainCategoryLabel } from '../../lib/format'
import { Download, FileArchive } from 'lucide-vue-next'
import AppModal from '../ui/AppModal.vue'
import EmptyState from '../ui/EmptyState.vue'
import { useMaterialTemplates } from '../../composables/useMaterialTemplates'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  domain: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'notify'])

const { templates: available, loading, error, downloadingId, load, download } = useMaterialTemplates()
const templates = computed(() => props.domain
  ? available.value.filter(item => item.review_domains?.includes(props.domain))
  : available.value)

// 每次打开都拉一次，避免服务端调整模板文件后弹窗还停在旧列表上。
watch(() => props.modelValue, (open) => {
  if (open) load({ force: true })
})

async function downloadTemplate(template) {
  const result = await download(template)
  if (result.ok) {
    emit('notify', { title: '模板已开始下载', message: result.filename, tone: 'ok' })
    return
  }
  if (result.message) {
    emit('notify', { title: '模板下载失败', message: result.message, tone: 'bad' })
  }
}

function close() {
  emit('update:modelValue', false)
}
</script>
