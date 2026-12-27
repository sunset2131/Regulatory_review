<template>
  <Tabs
    :model-value="view" activation-mode="manual" class="register-views min-w-0 flex-auto gap-4"
    @update:model-value="$emit('select', $event)"
  >
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="page-title">系统登记簿</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ view === 'systems' ? '按业务域、类型和审核结论查找系统。' : '按材料域对照最新结论，点击结论查看报告。' }}
        </p>
      </div>
      <TabsList aria-label="登记簿视图" class="register-switch">
        <TabsTrigger value="systems">
          <List aria-hidden="true" />系统列表
        </TabsTrigger>
        <TabsTrigger value="milestones">
          <Grid2X2 aria-hidden="true" />材料域审核
        </TabsTrigger>
      </TabsList>
    </header>
    <TabsContent v-for="key in ['systems', 'milestones']" :key="key" :value="key"
      data-register-panel class="min-w-0 flex-auto flex-col data-active:flex"
    >
      <slot :name="key" />
    </TabsContent>
  </Tabs>
</template>

<script setup>
import { Grid2X2, List } from 'lucide-vue-next'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

defineProps({ view: { type: String, required: true } })
defineEmits(['select'])
</script>

<style scoped>
.register-views { container-type: inline-size; }
.register-switch :deep([role="tab"]) { padding-inline: .875rem; }
@container (max-width: 40rem) {
  .register-switch { width: 100%; }
  header p { display: none; }
}
@container (max-width: 21rem) {
  .register-switch :deep([role="tab"]) { padding-inline: .25rem; }
}
@container (max-width: 16rem) {
  .register-switch :deep(svg) { display: none; }
}
</style>
