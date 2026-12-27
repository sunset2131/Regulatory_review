<template>
  <AppModal
    :model-value="modelValue" title="历史待核对" width="table"
    subtitle="仅预览尚未关联名单的历史记录。进入对应系统后逐条核对，再确认整组负责人。"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <TableFrame
      embedded
      label="历史负责人" :loading="loading" :error="error" :empty="!contacts.length"
      table-class="table-fixed"
      @retry="reload"
    >
      <template #toolbar>
        <SearchField
          v-model="query" maxlength="100" label="搜索历史负责人" placeholder="搜索历史负责人"
          data-initial-focus @keydown.enter="!$event.isComposing && reload()"
        />
      </template>
      <template #empty>
        <EmptyState :title="query ? '没有匹配的历史记录' : '暂无待核对的负责人'" />
      </template>
      <thead class="sticky top-0 z-10">
        <tr>
          <th scope="col" class="hidden w-[27%] sm:table-cell">系统</th>
          <th scope="col">原始记录</th>
          <th scope="col" class="hidden w-28 sm:table-cell">核对状态</th>
          <th scope="col" class="w-24 text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in contacts" :key="row.id ?? i">
          <td class="hidden break-all sm:table-cell">{{ row.display_name }}</td>
          <td class="break-all">
            <p class="font-medium sm:hidden">{{ row.display_name }}</p>
            <p>{{ row.name || '姓名待补充' }}<template v-if="row.phone"> · {{ row.phone }}</template></p>
            <p class="muted">{{ row.email || '邮箱待补充' }}</p>
            <Badge variant="neutral" class="mt-1 sm:hidden">{{ legacyLabels[row.legacy_status] }}</Badge>
          </td>
          <td class="hidden sm:table-cell"><Badge :variant="row.legacy_status === 'candidate' ? 'info' : 'warning'">{{ legacyLabels[row.legacy_status] }}</Badge></td>
          <td class="text-right">
            <Button variant="outline" size="sm" :aria-label="'核对' + row.display_name + '的负责人'" @click="emit('open-system', row.system_id)">去核对</Button>
          </td>
        </tr>
      </tbody>
      <template #pagination>
        <AppPagination
          label="历史负责人分页" unit="条" :page="page" :page-size="pageSize" :total="total" :loading="loading"
          @update:page="goToPage" @update:page-size="changePageSize"
        />
      </template>
    </TableFrame>
    <template #footer>
      <Button variant="outline" @click="emit('update:modelValue', false)">返回名单</Button>
    </template>
  </AppModal>
</template>

<script setup>
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AppModal from '../ui/AppModal.vue'
import AppPagination from '../ui/AppPagination.vue'
import EmptyState from '../ui/EmptyState.vue'
import SearchField from '../ui/SearchField.vue'
import TableFrame from '../ui/TableFrame.vue'
import { fetchLegacyContactPreview } from '../../api'
import { useAddressBookPage } from '../../composables/useAddressBook'
import { legacyLabels } from '../../lib/contactSelection'

const props = defineProps({ modelValue: Boolean })
const emit = defineEmits(['update:modelValue', 'open-system'])
const { query, contacts, total, page, pageSize, loading, error, reload, goToPage, changePageSize } =
  useAddressBookPage(fetchLegacyContactPreview, { isOpen: () => props.modelValue })
</script>
