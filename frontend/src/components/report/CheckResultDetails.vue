<template>
  <div class="result-details grid min-w-0 grid-cols-1 gap-3 border-t border-border bg-[color:var(--color-canvas)] px-3.5 py-3 text-sm [overflow-wrap:anywhere] sm:px-4">
    <p v-if="item.host_check_skipped" class="text-sm text-muted-foreground">审核此项时缺少可信主机清单，未进行关联核对。</p>
    <WorkbookReview
      v-if="workbookGroups.length || item.workbook_validation?.rules_version"
      :groups="workbookGroups"
      :version="item.workbook_validation.rules_version"
    />

    <div v-if="deductions.length || suggestions.length" class="grid min-w-0 grid-cols-1 gap-4" :class="{ paired: pairLists }">
      <section v-if="deductions.length" class="min-w-0">
        <div class="flex items-center gap-2">
          <CircleAlert class="size-4 text-warning" aria-hidden="true" />
          <h4 class="font-semibold">扣分原因</h4>
          <Badge variant="warn" class="num rounded-full">{{ deductions.length }}</Badge>
        </div>
        <ul class="mt-2 flex flex-col gap-2 leading-6 text-secondary-foreground">
          <li v-for="(d, i) in deductions" :key="i">
            <strong class="font-semibold text-foreground">{{ dimensionText(d.dimension) }}：</strong>{{ d.reason || '未给出原因' }}
          </li>
        </ul>
      </section>

      <section v-if="suggestions.length" class="min-w-0">
        <div class="flex items-center gap-2">
          <ListChecks class="size-4 text-primary" aria-hidden="true" />
          <h4 class="font-semibold">整改建议</h4>
          <Badge variant="info" class="num rounded-full">{{ suggestions.length }}</Badge>
        </div>
        <ol class="mt-2 flex flex-col gap-2 leading-6 text-secondary-foreground">
          <li v-for="(s, i) in suggestions" :key="i" class="flex gap-2">
            <span class="num mt-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-[color:var(--color-primary-soft)] px-1 text-xs font-semibold text-primary">{{ i + 1 }}</span>
            <span class="min-w-0">{{ s }}</span>
          </li>
        </ol>
      </section>
    </div>

    <section v-if="missingGroups.length" class="flex min-w-0 flex-col gap-2">
      <h4 class="font-semibold">缺失字段</h4>
      <div v-for="group in missingGroups" :key="group.label" class="flex flex-wrap items-center gap-1.5">
        <span class="mr-1 text-xs font-medium text-muted-foreground">{{ group.label }}</span>
        <Badge v-for="field in group.names" :key="field" :variant="group.tone" class="max-w-full rounded-full whitespace-normal">{{ field }}</Badge>
      </div>
    </section>

    <section v-if="displaySemanticFindings.length" class="min-w-0">
      <h4 class="font-semibold">语义审查发现</h4>
      <ul class="mt-2 flex flex-col gap-2">
        <li v-for="(finding, i) in displaySemanticFindings" :key="i" class="rounded-lg border border-border bg-card px-3 py-2 leading-6">
          <div class="flex flex-wrap items-center gap-1.5 font-semibold">
            <Badge v-if="finding.is_critical" variant="bad">阻断项</Badge>
            <span class="min-w-0">{{ finding.field || '相关字段' }}</span>
          </div>
          <p class="text-secondary-foreground">{{ finding.issue }}</p>
          <p v-if="finding.sourceName" class="text-xs leading-5 text-muted-foreground">来源 · {{ finding.sourceName }}</p>
          <blockquote v-if="finding.evidence" class="mt-1 border-l-2 border-border pl-2 text-xs leading-5 text-muted-foreground">
            {{ finding.evidence }}
          </blockquote>
        </li>
      </ul>
    </section>

    <div v-if="emptySections.length" class="result-note flex flex-wrap gap-x-5 gap-y-1 text-xs leading-5 text-muted-foreground">
      <div v-for="section in emptySections" :key="section.label" class="flex items-baseline gap-1.5">
        <h4 class="shrink-0 font-medium">{{ section.label }}</h4>
        <span>{{ section.note }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { CircleAlert, ListChecks } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import WorkbookReview from './WorkbookReview.vue'
import { dimensionText } from '../../lib/format'
import { workbookReviewGroups } from '../../lib/workbookReview'

const props = defineProps({ item: { type: Object, required: true } })
const workbookGroups = computed(() => workbookReviewGroups(props.item.workbook_validation))

// 阻断项可能同时出现在普通发现中。同一问题的不同原文或来源仍要逐条保留。
const displaySemanticFindings = computed(() => {
  const seen = new Set()
  const results = []
  for (const key of ['critical_semantic_findings', 'semantic_findings']) {
    for (const finding of props.item[key] || []) {
      const { field, issue, source, evidence } = finding
      const id = JSON.stringify([field, issue, source, evidence])
      if (seen.has(id)) continue
      seen.add(id)
      const sourceName = typeof source === 'string' ? source.split(/[\\/]/).at(-1) : ''
      results.push({ ...finding, sourceName, is_critical: key === 'critical_semantic_findings' })
    }
  }
  return results
})

const deductions = computed(() => props.item.deductions || [])
const suggestions = computed(() => {
  const review = props.item.workbook_validation
  const displayed = new Set([...(review?.violations || []), ...(review?.advisories || [])].map(entry => entry.message))
  return (props.item.suggestions || []).filter(text => !displayed.has(text))
})

// 条目数差距过大时，长列表用整行，避免短列表下方留下大块空白。
const pairLists = computed(() => {
  const reasons = deductions.value.length
  const actions = suggestions.value.length
  return Math.max(reasons, actions) < 3 * Math.min(reasons, actions)
})

const missingGroups = computed(() => {
  const seen = new Set()
  const groups = []
  for (const [key, label, tone] of [
    ['critical_missing_fields', '关键缺失', 'bad'],
    ['optional_missing_fields', '普通缺失', 'warn'],
    ['missing_fields', '未分类', 'neutral'],
  ]) {
    const names = []
    for (const field of props.item[key] || []) {
      if (!field || seen.has(field)) continue
      seen.add(field)
      names.push(field)
    }
    if (names.length) groups.push({ label, tone, names })
  }
  return groups
})

const emptySections = computed(() => {
  const sections = []
  if (!deductions.value.length) sections.push({ label: '扣分原因', note: '无' })
  if (!suggestions.value.length) sections.push({ label: '整改建议', note: workbookGroups.value.length ? '请参阅上方工作簿核对明细。' : '无' })
  if (!missingGroups.value.length) sections.push({ label: '缺失字段', note: '无' })
  return sections
})
</script>

<style scoped>
.result-details { container-type: inline-size; }
.result-note:not(:first-child) { border-top: 1px solid var(--color-hair); padding-top: 0.5rem; }
@container (min-width: 42rem) {
  .paired { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; }
  .paired > section:first-child { padding-right: 1rem; }
  .paired > section + section { border-left: 1px solid var(--color-hair); padding-left: 1rem; }
}
</style>
