<template>
  <AppModal
    :model-value="modelValue"
    width="lg"
    layer-class="z-[90]"
    :title="title"
    :subtitle="subtitle"
    @update:model-value="close"
  >
    <div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <Badge variant="info">{{ domainCategoryLabel(domain) }}</Badge>
      <span class="min-w-0 break-all font-semibold">{{ systemName }}</span>
    </div>

    <section v-if="isSwitch" aria-labelledby="replacement-title" class="mb-4 space-y-2 rounded-lg border border-border p-3" :aria-busy="busy">
      <div class="flex flex-wrap items-center justify-between gap-1">
        <h3 id="replacement-title" class="text-sm font-semibold">源域影响范围</h3>
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="refresh">
          <RefreshCw data-icon="inline-start" />刷新范围
        </Button>
      </div>
      <p v-if="busy" role="status" class="text-sm text-muted-foreground">正在核对源域记录…</p>
      <Alert v-if="error" variant="destructive">{{ error }}</Alert>
      <Alert v-else-if="preview?.pending_mail" variant="destructive">源域有待发送或待对账邮件。处理后请刷新范围。</Alert>
      <Alert v-else-if="changed" variant="warning">影响范围已变化，尚未提交。请核对最新数量后重新确认。</Alert>
      <template v-if="preview && !error">
        <p class="text-xs text-muted-foreground">{{ domainCategoryLabel(sourceDomain) }} · 截至第 {{ preview.source_run_no }} 轮，以下为当前预计移除的记录数。</p>
        <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
          <div v-for="[key, label] in impactFields" :key="key" class="flex items-baseline justify-between gap-1 border-b border-border py-1.5">
            <dt class="text-muted-foreground">{{ label }}</dt>
            <dd class="num break-all font-semibold">{{ preview.counts[key] }}</dd>
          </div>
        </dl>
      </template>
    </section>
    <Alert v-if="continuation" variant="warning">将使用已暂存的压缩包，跳过上一步列出的旧版 Office 文件。</Alert>
    <ol v-else class="space-y-2.5">
      <Item
        v-for="(item, index) in items"
        :key="item.title"
        as="li"
        variant="outline"
        size="sm"
        class="flex-nowrap items-start"
      >
        <Badge variant="info" class="num">{{ index + 1 }}</Badge>
        <ItemContent class="min-w-0">
          <ItemTitle class="line-clamp-none font-semibold">{{ item.title }}</ItemTitle>
          <ItemDescription class="line-clamp-none">{{ item.detail }}</ItemDescription>
        </ItemContent>
      </Item>
    </ol>

    <Alert v-if="isSwitch" variant="destructive" class="mt-3">
      <TriangleAlert aria-hidden="true" />
      <AlertDescription>
        源域的历史审核、提取数据、资产台账和本地邮件记录将被删除。其他材料域、系统名称、负责人和资产修改历史保留。已发送的邮件不能撤回。
      </AlertDescription>
    </Alert>
    <Alert role="note" class="mt-3 bg-muted">
      <Info aria-hidden="true" />
      <AlertDescription>{{ note }}</AlertDescription>
    </Alert>

    <template #footer>
      <Button v-if="!continuation" type="button" variant="outline" @click="$emit('open-templates')">
        <Download data-icon="inline-start" />
        下载材料模板
      </Button>
      <Button type="button" variant="outline" @click="close">再检查一下</Button>
      <Button type="button" :variant="isSwitch ? 'destructive' : 'default'" :disabled="isSwitch && !ready" @click="confirm">
        {{ confirmLabel }}
      </Button>
    </template>
  </AppModal>
</template>

<script setup>
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { computed } from 'vue'
import { Download, Info, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import AppModal from '../ui/AppModal.vue'
import { impactFields, useReplacementPreview } from '../../composables/useReplacementPreview'
import { DIRECTORY_EXAMPLES, WORKBOOK_LABELS } from '../../lib/materialChecklist'
import { domainCategoryLabel } from '../../lib/format'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  domain: { type: String, default: '' },
  systemName: { type: String, default: '' },
  replacement: { type: Object, default: null },
  continuation: { type: Boolean, default: false },
  // add_domain / switch_domain：已有系统新增域或替换域时的确认文案。
  action: { type: String, default: '' },
  sourceDomain: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'confirm', 'open-templates', 'stale'])

const isSwitch = computed(() => props.action === 'switch_domain' && Boolean(props.domain))
const isAddDomain = computed(() => props.action === 'add_domain' && Boolean(props.domain))

const scope = computed(() => props.modelValue && isSwitch.value ? props.replacement : null)
const { preview, ready, busy, error, changed, refresh } = useReplacementPreview(scope, selected => emit('stale', selected))

async function confirm() {
  if (!isSwitch.value) {
    emit('confirm')
    return
  }
  const selected = scope.value
  if (ready.value && await refresh() && selected === scope.value) emit('confirm', selected)
}

const title = computed(() => {
  if (props.continuation) return '继续预审前核对替换范围'
  if (isSwitch.value) return '切换材料域前确认材料'
  if (isAddDomain.value) return '新增材料域前确认材料'
  return '投递前确认材料'
})

const subtitle = computed(() => {
  if (isSwitch.value) {
    const source = props.sourceDomain ? domainCategoryLabel(props.sourceDomain) : '源域'
    if (props.continuation) return `目标报告保存后，${domainCategoryLabel(props.domain)} 将替换 ${source}。请再次核对源域影响范围。`
    return `即将用 ${domainCategoryLabel(props.domain)} 替换 ${source}：本次需上传 ${domainCategoryLabel(props.domain)} 完整材料并执行完整审核。报告保存成功后，${source} 的历史将被删除；其他材料域不受影响。`
  }
  if (isAddDomain.value) {
    return `即将为该系统新增 ${domainCategoryLabel(props.domain)} 材料域：本次需上传该类别完整材料并执行完整审核，报告保存后该材料域才有审核历史，原有材料域不受影响。`
  }
  if (props.domain) return `以下三项与 ${domainCategoryLabel(props.domain)} 类别材料模板保持一致，审核才能正确识别材料目录和标准清单。`
  return '以下三项与所选审核类别的材料模板保持一致，审核才能正确识别材料目录和标准清单。'
})

const confirmLabel = computed(() => {
  if (props.continuation) return '确认切换并继续预审'
  if (isSwitch.value) return `确认切换为 ${domainCategoryLabel(props.domain)} 并上传`
  if (isAddDomain.value) return `确认并上传 ${domainCategoryLabel(props.domain)} 完整材料`
  return '确认无误，开始上传'
})

const note = computed(() => {
  if (isSwitch.value) {
    return '只要目标报告保存成功，即使材料未通过也会删除源域历史。任务失败或取消时原域保留。实际数量以保存时为准。如需保留历史，返回选择新增域。'
  }
  if (isAddDomain.value) {
    return '三项都确认无误后开始上传。上传过程中可以随时取消，材料整理好之后重新投递即可。'
  }
  return '确认后开始上传所选 ZIP。返回检查时，已选文件和负责人会保留。'
})

// 与材料模板对齐的三项自检要求；不一致会直接影响目录识别与标准清单解析。
const items = computed(() => {
  const domain = props.domain
  const example = DIRECTORY_EXAMPLES[domain] || ''
  return [
    {
      title: '材料目录名称未改动',
      detail: `压缩包解压后的目录名${example}与模板保持一致，没有改名，也没有加日期、版本号等后缀。`,
    },
    {
      title: `${WORKBOOK_LABELS[domain] || '标准清单'}已填写完成`,
      detail: domain
        ? '按模板填写完整，非必要不要留空表或空白行列，否则容易被判定为材料缺失。'
        : '按所选类别对应的模板填写完整：B/M/S 为应用系统材料（B/M 共用模板，S 使用 S 模板），S域OS纳管使用 OS 纳管材料。非必要不要留空表或空白行列，否则容易被判定为材料缺失。',
    },
    {
      title: '文件保留默认文件名',
      detail: '各表沿用模板给定的默认文件名，不要重命名、另存或加“（1）”这类副本后缀。',
    },
  ]
})

function close() {
  emit('update:modelValue', false)
}
</script>
