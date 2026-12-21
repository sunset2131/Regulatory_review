<template>
  <section class="min-w-0 space-y-2 lg:col-span-2">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-[color:var(--color-muted)]">
      <h4 class="font-semibold">工作簿核对</h4>
      <span v-if="version" class="break-all">规则版本 {{ version }}</span>
    </div>
    <template v-if="active">
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="按工作簿问题类型筛选">
        <button
          v-for="group in groups"
          :key="group.key"
          type="button"
          class="btn min-h-9 px-3 text-xs"
          :class="active.key === group.key ? 'bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-dark)] ring-1 ring-inset ring-[color:var(--color-primary)]' : 'btn-soft'"
          :aria-pressed="active.key === group.key"
          @click="select(group.key)"
        >
          {{ group.label }}{{ group.key === 'advisories' ? '（不扣分）' : '' }}
        </button>
      </div>
      <div aria-live="polite">
        <p v-if="active.clipped" class="mb-2 text-xs text-[color:var(--color-muted)]">
          本轮报告仅保留 {{ active.entries.length }} 条明细。
        </p>
        <ol v-if="active.entries.length" class="divide-hair rounded-[var(--radius-ctl)] border border-[color:var(--color-hair)] bg-[color:var(--color-card)]">
          <li v-for="(entry, index) in active.entries.slice(0, limit)" :key="index" class="space-y-1 break-words px-3 py-2">
            <p v-if="entry.location" class="text-xs leading-5 text-[color:var(--color-ink-soft)]">{{ entry.location }}</p>
            <p class="text-sm leading-6 text-[color:var(--color-ink)]">{{ entry.message }}</p>
            <p v-if="entry.detail" class="text-xs leading-5 text-[color:var(--color-muted)]">{{ entry.detail }}</p>
          </li>
        </ol>
      </div>
      <button v-if="active.entries.length > limit" type="button" class="btn btn-soft min-h-9 text-xs" @click="limit += batch">
        查看更多（已显示 {{ limit }} / {{ active.entries.length }} 条）
      </button>
    </template>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  groups: { type: Array, required: true },
  version: String,
})
const batch = 8
const limit = ref(batch)
const selected = ref(null)
const active = computed(() => props.groups.find((group) => group.key === selected.value) ?? props.groups[0])

function select(key) {
  selected.value = key
  limit.value = batch
}

watch(() => props.groups, () => select(null))
</script>
