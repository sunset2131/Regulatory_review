<template>
  <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
    <div class="flex min-w-0 flex-col gap-1 text-sm">
      <span class="text-muted-foreground">仅用于查看源文件，审核和跨轮对比仍使用原有解析方式。</span>
      <div v-if="!viewer" role="status" class="flex flex-wrap items-center gap-2">
        <template v-if="result?.supported">
          <Badge variant="ok">阅读协议 {{ result.protocol }}</Badge>
          <span>{{ result.formats.join(' · ') }}</span>
          <span class="text-muted-foreground">图片格式 {{ result.images.join(' / ') }}</span>
          <span class="text-muted-foreground">服务上限为每表 {{ result.limits.reading_rows }} 行、{{ result.limits.reading_columns }} 列，每份 {{ result.limits.reading_image_count }} 张图</span>
        </template>
        <span v-else>{{ message }}</span>
      </div>
    </div>
    <Button v-if="!viewer" type="button" variant="outline" size="sm" :disabled="busy" @click="probe">
      <ScanLine data-icon="inline-start" />{{ busy ? '检测中…' : '检测阅读能力' }}
    </Button>
  </div>
</template>
<script setup>
import { ref } from 'vue'
import { ScanLine } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { probeReading } from '@/api/index.js'
defineProps({ viewer: Boolean })
const message = ref('检测使用已保存的服务地址和凭证。')
const busy = ref(false)
const result = ref(null)
async function probe() {
  busy.value = true
  result.value = null
  message.value = '正在读取服务支持的格式和限制…'
  try {
    result.value = await probeReading()
    if (!result.value.supported) message.value = '当前服务仅支持纯文字阅读。'
  } catch (error) {
    message.value = error.response?.data?.detail?.message || '检测失败，请检查服务配置后重试。'
  } finally {
    busy.value = false
  }
}
</script>
