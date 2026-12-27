<template>
  <AppCard aria-labelledby="coverage-map-title" body-class="p-4">
    <template #header>
      <div class="min-w-0 flex-1 basis-72">
        <h2 id="coverage-map-title" class="label">报告材料覆盖联动映射</h2>
        <p class="mt-1 text-sm text-muted-foreground">为每份材料选择报告中要定位的检查项。设置保存在本机浏览器，修改后立即生效。</p>
      </div>
    </template>
    <template #actions>
      <Badge :variant="savedFlash ? 'ok' : 'secondary'" role="status">
        {{ savedFlash ? '已实时生效' : (customized ? '已自定义' : '默认映射') }}
      </Badge>
      <Button type="button" variant="outline" size="sm" :disabled="!customized" @click="handleReset">
        <RotateCcw data-icon="inline-start" aria-hidden="true" />恢复默认映射
      </Button>
    </template>

    <Tabs v-model="activeFamily" class="min-w-0 flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <TabsList class="h-auto! max-w-full flex-wrap" aria-label="选择材料域模板">
          <TabsTrigger v-for="tab in COVERAGE_DOMAIN_TABS" :key="tab.key" :value="tab.key">
            {{ tab.label }}
            <span class="num text-xs text-muted-foreground max-md:sr-only">
              {{ mappedCount(tab.key) }}/{{ COVERAGE_DOC_NAMES.length }}
            </span>
          </TabsTrigger>
        </TabsList>
        <InputGroup class="min-w-0 sm:w-64">
          <InputGroupInput v-model="search" placeholder="搜索材料或检查项" aria-label="搜索材料覆盖文档名" />
          <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
          <InputGroupAddon v-if="search" align="inline-end">
            <InputGroupButton type="button" size="icon-sm" aria-label="清空搜索" @click="search = ''">
              <X aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </div>
      <TabsContent :value="activeFamily" class="min-w-0">
        <Empty v-if="!filteredDocs.length" role="status">
          <EmptyTitle>没有匹配的覆盖文档名称。</EmptyTitle>
        </Empty>
        <div v-else class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-4">
          <Field v-for="docName in filteredDocs" :key="activeFamily + docName">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel :for="selectId(docName)" class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ docName }}</FieldLabel>
              <Badge :variant="currentFamilyMap[docName] ? 'info' : 'secondary'">
                {{ currentFamilyMap[docName] ? '已联动' : '静态' }}
              </Badge>
            </div>
            <NativeSelect
              :id="selectId(docName)" class="w-full" :model-value="currentFamilyMap[docName] || ''"
              @update:model-value="updateMapping(docName, $event)"
            >
              <NativeSelectOption v-for="option in selectOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </NativeSelectOption>
            </NativeSelect>
          </Field>
        </div>
      </TabsContent>
    </Tabs>
  </AppCard>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { RotateCcw, Search, X } from 'lucide-vue-next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import AppCard from '../ui/AppCard.vue'
import {
  COVERAGE_DOC_NAMES,
  COVERAGE_DOMAIN_TABS,
  DOMAIN_CHECK_ITEMS,
  getCoverageCheckMap,
  isCoverageMapCustomized,
  resetCoverageMapping,
  setCoverageMapping,
} from '../../lib/coverageMap'

const activeFamily = ref('BM')
const search = ref('')
const savedFlash = ref(false)
let flashTimer = null

const mapData = computed(() => getCoverageCheckMap())
const customized = computed(() => isCoverageMapCustomized())
const currentFamilyMap = computed(() => mapData.value[activeFamily.value] || {})

const selectOptions = computed(() => [
  { value: '', label: '不映射（仅静态展示）' },
  ...(DOMAIN_CHECK_ITEMS[activeFamily.value] || []).map((name) => ({
    value: name,
    label: name,
  })),
])

const filteredDocs = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return COVERAGE_DOC_NAMES
  return COVERAGE_DOC_NAMES.filter((doc) => {
    const mapped = currentFamilyMap.value[doc] || ''
    return doc.toLowerCase().includes(q) || mapped.toLowerCase().includes(q)
  })
})

function selectId(docName) {
  return 'coverage-map-' + activeFamily.value + '-' + COVERAGE_DOC_NAMES.indexOf(docName)
}

function mappedCount(family) {
  const table = mapData.value[family] || {}
  return COVERAGE_DOC_NAMES.filter((doc) => Boolean(table[doc])).length
}

function triggerFlash() {
  savedFlash.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { savedFlash.value = false }, 1800)
}

function updateMapping(docName, value) {
  setCoverageMapping(activeFamily.value, docName, value)
  triggerFlash()
}

function handleReset() {
  resetCoverageMapping()
  triggerFlash()
}

onBeforeUnmount(() => clearTimeout(flashTimer))
</script>
