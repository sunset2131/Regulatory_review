<template>
  <section class="summary flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]" aria-label="AI 进度说明">
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <h5 class="flex flex-wrap items-center gap-2 font-semibold">
        <Sparkles class="size-4 text-[color:var(--color-violet)]" aria-hidden="true" />
        AI 进度说明
        <Badge v-if="event.summary_status && event.summary_status !== 'ready'" :variant="state.tone" role="status">
          {{ state.text }}
        </Badge>
      </h5>
      <Button
        v-if="event.summary_status === 'failed' && event.review_run_id" variant="outline" size="sm"
        :disabled="retrying" @click="$emit('retry', event)"
      >
        <RefreshCw data-icon="inline-start" aria-hidden="true" />
        {{ retrying ? '正在重试…' : '重试 AI 说明' }}
      </Button>
      <Button
        v-if="sections || longText" variant="ghost" size="sm"
        :aria-expanded="open" :aria-controls="bodyId" @click="selected = !open"
      >
        {{ open ? '收起说明' : '展开说明' }}
        <ChevronUp v-if="open" data-icon="inline-end" aria-hidden="true" />
        <ChevronDown v-else data-icon="inline-end" aria-hidden="true" />
      </Button>
    </div>
    <p v-if="event.summary_status === 'failed' && event.error?.message" class="text-destructive">{{ event.error.message }}</p>
    <p v-if="retryError" role="alert" class="text-destructive">{{ retryError }}</p>

    <template v-if="sections">
      <p class="whitespace-pre-line leading-6 text-secondary-foreground">{{ sections.material }}</p>
      <div :id="bodyId" :hidden="!open">
        <div v-if="open" class="flex flex-col items-start gap-2">
          <div class="findings grid w-full min-w-0 rounded-lg border border-border">
            <div v-for="block in findings" :key="block.title">
              <h6 class="flex items-center gap-1.5 font-semibold">
                <component :is="block.icon" class="size-4" :class="block.tone" aria-hidden="true" />
                {{ block.title }}
              </h6>
              <p v-for="(line, index) in block.lines" :key="index">
                <strong v-if="line.prefix" class="font-semibold">{{ line.prefix }}</strong>{{ line.body }}
              </p>
            </div>
          </div>
          <Button
            variant="ghost" size="sm" class="max-w-full whitespace-normal text-left"
            :aria-expanded="showPassed" :aria-controls="passedId" @click="showPassed = !showPassed"
          >
            <CircleCheck class="text-success" data-icon="inline-start" aria-hidden="true" />
            已通过项与预警说明
            <ChevronUp v-if="showPassed" data-icon="inline-end" aria-hidden="true" />
            <ChevronDown v-else data-icon="inline-end" aria-hidden="true" />
          </Button>
          <div :id="passedId" :hidden="!showPassed" class="w-full rounded-lg border border-border">
            <template v-if="showPassed">
              <p v-for="(line, index) in noteLines(sections.passed)" :key="index"
                class="border-b border-border px-3 py-2 leading-6 text-secondary-foreground last:border-0"
              ><strong v-if="line.prefix" class="font-semibold">{{ line.prefix }}</strong>{{ line.body }}</p>
            </template>
          </div>
        </div>
      </div>
    </template>
    <p v-else-if="text" :id="bodyId" class="whitespace-pre-line leading-6 text-secondary-foreground">
      {{ longText && !open ? preview : text }}
    </p>
    <p v-else-if="event.summary_status === 'ready'" class="muted">此轮暂无说明正文。</p>
  </section>
</template>

<script setup>
import { computed, ref, useId } from 'vue'
import { ChevronDown, ChevronUp, CircleCheck, CircleX, ClipboardList, ListChecks, RefreshCw, Sparkles } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { summaryMeta } from '../../lib/format'
import { summarySections } from './milestoneData'

const props = defineProps({
  event: { type: Object, required: true },
  current: Boolean,
  retrying: Boolean,
  retryError: String,
})
defineEmits(['retry'])

const bodyId = useId()
const passedId = useId()
const showPassed = ref(false)
const selected = ref(null)
const state = computed(() => summaryMeta(props.event.summary_status))
const text = computed(() => typeof props.event.summary_text === 'string' ? props.event.summary_text.trim() : '')
const sections = computed(() => summarySections(text.value))
// 当前轮次可能晚于事件列表刷新。用户主动选择后，不因后台轮询改变展开状态。
const open = computed(() => selected.value ?? (props.current && Boolean(sections.value)))
const longText = computed(() => !sections.value && (text.value.length > 120 || text.value.split('\n').length > 3))
const preview = computed(() => Array.from(text.value.split('\n')[0]).slice(0, 100).join('') + '…')

// 仅加重带序号的目录名，原文、编号和分行保持不变。
function noteLines(body) {
  return body.split('\n').map(line => {
    const prefix = line.match(/^\d{1,3}[.、．]\s*[^：]{1,40}：/)?.[0] || ''
    return { prefix, body: line.slice(prefix.length) }
  })
}

const findings = computed(() => {
  if (!sections.value) return []
  const failed = props.event.review_status === 'failed'
  return [
    { title: '未通过项', icon: failed ? CircleX : ClipboardList, tone: failed ? 'text-destructive' : 'text-muted-foreground', lines: noteLines(sections.value.failed) },
    { title: '整改要求', icon: ListChecks, tone: 'text-primary', lines: noteLines(sections.value.actions) },
  ]
})
</script>

<style scoped>
.summary { container-type: inline-size; }
.findings { grid-template-columns: minmax(0, 1fr); background: var(--color-canvas); }
.findings > div { padding: .875rem 1rem; }
.findings > div + div { border-top: 1px solid var(--color-hair); }
.findings p { margin-top: .375rem; line-height: 1.5rem; color: var(--color-ink-soft); }
@container (min-width: 44rem) {
  .findings { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .findings > div + div { border-top: 0; border-left: 1px solid var(--color-hair); }
}
</style>
