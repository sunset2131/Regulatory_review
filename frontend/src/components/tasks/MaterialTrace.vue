<script setup>
import { defineAsyncComponent, ref } from 'vue'
import { Files } from 'lucide-vue-next'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const Detail = defineAsyncComponent(() => import('./MaterialTraceDetail.vue'))
defineProps({ summary: Object, taskId: Number, runId: [Number, String] })
defineEmits(['inspect'])
const open = ref(false)
const loaded = ref(false)
</script>

<template>
  <Alert v-if="summary" role="group" aria-label="材料解析情况" class="flex min-w-0 flex-wrap items-center gap-2 py-2">
    <AlertTitle class="flex flex-wrap items-center gap-2">
      <Files class="size-4 text-primary" aria-hidden="true" />
      材料解析情况
      <Badge variant="neutral">本次提交 {{ summary.total }} 份</Badge>
      <Badge v-if="!summary.complete" variant="warn">记录不完整</Badge>
      <Badge v-if="summary.counts.failed" variant="bad">解析失败 {{ summary.counts.failed }}</Badge>
      <Badge v-if="summary.counts.partial" variant="warn">部分解析 {{ summary.counts.partial }}</Badge>
    </AlertTitle>
    <span class="text-xs text-muted-foreground">跳过 {{ summary.counts.skipped }} 份 · 需核对 {{ summary.needs_review }} 项</span>
    <Button variant="outline" size="sm" class="ml-auto max-sm:min-h-11" aria-haspopup="dialog"
      @click="loaded = open = true">查看解析明细</Button>
    <Detail v-if="loaded" v-model="open" :summary="summary" :task-id="taskId" :run-id="runId"
      @inspect="(name, source) => $emit('inspect', name, source)" />
  </Alert>
</template>
