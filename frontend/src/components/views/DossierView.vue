<template>
  <section aria-label="交维档案" class="flex min-w-0 flex-col gap-4 text-sm [overflow-wrap:anywhere]">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h2 class="flex flex-wrap items-center gap-2 text-base font-semibold">
          交维档案
          <Badge variant="neutral">{{ aggregate ? '各域最新轮次' : '所选轮次' }} · 只读</Badge>
        </h2>
        <p class="mt-1 text-muted-foreground">内容来自审核报告、提取台账和源材料。文档记载不代表现场已验证。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <nav v-if="entries.length > 1" class="flex flex-wrap gap-2" aria-label="定位档案材料域">
          <Button v-for="entry in entries" :key="entry.domain" variant="secondary" size="sm" @click="locate(entry)">
            {{ reviewDomainLabel(entry.domain) }}
            <span v-if="entry.run" class="num">第 {{ entry.run.run_no }} 轮</span>
            <ArrowDown data-icon="inline-end" aria-hidden="true" />
          </Button>
        </nav>
        <Button v-if="entries.some(entry => entry.run)" variant="outline" size="sm" @click="$emit('open-extracted')">
          查看{{ aggregate ? '全部域' : '本轮' }}信息提取 <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
    </header>
    <EmptyState v-if="!entries.length" title="暂无审核历史" hint="完成审核后可在此查看交维档案。" />
    <article v-for="entry in entries" :id="'dossier-' + entry.domain" :key="[entry.systemId, entry.domain, entry.run?.id].join('-')"
      :aria-label="reviewDomainLabel(entry.domain) + '交维档案'" tabindex="-1" class="min-w-0 scroll-mt-3 rounded-xl">
      <DossierDomain v-if="entry.run" :entry="entry" :runs="runs" :system-name="system.system_name"
        @open-item="$emit('open-item', $event)" @open-extracted="$emit('open-extracted', $event)"
        @open-rectification="$emit('open-rectification', $event)" />
      <Alert v-else variant="warning" class="flex flex-wrap items-center justify-between gap-2">
        <AlertDescription class="text-inherit">{{ reviewDomainLabel(entry.domain) }} 的审核历史与所选轮次不匹配。</AlertDescription>
        <Button variant="outline" size="sm" @click="$emit('refresh')">重新加载系统</Button>
      </Alert>
    </article>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, ArrowDown } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import EmptyState from '../ui/EmptyState.vue'
import DossierDomain from './DossierDomain.vue'
import { fetchDossier, fetchDossierDocuments, fetchRectificationHistory } from '../../api'
import { dossierPart, dossierQueue, dossierSources } from '../../lib/dossier'
import { readError, reviewDomainLabel } from '../../lib/format'

const props = defineProps({
  system: { type: Object, required: true },
  runs: { type: Array, required: true },
  aggregate: Boolean,
  runId: { type: Number, default: null },
  scope: { type: String, required: true },
})
defineEmits(['open-item', 'open-extracted', 'open-rectification', 'refresh'])

function locate(entry) {
  const article = document.getElementById('dossier-' + entry.domain)
  article?.focus({ preventScroll: true })
  article?.scrollIntoView({ block: 'start' })
}

const requests = { summary: fetchDossier, history: fetchRectificationHistory, documents: fetchDossierDocuments }
const entries = ref([])
const sources = computed(() => dossierSources(props))
// 后台补齐报告字段可能替换同一轮的对象。只在实际来源变化时重读。
watch(() => JSON.stringify(sources.value.map(s => [s.systemId, s.domain, s.run?.id, s.run?.run_no])), (_, previous, onCleanup) => {
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  const enqueue = dossierQueue(signal)
  entries.value = sources.value.map(source => ({ ...source, summary: {}, documents: {}, history: {} }))
  // 先排各域概况，再排追踪和文件索引。一个分区失败不影响其余分区。
  for (const [kind, fetchPart] of Object.entries(requests)) {
    for (const entry of entries.value) {
      if (!entry.run) continue
      const state = entry[kind]
      state.load = () => {
        if (state.loading || signal.aborted) return
        state.loading = true
        state.error = ''
        enqueue(async () => {
          try {
            const result = await fetchPart(entry.run.id, signal)
            if (!signal.aborted) state.data = dossierPart(kind, result, entry)
          } catch (error) {
            if (!signal.aborted) {
              state.data = null
              state.error = readError(error, '读取档案失败，请重试。')
            }
          } finally {
            state.loading = false
          }
        })
      }
      state.load()
    }
  }
}, { immediate: true })
</script>
