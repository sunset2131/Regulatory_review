<template>
  <Alert v-if="error" variant="destructive" class="flex flex-wrap items-center gap-3">
    <CircleAlert aria-hidden="true" />
    <div class="min-w-0 flex-1 basis-60">
      <AlertTitle>页面组件未能加载</AlertTitle>
      <AlertDescription>网络可能已断开，或页面版本已更新。请保存其他页面中的修改后再刷新。</AlertDescription>
    </div>
    <Button type="button" variant="outline" size="sm" @click="reload">
      <RefreshCw data-icon="inline-start" />重新加载页面
    </Button>
  </Alert>
  <div v-else role="status" class="space-y-3 p-3">
    <span class="text-sm text-muted-foreground">正在打开页面…</span>
    <Skeleton class="h-9 w-2/3" />
    <Skeleton class="h-24" />
  </div>
</template>

<script setup>
import { CircleAlert, RefreshCw } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

defineProps({ error: { type: Object, default: null } })

function reload() {
  window.location.reload()
}
</script>
