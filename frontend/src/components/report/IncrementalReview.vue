<script setup>
import { computed, ref } from 'vue'
import { ListChecks } from 'lucide-vue-next'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import AppModal from '../ui/AppModal.vue'

const props = defineProps({ review: { type: Object, required: true } })
const open = ref(false)
const fileGroups = computed(() => {
  const { changes } = props.review
  if (!changes) return []
  return [['added', '新增'], ['modified', '修改'], ['removed', '删除']].map(([key, label]) => ({
    label, count: changes[key + '_count'], paths: changes[key],
  }))
})
const stats = computed(() => `重审 ${props.review.reviewed_count} 项 · 复用 ${props.review.reused_count} 项`)
const fileStats = computed(() => fileGroups.value.map(group => group.label + ' ' + group.count).join(' · '))
</script>

<template>
  <Alert role="group" aria-label="智能增量复审" class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-2">
    <AlertTitle class="flex items-center gap-2">
      <ListChecks aria-hidden="true" class="size-4 text-primary" />智能增量复审
    </AlertTitle>
    <span class="tabular-nums">{{ stats }}</span>
    <span v-if="review.changes" class="text-muted-foreground tabular-nums">文件{{ fileStats }}</span>
    <Button variant="outline" size="sm" class="ml-auto max-sm:min-h-11" aria-haspopup="dialog" @click="open = true">
      查看增量详情
    </Button>
  </Alert>
  <AppModal v-model="open" title="智能增量复审详情" :subtitle="'基准为第 ' + review.base_run_no + ' 轮 · ' + stats">
    <Tabs default-value="items" class="gap-3">
      <TabsList aria-label="增量详情" class="max-sm:min-h-12">
        <TabsTrigger value="items">检查项</TabsTrigger>
        <TabsTrigger value="files">文件变化</TabsTrigger>
      </TabsList>
      <TabsContent value="items">
        <ul v-if="review.items.length" class="divide-y divide-border rounded-xl border border-border">
          <li v-for="(item, index) in review.items" :key="index" class="flex flex-col gap-1 p-3 [overflow-wrap:anywhere]">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold">{{ item.item_name }}</span>
              <Badge :variant="item.reused ? 'info' : 'secondary'">
                {{ item.reused ? '复用' : '重审' }}<template v-if="item.reused && item.source_run_no">第 {{ item.source_run_no }} 轮</template>
              </Badge>
            </div>
            <p class="leading-6 text-muted-foreground">{{ item.reason }}</p>
          </li>
        </ul>
        <p v-else class="text-muted-foreground">本轮没有检查项记录。</p>
      </TabsContent>
      <TabsContent value="files" class="flex flex-col gap-3">
        <p v-if="!review.changes" class="text-muted-foreground">缺少可比对的文件记录，无法确定文件变化。</p>
        <p v-else-if="fileGroups.every(group => !group.count)" class="text-muted-foreground">与基准轮次相比，文件没有变化。</p>
        <template v-for="group in fileGroups" :key="group.label">
          <section v-if="group.count">
            <h3 class="mb-2 flex flex-wrap items-baseline gap-x-2 font-semibold">
              {{ group.label }} {{ group.count }} 个文件
              <span v-if="group.paths.length < group.count" class="text-xs font-normal text-muted-foreground">仅显示前 {{ group.paths.length }} 个</span>
            </h3>
            <ul v-if="group.paths.length" class="divide-y divide-border rounded-xl border border-border">
              <li v-for="path in group.paths" :key="path" class="px-3 py-2 font-mono text-xs leading-5 break-all">{{ path }}</li>
            </ul>
          </section>
        </template>
      </TabsContent>
    </Tabs>
  </AppModal>
</template>
