<template>
  <div v-if="state.loading && !state.data" role="status" :aria-label="'正在读取' + label" class="flex flex-col gap-3 p-4">
    <Skeleton class="h-4 w-40 max-w-full" />
    <Skeleton class="h-12" />
  </div>
  <Alert v-if="state.error || state.data?.partial" :variant="state.error ? 'destructive' : 'warning'"
    class="flex flex-wrap items-center justify-between gap-2">
    <AlertDescription class="min-w-0 text-inherit">
      {{ state.error ? label + '读取失败。' + state.error : '部分资料可能未列出。文件缺失、重名、访问受限或读取异常时，请核对原审核材料。' }}
    </AlertDescription>
    <Button variant="outline" size="sm" :disabled="state.loading" @click="state.load">
      {{ state.loading ? '重新读取中…' : '重试' + label }}
    </Button>
  </Alert>
  <slot v-if="state.data" :data="state.data" />
</template>

<script setup>
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

defineProps({
  label: { type: String, required: true },
  state: { type: Object, required: true },
})
</script>
