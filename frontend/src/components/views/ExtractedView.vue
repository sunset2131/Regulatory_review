<template>
  <div class="flex min-w-0 flex-col gap-4">
    <!-- 普通表格与放大视图共用筛选、状态和固定容量分页。 -->
    <DefineSearch v-slot="{ label }">
      <InputGroup class="w-full sm:w-60">
        <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
        <InputGroupInput v-model="searchQuery" type="search" :aria-label="label" placeholder="搜索当前表格内容..." />
      </InputGroup>
    </DefineSearch>

    <DefineGridState>
      <div v-if="rowLoading" role="status" class="flex flex-col items-center gap-2 p-3 text-sm text-muted-foreground">
        <Skeleton class="h-3 w-40" />
        正在读取工作表数据…
      </div>
      <Alert v-else-if="rowError" variant="destructive" class="mx-auto w-fit max-w-full text-left">
        <AlertCircle />
        <AlertDescription class="flex flex-wrap items-center gap-2">
          {{ rowError }}
          <Button type="button" variant="outline" size="sm" @click="retryRows">重试</Button>
        </AlertDescription>
      </Alert>
      <Empty v-else class="gap-2 p-3 text-foreground">
        <EmptyHeader>
          <EmptyTitle>{{ emptyRowTitle }}</EmptyTitle>
          <EmptyDescription>{{ emptyRowHint }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </DefineGridState>

    <DefinePager v-slot="{ label }">
      <AppPagination
        :label="label"
        :page="page + 1"
        :page-size="PAGE_SIZE"
        :fixed-size="true"
        :total="totalRows"
        :loading="rowLoading"
        class="border-t border-border px-4 py-2"
        @update:page="page = $event - 1"
      />
    </DefinePager>

    <DefineGrid v-slot="{ expanded }">
      <vxe-table
        :key="expanded ? 'expanded-' + gridKey : gridKey"
        class="extract-grid"
        :data="gridRows"
        height="100%"
        border
        stripe
        :size="expanded ? 'small' : gridSize"
        show-overflow="title"
        show-header-overflow="title"
        :row-config="{ isHover: true, keyField: 'display_index' }"
        :column-config="{ resizable: true }"
        :keyboard-config="{ isArrow: true, isEnter: false }"
      >
        <vxe-column field="display_index" title="序号" width="60" fixed="left" align="center" :resizable="false" />

        <vxe-column
          v-for="{ header, cIdx } in dataColumns"
          :key="cIdx + '-' + header"
          :field="`c${cIdx}`"
          :min-width="gridColumnWidth(header, cIdx)"
          :class-name="cellClass(header, cIdx)"
          :header-class-name="isKeyColumn(header, cIdx) ? 'extract-key-header' : ''"
        >
          <template #header>
            <div class="whitespace-normal text-left leading-snug font-semibold text-slate-800">
              {{ splitHeader(header).title }}
            </div>
            <div
              v-if="splitHeader(header).sub"
              class="mt-0.5 max-w-[180px] text-left text-xs font-normal leading-tight text-muted-foreground"
            >
              {{ splitHeader(header).sub }}
            </div>
          </template>
          <template #default="{ row }">
            <span v-if="row[`f${cIdx}`]" class="inline-block max-w-full truncate rounded bg-amber-50 px-2 py-0.5 align-bottom font-mono text-xs text-amber-700 border border-amber-200">
              {{ row[`c${cIdx}`] }}
            </span>
            <span v-else-if="row[`e${cIdx}`]" class="select-none text-muted-foreground">—</span>
            <span
              v-else-if="isAddressColumn(header)"
              class="inline-block max-w-full truncate rounded bg-slate-100/90 px-2 py-0.5 align-bottom font-mono text-xs font-medium text-slate-800 border border-slate-200/70"
            >
              {{ row[`c${cIdx}`] }}
            </span>
            <span v-else class="block truncate">{{ row[`c${cIdx}`] }}</span>
          </template>
        </vxe-column>

        <!-- 无记录、无匹配或读取失败；加载中也走这里，避免 vxe 的 loading 覆盖层压住表头 -->
        <template #empty>
          <GridState />
        </template>
      </vxe-table>
    </DefineGrid>

    <div v-if="loading && !extractions" class="space-y-3" role="status" aria-label="正在读取材料提取信息">
      <Skeleton class="h-28" />
      <Skeleton class="h-64" />
    </div>

    <Alert v-else-if="error" variant="destructive">
      <AlertCircle />
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        {{ error }}
        <Button type="button" variant="outline" size="sm" @click="loadData">重试</Button>
      </AlertDescription>
    </Alert>

    <Empty v-else-if="!hasAnyWorkbookData" class="border border-border bg-card px-4">
      <EmptyHeader>
        <EmptyMedia variant="icon"><FileSpreadsheet /></EmptyMedia>
        <EmptyTitle>暂无标准清单提取数据</EmptyTitle>
        <EmptyDescription>
          本功能自动提取 B/M/S 应用系统模板中的《接口清单》《系统资产表》（均可另含可选的《容器K8S资产表》），以及 S 域 OS 纳管模板中的《交维设备清单》《主机账号清单》。当前查看范围下尚未检测到匹配的标准 Excel 文件。
        </EmptyDescription>
      </EmptyHeader>
      <Button type="button" variant="outline" size="sm" @click="ledgerOpen = true">
        <History data-icon="inline-start" />
        修改历史
      </Button>
    </Empty>

    <template v-else>
      <Alert v-if="summaryError" variant="destructive">
        <AlertCircle />
        <AlertDescription class="flex flex-wrap items-center justify-between gap-2">
          {{ summaryError }}
          <Button
            type="button" variant="outline" size="sm"
            :disabled="pollingSummary || retryingRunId !== null"
            @click="summaryStale ? loadData(true, sheetKey(currentSheet)) : pollSummary()"
          >{{ summaryStale ? '更新台账' : '重试读取概述' }}</Button>
        </AlertDescription>
      </Alert>
      <!-- AI 资产系统概述卡片（如果存在系统概述或生成中） -->
      <AppCard v-if="assetSummary" body-class="p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <Sparkles :size="16" class="text-primary" aria-hidden="true" />
            <h3 class="text-base font-semibold">系统概述</h3>
            <Badge :variant="summaryStatusVariant(assetSummary.status)">
              {{ summaryStatusText(assetSummary.status, assetSummary.text) }}
            </Badge>
            <Badge v-if="isMerged" variant="secondary">各域概述合并</Badge>
            <Badge v-else-if="assetSummaryRoundText" variant="secondary">{{ assetSummaryRoundText }}</Badge>
            <Badge v-if="assetSummary.input_truncated" variant="warn" title="清单内容较长，已按上限截断输入">输入已截断</Badge>
          </div>

          <!-- 合并模式下重试必须逐来源轮次发起，撤掉这里的整体重试入口 -->
          <div v-if="!isMerged && assetSummary.status === 'failed'" class="flex items-center gap-2">
            <Button
              type="button"
              variant="destructive" size="sm"
              :disabled="retryingRunId !== null || pollingSummary"
              @click="handleRetrySummary()"
            >
              <RotateCw data-icon="inline-start" :class="retryingRunId !== null && ''" />
              {{ retryingRunId !== null ? '排队中…' : '重试生成概述' }}
            </Button>
          </div>
        </div>

        <!-- 合并模式：按 domain_summaries 分段，每段带域标签、状态与来源轮次 -->
        <div v-if="isMerged && summarySections.length" class="space-y-3 pt-3">
          <div
            v-for="section in summarySections"
            :key="section.key"
            class="rounded-[var(--radius-ctl)] border border-slate-100 bg-slate-50/50 p-3"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{{ reviewDomainLabel(section.reviewDomain) }}</Badge>
                  <Badge :variant="summaryStatusVariant(section.status)">
                    {{ summaryStatusText(section.status, section.text) }}
                  </Badge>
                <span v-if="section.runText" class="text-xs text-muted-foreground">{{ section.runText }}</span>
              </div>
              <Button
                v-if="section.canRetry"
                type="button"
                variant="destructive" size="sm"
                :disabled="retryingRunId !== null || pollingSummary"
                @click="handleRetrySummary(section.retryRunId)"
              >
                <RotateCw data-icon="inline-start" :class="retryingRunId === section.retryRunId && ''" />
                {{ retryingRunId === section.retryRunId ? '排队中…' : '重试生成概述' }}
              </Button>
            </div>
            <p v-if="section.text" class="mt-2 text-sm leading-6 text-slate-700 whitespace-pre-wrap">
              {{ section.text }}
            </p>
            <div v-else-if="section.status === 'pending' || section.status === 'generating'" class="mt-2 flex items-center gap-2 py-1 text-xs text-muted-foreground">
              <RotateCw :size="13" class="text-blue-500" />
              <span>该域概述正在生成，稍后自动刷新…</span>
            </div>
            <p v-else-if="section.status === 'failed'" class="mt-2 text-xs text-rose-600">
              {{ section.error || '该域系统概述生成失败' }}{{ section.canRetry ? '，可单独重试该来源轮次。' : '。' }}
            </p>
            <p v-else-if="section.status === 'unavailable'" class="mt-2 text-xs text-muted-foreground">
              该域概述暂未生成，历史轮次会由后台按批次补充，稍后刷新即可查看。
            </p>
            <p v-else class="mt-2 text-xs text-muted-foreground">该域暂无概述内容。</p>
          </div>
        </div>

        <!-- 单轮模式：沿用原有整段渲染 -->
        <div v-else class="pt-3">
          <p v-if="assetSummary.text" class="text-sm leading-6 text-slate-700 whitespace-pre-wrap">
            {{ assetSummary.text }}
          </p>
          <div v-else-if="assetSummary.status === 'pending' || assetSummary.status === 'generating'" class="flex items-center gap-2 py-2 text-xs text-muted-foreground">
            <RotateCw :size="13" class="text-blue-500" />
            <span>AI 正在分析清单并生成系统概述，稍后自动刷新…</span>
          </div>
          <p v-else-if="assetSummary.status === 'failed'" class="text-xs text-rose-600">
            {{ assetSummary.error?.message || '系统概述生成失败，请稍后点击重试。' }}
          </p>
          <p v-else-if="assetSummary.status === 'unavailable'" class="text-xs text-muted-foreground">
            概述暂未生成，历史轮次会由后台按批次补充，稍后刷新即可查看。
          </p>
          <p v-else class="text-xs text-muted-foreground">暂无概述内容。</p>
        </div>
      </AppCard>

      <!-- 工作簿与 Sheet 数据台账主体 -->
      <AppCard :class="{ 'min-h-[calc(100dvh-7rem)]': displaySheets.length }" body-class="flex flex-auto flex-col p-0">
        <template #header>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-base font-bold text-slate-800">材料提取信息台账</h2>
              <Badge variant="secondary">共 {{ displaySheets.length }} 个工作表</Badge>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="查看数据来源"
                @mouseenter="showSourceTip"
                @mouseleave="hideSourceTip"
                @focus="showSourceTip"
                @blur="hideSourceTip"
              >
                <AlertCircle :size="14" />
              </Button>
              <span v-if="isMerged" class="max-w-full truncate text-xs text-muted-foreground" :title="mergedSourceText">
                合并来源：{{ mergedSourceText }}
              </span>
              <Badge v-else-if="currentRunNo" variant="outline">第 {{ currentRunNo }} 轮</Badge>
            </div>
          </div>
        </template>

        <template #actions>
          <div class="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <!-- 正式台账修改历史：只读抽屉，与当前审核轮次的材料差异无关 -->
            <Button type="button" variant="outline" size="sm" @click="ledgerOpen = true">
              <History data-icon="inline-start" />
              修改历史
            </Button>

            <!-- 提取快照 Excel 走后端接口：包含当前范围全部工作簿/Sheet 与原始值。
                 不使用 vxe 客户端导出：它只能导当前页数据，还需额外 xlsx 插件。 -->
            <Button
              type="button"
              variant="outline" size="sm"
              title="导出当前范围的全部工作簿与工作表，不受当前分页、搜索和列宽影响"
              :disabled="downloadingXlsx || !hasAnyWorkbookData"
              @click="downloadXlsx"
            >
              <Download data-icon="inline-start" aria-hidden="true" />
              {{ downloadingXlsx ? '导出中…' : '下载提取表' }}
            </Button>

            <Button
              v-if="sources.length"
              type="button"
              variant="outline" size="sm"
              :aria-expanded="sourcesOpen"
              @click="sourcesOpen = !sourcesOpen"
            >
              <FileSpreadsheet data-icon="inline-start" />
              下载源工作簿
              <ChevronDown data-icon="inline-end" :class="sourcesOpen && 'rotate-180'" />
            </Button>

            <!-- 工作簿分类过滤 -->
            <SegmentedControl v-model="selectedCategory" label="工作簿分类" :options="categoryOptions" />
            <SheetSearch v-if="!isTopologySheet" label="搜索工作表" />
          </div>
        </template>

        <section v-if="sourcesOpen && sources.length" class="space-y-2 bg-[color:var(--color-canvas)] px-4 py-3 sm:px-5">
          <h3 class="text-sm font-semibold text-[color:var(--color-ink)]">选择源工作簿</h3>
          <p class="text-xs leading-5 text-[color:var(--color-ink-soft)]">
            下载审核时提交的原文件。可在本地补充后重新提交，已有审核快照保持不变。
          </p>
          <ul class="divide-hair rounded-[var(--radius-ctl)] border border-[color:var(--color-hair)] bg-[color:var(--color-card)]">
            <li v-for="source in sources" :key="source.key" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div class="min-w-0 flex-1 space-y-1 text-xs">
                <p class="font-semibold text-[color:var(--color-ink)]">
                  {{ WORKBOOK_LABELS[source.kind] }} · 查看 {{ sourceRoundText(source) }}
                </p>
                <p class="break-all text-[color:var(--color-ink-soft)]">
                  <span v-if="source.inherited" class="mr-1 font-medium">沿用{{ roundText(source.sourceRunId, source.domain) || '历史材料' }}</span>
                  <span v-else-if="source.sourceRunId !== source.runId" class="mr-1 text-muted-foreground">来源轮次未记录</span>
                  {{ source.filename }}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                :disabled="Boolean(downloadingSource)"
                :aria-label="`下载 ${sourceRoundText(source)} ${source.filename}`"
                @click="downloadSource(source)"
              >
                <Download data-icon="inline-start" />
                {{ downloadingSource === source.key ? '下载中…' : '下载' }}
              </Button>
            </li>
          </ul>
          <Alert v-if="sourceError" variant="destructive"><AlertDescription>{{ sourceError }}</AlertDescription></Alert>
        </section>

        <!-- 下载失败提示：错误正文是 JSON blob，需单独解析 -->
        <Alert v-if="downloadError" variant="destructive"><AlertDescription>{{ downloadError }}</AlertDescription></Alert>

        <!-- Sheet 页签选择栏：工作表较多时换行铺开，不横向滚动，避免页签被挤出屏幕 -->
        <Empty v-if="!displaySheets.length">
          <EmptyHeader><EmptyTitle>当前分类下无可用工作表</EmptyTitle></EmptyHeader>
        </Empty>
        <Tabs v-else v-model="activeIdx" activation-mode="manual" class="min-w-0 flex-auto gap-0">
          <TabsList aria-label="提取工作表" class="m-3 h-auto! max-w-[calc(100%-1.5rem)] flex-wrap justify-start gap-1">
            <TabsTrigger
              v-for="(item, idx) in displaySheets"
              :key="item.sourceType + '-' + item.name"
              :value="idx"
              class="h-9 min-w-0 max-w-full flex-none"
            >
              <FileSpreadsheet aria-hidden="true" />
              <span class="truncate" :title="item.name">{{ item.name }}</span>
              <span class="text-xs tabular-nums">{{ item.isTopology ? `${item.images.length} 张` : displayCount(item) }}</span>
              <Badge v-if="item.isChanged" variant="warn" title="本轮相较历史有变更">有变更</Badge>
            </TabsTrigger>
          </TabsList>
          <TabsContent :value="activeIdx" class="flex min-w-0 flex-auto flex-col">
            <!-- 当前选中 Sheet 基础信息栏 -->
            <div
              v-if="currentSheet"
              class="flex flex-wrap items-center justify-between gap-3 border-t border-b border-slate-100 bg-white px-5 py-3 text-xs sm:text-[0.8125rem] text-slate-500"
            >
              <div class="flex flex-wrap items-center gap-2.5">
                <span class="max-w-full break-all text-sm font-semibold text-foreground sm:text-[0.9375rem]">{{ currentSheet.name }}</span>
                <Badge variant="info">{{ currentSheet.sourceTitle }}</Badge>
                <span v-if="isTopologySheet">共 <strong class="font-semibold text-slate-700">{{ topologyImages.length }}</strong> 张图片</span>
                <span v-else>共 <strong class="font-semibold text-slate-700">{{ displayCount(currentSheet) }}</strong> 条记录 · <strong class="font-semibold text-slate-700">{{ dataColumns.length }}</strong> 个字段列</span>
                <span v-if="currentSheet.headers_projected" class="text-xs text-slate-500">旧数据格式已兼容</span>
                <Badge
                  v-if="currentSheet.sourceType === 'accounts'"
                  variant="neutral"
                  title="密码、口令、登录密码列在服务端提取前已剔除，不进入提取快照"
                >密码列已屏蔽</Badge>
                <span v-if="currentSheet.sourceRoundText" class="text-muted-foreground">
                  {{ currentSheet.sourceRoundText }}
                </span>
              </div>

              <!-- 合并模式的来源域筛选放在表名这一行右侧：它筛的就是这张表，不另占一行 -->
              <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                <template v-if="showSourceDomainFilter">
                  <span class="font-medium text-muted-foreground">来源域</span>
                  <SegmentedControl v-model="sourceDomainFilter" label="来源域" :options="sourceDomainOptions" />
                  <span v-if="sourceDomainFilter !== 'all' && !isTopologySheet && !rowLoading && !rowError" class="text-muted-foreground">
                    共 {{ totalRows }} 条来源域记录
                  </span>
                </template>
                <span v-if="appliedSearch && !isTopologySheet && !rowLoading && !rowError" class="text-xs sm:text-[0.8125rem] text-slate-500">
                  筛选出 <strong class="text-blue-600 font-semibold">{{ totalRows }}</strong> 条符合条件
                </span>
                <Button
                  v-if="!isTopologySheet && (currentSheet.headers_projected || headerView === 'original')"
                  type="button"
                  variant="outline" size="sm"
                  :disabled="loading"
                  @click="toggleHeaderView"
                >
                  {{ headerView === 'current' ? '原始表头' : '新版表头' }}
                </Button>
                <Button
                  v-if="!isTopologySheet"
                  type="button"
                  variant="outline" size="sm"
                  title="弹出大窗口查看表格"
                  @click="tableExpanded = true"
                >
                  <Maximize2 data-icon="inline-start" class="text-slate-500" />
                  <span>放大表格</span>
                </Button>
              </div>
            </div>

            <p v-if="!isTopologySheet && currentSheet" class="border-b border-slate-100 bg-white px-4 py-2 text-xs text-muted-foreground sm:hidden">表格可左右滑动查看完整列，也可点击上方「放大表格」。</p>

            <!-- 最少保留 15 行，长屏上把台账的剩余高度分给工作表。 -->
            <div v-if="isTopologySheet" :style="{ minHeight: `${gridHeight}px` }">
              <TopologySheet
                :system-id="systemId"
                :images="topologyImages"
                :restricted="currentSheet.image_preview_restricted"
                :source-round="roundText"
              />
            </div>
            <div
              v-else-if="currentSheet"
              ref="gridWrap"
              class="extract-grid-wrap grow"
              :style="{ height: `${gridHeight}px` }"
            >
              <SheetGrid :expanded="false" />
            </div>
            <SheetPager v-if="currentSheet && !isTopologySheet" label="工作表分页" />
          </TabsContent>
        </Tabs>
      </AppCard>
    </template>

    <!-- 数据来源浮层：悬停「!」时展示，沿用审核报告正文的浮层样式，不占用页面高度 -->
    <Teleport to="body">
      <div
        v-if="sourceTipVisible"
        class="pointer-events-none fixed z-[90] rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[var(--shadow-pop)]"
        :style="sourceTipStyle"
        role="tooltip"
      >
        <div class="flex flex-wrap items-baseline gap-x-2">
          <p class="text-sm font-semibold text-slate-800">数据来源</p>
          <p class="text-xs text-muted-foreground">共 {{ metaWorkbooks.length }} 类工作簿</p>
        </div>
        <p v-if="isMerged" class="mt-0.5 text-xs text-slate-500">合并来源：{{ mergedSourceText }}</p>
        <ul v-if="metaWorkbooks.length" class="mt-2 space-y-2.5">
          <li
            v-for="item in metaWorkbooks"
            :key="item.key"
            class="border-t border-slate-100 pt-2 first:border-t-0 first:pt-0"
          >
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <span class="min-w-24 font-semibold text-slate-700">{{ item.label }}</span>

              <!-- 合并模式：来源域各有各的材料文件，状态与文件名按域成对列出 -->
              <template v-if="item.data.sources?.length">
                <span
                  v-for="source in item.data.sources"
                  :key="source.review_domain"
                  class="flex items-center gap-1.5"
                >
                  <Badge :variant="workbookStatusVariant(source.status)" :title="source.error?.message || ''">
                    {{ reviewDomainLabel(source.review_domain) }}·{{ workbookStatusText(source.status) }}
                  </Badge>
                  <span v-if="source.source_file" class="max-w-64 truncate text-muted-foreground" :title="source.source_file">
                    {{ source.source_file }}
                  </span>
                </span>
              </template>

              <!-- 单轮模式：只有一个工作簿状态与一个来源文件 -->
              <template v-else>
                <Badge :variant="workbookStatusVariant(item.data.status)">
                  {{ workbookStatusText(item.data.status) }}
                </Badge>
                <span class="max-w-72 truncate text-muted-foreground" :title="item.data.source_file">{{ item.data.source_file || (item.data.status === 'missing' ? '未提交' : '源文件未记录') }}</span>
              </template>

              <Badge v-if="item.data.changes?.status === 'changed'" variant="warn" :title="formatChangesTooltip(item.data.changes)">
                有变更
              </Badge>
              <span v-else-if="item.data.changes?.status === 'baseline'" class="text-xs text-muted-foreground" title="本轮为该工作簿的首轮基准数据">
                首轮基准
              </span>
              <span v-else-if="item.data.changes?.status === 'template_changed'" class="text-xs text-slate-500" title="新旧模板表头不同，不按资产增删比较">
                模板已更新
              </span>
            </div>
            <p v-if="item.data.error?.message" class="mt-1 text-xs text-rose-600">{{ item.data.error.message }}</p>
          </li>
        </ul>
        <p v-else class="mt-2 text-muted-foreground">本轮没有可用的来源工作簿。</p>
      </div>
    </Teleport>

    <!-- 放大表格弹窗 -->
    <Dialog v-model:open="tableExpanded">
      <DialogPortal force-mount>
        <div
          v-if="tableExpanded && currentSheet && !isTopologySheet"
          ref="expandedDialog"
          tabindex="-1"
          class="overlay-enter fixed inset-0 z-[80] flex items-center justify-center bg-[color:var(--color-overlay)] p-3 sm:p-5"
          role="dialog"
          data-close-on-back
          aria-modal="true"
          :aria-label="`${currentSheet.name} 放大表格`"
          @click.self="tableExpanded = false"
        >
          <section class="modal-card flex h-full w-full min-w-0 flex-col overflow-y-auto rounded-xl border bg-card shadow-lg">
            <!-- 弹窗顶栏 -->
            <DialogHeader class="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-5 sm:py-3">
              <div class="flex min-w-0 flex-wrap items-center gap-2.5">
                <DialogTitle class="truncate text-base font-semibold">{{ currentSheet.name }}</DialogTitle>
                <Badge variant="info">{{ currentSheet.sourceTitle }}</Badge>
                <span class="text-xs text-slate-500">
                  共 <strong class="font-semibold text-slate-700">{{ displayCount(currentSheet) }}</strong> 条记录 ·
                  <strong class="font-semibold text-slate-700">{{ dataColumns.length }}</strong> 个字段列
                </span>
                <span v-if="appliedSearch && !rowLoading && !rowError" class="text-xs text-slate-500">
                  · 筛选出 <strong class="font-semibold text-blue-600">{{ totalRows }}</strong> 条
                </span>
              </div>

              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <template v-if="showSourceDomainFilter">
                  <span class="text-sm text-muted-foreground">来源域</span>
                  <SegmentedControl v-model="sourceDomainFilter" label="来源域" :options="sourceDomainOptions" />
                </template>
                <SheetSearch label="搜索放大工作表" />

                <DialogClose as-child>
                  <Button type="button" variant="outline" size="sm" aria-label="关闭放大表格">
                    <Minimize2 data-icon="inline-start" aria-hidden="true" />
                    退出放大
                  </Button>
                </DialogClose>
              </div>
            </DialogHeader>

            <!-- 弹窗内快捷工作表切换条 -->
            <Tabs v-model="activeIdx" activation-mode="manual" class="min-h-60 min-w-0 flex-1 gap-0">
              <TabsList
                aria-label="放大工作表"
                class="m-2 h-auto! max-h-28 max-w-[calc(100%-1rem)] shrink-0 flex-wrap justify-start gap-1 overflow-y-auto"
              >
                <TabsTrigger
                  v-for="entry in expandableSheets"
                  :key="`exp-tab-${entry.sheet.sourceType}-${entry.sheet.name}`"
                  :value="entry.idx"
                  class="h-9 min-w-0 max-w-full flex-none"
                >
                  <span class="truncate">{{ entry.sheet.name }}</span>
                  <span class="text-xs tabular-nums">{{ displayCount(entry.sheet) }}</span>
                </TabsTrigger>
              </TabsList>

            <!-- 铺满弹窗主体高度的放大表格 -->
              <TabsContent :value="activeIdx" class="min-h-0 min-w-0">
                <SheetGrid :expanded="true" />
              </TabsContent>
            </Tabs>
            <footer class="shrink-0">
              <p class="hidden px-4 py-2 text-xs text-muted-foreground sm:block">拖拽列边框调整列宽 · 按 Esc 退出放大</p>
              <SheetPager label="放大工作表分页" />
            </footer>
          </section>
        </div>
      </DialogPortal>
    </Dialog>


    <LedgerHistoryDrawer
      :open="ledgerOpen"
      :system-id="systemId"
      :review-domain="reviewDomain"
      :review-domains="ledgerDomains"
      @close="ledgerOpen = false"
    />
  </div>
</template>

<script setup>
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogClose, DialogHeader, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import SegmentedControl from '../ui/SegmentedControl.vue'
import AppPagination from '../ui/AppPagination.vue'
import { createReusableTemplate } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, ChevronDown, Download, FileSpreadsheet, History, Maximize2, Minimize2, RotateCw, Search, Sparkles } from 'lucide-vue-next'
// 只按需引入表格与列，避免整包注册（vxe-grid/toolbar 等）把首屏体积翻倍。
import VxeTable from 'vxe-table/es/table/index.js'
import VxeColumn from 'vxe-table/es/column/index.js'
import AppCard from '../ui/AppCard.vue'
import { useModalFocus } from '../../composables/useModalFocus'
import LedgerHistoryDrawer from '../assets/LedgerHistoryDrawer.vue'
import TopologySheet from './TopologySheet.vue'
import { downloadSourceWorkbook, downloadSystemExtractionsXlsx, fetchAssetSummary, fetchExtractionMetadata, fetchExtractionRows, retryAssetSummary, scopeParams } from '../../api'
import { readBlobError, readError, reviewDomainLabel, reviewDomainOf, saveBlob } from '../../lib/format'
import { workbookSources } from '../../lib/workbookSources'
// 语言包与完整 CSS 由共享模块安装。
import '../../lib/vxe'

const [DefineSearch, SheetSearch] = createReusableTemplate()
const [DefineGrid, SheetGrid] = createReusableTemplate()
const [DefineGridState, GridState] = createReusableTemplate()
const [DefinePager, SheetPager] = createReusableTemplate()

const props = defineProps({
  systemId: { type: [Number, String], default: null },
  runId: { type: [Number, String], default: null },
  // 'all' 为各域最新快照合并，其余为单个材料域；聚合模式由上层把 runId 传成 null。
  reviewDomain: { type: String, default: 'all' },
  // 系统实际存在的材料域；历史抽屉据此决定材料域能否切换，只有单域时直接锁定。
  reviewDomains: { type: Array, default: () => [] },
  rounds: { type: Array, default: () => [] },
  // 终端任务完成后由父组件递增，强制聚合视图重新取数（system/run/域可能都没变）。
  refreshKey: { type: Number, default: 0 },
})

// 优先用系统登记的材料域；旧数据没有该集合时，退回到已有轮次里的域。
const ledgerDomains = computed(() => {
  const domains = new Set()
  ;(props.reviewDomains || []).forEach((value) => {
    const domain = reviewDomainOf(value)
    if (domain && domain !== 'all') domains.add(domain)
  })
  if (!domains.size) {
    ;(props.rounds || []).forEach((run) => {
      const domain = reviewDomainOf(run.review_domain || run.domain)
      if (domain && domain !== 'all') domains.add(domain)
    })
  }
  return [...domains]
})

const loading = ref(false)
const error = ref('')
const extractions = ref(null)
// 正在重试的具体来源轮次 id；null 表示当前没有重试在排队。
const retryingRunId = ref(null)

// 「数据来源」浮层：与审核报告正文一致，悬停「!」时按锚点位置弹出，不占页面高度。
const sourceTipVisible = ref(false)
const sourceTipStyle = ref({})

function showSourceTip(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const width = Math.min(620, window.innerWidth - 24)
  const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
  const openUp = rect.bottom + 320 > window.innerHeight
  sourceTipStyle.value = openUp
    ? { left: `${left}px`, width: `${width}px`, bottom: `${window.innerHeight - rect.top + 8}px` }
    : { left: `${left}px`, width: `${width}px`, top: `${rect.bottom + 8}px` }
  sourceTipVisible.value = true
}

function hideSourceTip() {
  sourceTipVisible.value = false
}
const downloadingXlsx = ref(false)
const downloadError = ref('')
const sources = computed(() => workbookSources(extractions.value))
const sourcesOpen = ref(false)
const downloadingSource = ref('')
const sourceError = ref('')
const ledgerOpen = ref(false)
const tableExpanded = ref(false)
const expandedDialog = ref(null)
useModalFocus(expandedDialog, () => tableExpanded.value, () => { tableExpanded.value = false })
const selectedCategory = ref('all') // 'all' 或 WORKBOOK_LABELS 中的工作簿类型
const activeIdx = ref(0)
const headerView = ref('current')
// 只由【示例】填表说明行组成的工作表：屏蔽后没有任何真实数据，直接不展示页签。
const sampleOnlySheets = ref(new Set())
const SAMPLE_PROBE_MAX_ROWS = 20
let probeControllers = []
let probeTimer = null
const searchQuery = ref('')
const appliedSearch = ref('')
const sourceDomainFilter = ref('all')
const page = ref(0)
const PAGE_SIZE = 100
const pageRows = ref([])
const sampleCounts = ref({})
const staleSheet = ref(false)
const totalRows = ref(0)
const rowLoading = ref(false)
const rowError = ref('')
const summaryError = ref('')
const summaryStale = ref(false)
const pollingSummary = ref(false)
let dataController = null
let rowsController = null
let searchTimer = null

let pollTimer = null
let pollCount = 0
// 概述生成包含 AI 排队与调用，4 秒间隔最多轮询约 3 分钟。
const MAX_POLLS = 45
// 历史“仅接口表、无概述”轮次由后台按批回填；summary 还不存在时做少量低频探测，
// 避免用户必须手动刷新页面才能看到后台补入的概述。
let probeCount = 0
const MAX_PROBES = 6
const PROBE_INTERVAL_MS = 15000

// 后端按审核类别返回工作簿：BM/S 为接口清单与系统资产表（两域都可另含可选的容器 K8S），OS 为交维设备清单与主机账号清单。
const WORKBOOK_LABELS = {
  interfaces: '接口清单',
  assets: '系统资产表',
  k8s: '容器 K8S 资产表',
  devices: '交维设备清单',
  accounts: '主机账号清单',
}

const workbooks = computed(() => extractions.value?.workbooks || {})

// 合并结果的判定：顶层 review_domain 为 all 并带回各来源轮次。
const isMerged = computed(() => extractions.value?.review_domain === 'all' && Array.isArray(extractions.value?.source_runs))

// 提取族接口的范围参数：带 run_id 看历史轮次，否则按 review_domain 取；
// 两者冲突会 404，所以统一由 scopeParams 互斥构造，组件内不再自行判断。
// 聚合模式必须显式给 review_domain=all，不能什么都不传（会落到全局最近单轮的兼容分支）。
const scope = computed(() => scopeParams({
  reviewDomain: props.reviewDomain,
  runId: props.runId,
}))
const extractionScope = computed(() => ({ ...scope.value, header_view: headerView.value }))

// 合并模式各域最新轮次：{ review_domain, review_run_id, run_no, domain_run_no }
const sourceRuns = computed(() => (isMerged.value ? extractions.value.source_runs : []))

const mergedSourceText = computed(() => sourceRuns.value
  .map((source) => roundText(source.review_run_id) || reviewDomainLabel(source.review_domain))
  .join('、'))

// 轮次 id -> 轮次对象：合并模式用顶层 source_runs，单轮模式回落到 rounds 列表。
const roundMap = computed(() => {
  const map = {}
  props.rounds.forEach((round) => {
    if (round.id) map[round.id] = round
  })
  return map
})

const sourceRunMap = computed(() => {
  const map = {}
  sourceRuns.value.forEach((source) => {
    if (source?.review_run_id) map[source.review_run_id] = source
  })
  return map
})

// 轮次文字：「B 域第 2 轮（域内第 2 轮）」；域无从得知时只给全局轮次。
function roundLabel(runNo, domainNo) {
  return [runNo && '第 ' + runNo + ' 轮', domainNo && '域内第 ' + domainNo + ' 轮'].filter(Boolean).join(' · ')
}

function roundText(runId, expectedDomain = '') {
  if (!runId) return ''
  const round = sourceRunMap.value[runId] || roundMap.value[runId]
    || (extractions.value?.review_run_id === runId ? extractions.value : null)
  if (!round) return ''
  const domain = reviewDomainOf(round.review_domain || round.domain)
  if (expectedDomain && domain !== reviewDomainOf(expectedDomain)) return ''
  const domainPart = domain && domain !== 'all' ? reviewDomainLabel(domain) : ''
  const roundPart = roundLabel(round.run_no, round.domain_run_no)
  return roundPart ? domainPart + roundPart : ''
}

// 只列出后端实际返回的工作簿；不属于当前范围、或未提交的工作簿整个键都不存在。
const categoryOptions = computed(() => [
  { label: '全部表格', value: 'all' },
  ...Object.entries(WORKBOOK_LABELS)
    .filter(([kind]) => workbooks.value[kind])
    .map(([kind, label]) => ({ label, value: kind })),
])

const currentRunNo = computed(() => extractions.value?.run_no || null)
const assetSummary = computed(() => extractions.value?.summary || null)

const hasAnyWorkbookData = computed(() => {
  const wb = workbooks.value
  const kinds = Object.keys(WORKBOOK_LABELS)
  const validStatus = (s) => ['ready', 'inherited', 'stale', 'failed', 'ambiguous'].includes(s)
  return Boolean(
    kinds.some((kind) => wb[kind]?.sheets?.length) ||
    assetSummary.value ||
    kinds.some((kind) => validStatus(wb[kind]?.status)),
  )
})

// 元信息栏逐项展示各工作簿来源与状态。
const metaWorkbooks = computed(() => Object.entries(WORKBOOK_LABELS)
  .filter(([kind]) => workbooks.value[kind])
  .map(([kind, label]) => ({ key: kind, label, data: workbooks.value[kind] })))

// summary.source_run_id 是生成说明所在的轮次，不代表该轮次有资产表，文案要与此区分。
const assetSummaryRoundText = computed(() => {
  const text = roundText(assetSummary.value?.source_run_id, extractions.value?.review_domain)
  return text ? `概述生成于 ${text}` : ''
})

// 使用各域当前查看的轮次作为重试目标，允许继承的概述独立重试。
const summarySections = computed(() => {
  const list = isMerged.value && Array.isArray(assetSummary.value?.domain_summaries)
    ? assetSummary.value.domain_summaries
    : []
  return list.map((item, idx) => {
    const domain = reviewDomainOf(item.review_domain)
    const fromRun = sourceRuns.value.find((s) => reviewDomainOf(s.review_domain) === domain)
    const retryRunId = fromRun?.review_run_id || null
    const status = item.status || 'unavailable'
    const viewed = roundLabel(fromRun?.run_no, fromRun?.domain_run_no)
    const generated = roundText(item.source_run_id, domain)
    return {
      key: `${domain}-${idx}`,
      reviewDomain: domain,
      status,
      text: item.text || '',
      error: item.error?.message || '',
      runText: [
        viewed && '查看 ' + viewed,
        item.text && item.source_run_id !== retryRunId && (generated ? '概述生成于 ' + generated : '概述生成轮次未记录'),
      ].filter(Boolean).join(' · '),
      retryRunId,
      canRetry: Boolean(retryRunId) && status === 'failed',
    }
  })
})

// 将各工作簿的 sheets 组合成台账；填写说明不属于台账内容，统一过滤。
const allSheets = computed(() => {
  const list = []
  Object.entries(WORKBOOK_LABELS).forEach(([kind, label]) => {
    const workbook = workbooks.value[kind]
    if (!workbook?.sheets) return
    const changedSet = new Set([...(workbook.changes?.changed || []), ...(workbook.changes?.added || [])])
    workbook.sheets.forEach((sheet) => {
      if (sheet.name.includes('填写说明')) return
      const isTopology = kind === 'assets' && sheet.name === '系统拓扑图'
      // 合并模式下工作簿的 source_run_id 只是首个可用来源，挂到每个 Sheet 上会误导，故只在单轮模式显示。
      const sourceRound = !isMerged.value && workbook.source_run_id
        ? roundText(workbook.source_run_id, extractions.value.review_domain) : ''
      list.push({
        ...sheet,
        isTopology,
        images: (sheet.images || []).map(image => ({
          ...image,
          source_run_id: image.source_run_id || (!isMerged.value ? workbook.source_run_id : null),
        })),
        sourceType: kind,
        sourceTitle: label,
        sourceRoundText: sourceRound ? `数据来自 ${sourceRound}` : '',
        isChanged: changedSet.has(sheet.name),
      })
    })
  })
  return list
})

const visibleSheets = computed(() => allSheets.value.filter((sheet) => !sampleOnlySheets.value.has(sheetKey(sheet))))

const displaySheets = computed(() => {
  if (selectedCategory.value === 'all') return visibleSheets.value
  return visibleSheets.value.filter((s) => s.sourceType === selectedCategory.value)
})

watch(selectedCategory, () => {
  activeIdx.value = 0
})

// 隐藏工作表后页签数量可能变少，把选中位置收回到有效范围。
watch(() => displaySheets.value.length, (length) => {
  if (activeIdx.value > length - 1) activeIdx.value = Math.max(0, length - 1)
})

// 换轮次或换范围后某些工作簿可能不再返回，回落到全部表格，避免停在空分类。
watch(categoryOptions, (options) => {
  if (!options.some((option) => option.value === selectedCategory.value)) {
    selectedCategory.value = 'all'
  }
})

const currentSheet = computed(() => displaySheets.value[activeIdx.value] || null)
const isTopologySheet = computed(() => Boolean(currentSheet.value?.isTopology))
const expandableSheets = computed(() => displaySheets.value
  .map((sheet, idx) => ({ sheet, idx }))
  .filter(({ sheet }) => !sheet.isTopology))

watch([currentSheet, isTopologySheet], ([sheet, topology]) => {
  if (!sheet || topology) tableExpanded.value = false
})
const topologyImages = computed(() => (currentSheet.value?.images || []).filter(image => (
  sourceDomainFilter.value === 'all' || image.source_review_domain === sourceDomainFilter.value
)))

// 当前工作表所属工作簿的各来源（合并模式）：既用于来源域筛选，也用于陈旧提示。
const currentSheetSources = computed(() => {
  const kind = currentSheet.value?.sourceType
  return kind ? (workbooks.value[kind]?.sources || []) : []
})

// 「全部」+ 该工作簿实际出现的来源域；顺序固定按 B/M/S/S-OS，未知域排后。
const sourceDomainOptions = computed(() => {
  const domains = new Set()
  currentSheetSources.value.forEach((source) => { if (source.review_domain) domains.add(reviewDomainOf(source.review_domain)) })
  pageRows.value.forEach((row) => { if (row.source_review_domain) domains.add(reviewDomainOf(row.source_review_domain)) })
  const known = ['B', 'M', 'S', 'S-OS'].filter((domain) => domains.has(domain))
  const rest = [...domains].filter((domain) => !['B', 'M', 'S', 'S-OS'].includes(domain))
  return [{ value: 'all', label: '全部' }, ...[...known, ...rest].map((value) => ({ value, label: reviewDomainLabel(value) }))]
})

// 来源域筛选只在合并结果里出现（同名 Sheet 由多个来源域合并而来），且要真有多个域才值得出这一排按钮。
const showSourceDomainFilter = computed(() => isMerged.value
  && Boolean(currentSheet.value)
  && sourceDomainOptions.value.length > 2)

// 保留源列下标，以免隐藏原表自带的序号后把业务字段和值错配。
const dataColumns = computed(() => (currentSheet.value?.headers || [])
  .map((header, cIdx) => ({ header, cIdx }))
  .filter(({ header }) => String(header).replace(/\s/g, '') !== '序号'))

// 材料模板里用来做填表说明的【示例】行会被当成真实数据提取出来；它不属于交维内容，展示时直接屏蔽。
function isSampleRow(row) {
  if (row?.is_sample === true) return true
  return (row?.values || []).some((value) => {
    const text = isFormula(value) ? value.formula : value
    return typeof text === 'string' && /【示例】|模板示例/.test(text)
  })
}

function sheetKey(sheet) {
  return `${sheet?.sourceType || ''}\u0000${sheet?.name || ''}`
}

function hideSampleOnlySheet(sheet) {
  const key = sheetKey(sheet)
  if (!key || sampleOnlySheets.value.has(key)) return
  const selectedKey = sheetKey(currentSheet.value)
  const next = new Set(sampleOnlySheets.value)
  next.add(key)
  sampleOnlySheets.value = next
  // 后台隐藏前面的示例表会改变下标。保留当前表，也保留其筛选、页码与放大状态。
  const index = displaySheets.value.findIndex(item => sheetKey(item) === selectedKey)
  if (index >= 0) activeIdx.value = index
}

function displayCount(sheet) {
  return Math.max(0, Number(sheet.row_count || 0) - (sampleCounts.value[sheetKey(sheet)] || 0))
}

function checkSamples(sheet, result) {
  if (Number.isSafeInteger(result.sample_count)) {
    sampleCounts.value[sheetKey(sheet)] = result.sample_count
    return result.sample_count > 0 && result.sample_count === result.row_count
  }
  // 兼容旧接口。仅在拿到了未筛选的整张工作表时才判定为纯示例表。
  const rows = result.rows || []
  return rows.length && Number(result.total ?? rows.length) <= rows.length && rows.every(isSampleRow)
}

function resetSampleProbes() {
  sampleCounts.value = {}
  clearTimeout(probeTimer)
  probeTimer = null
  probeControllers.forEach((controller) => controller.abort())
  probeControllers = []
  if (sampleOnlySheets.value.size) sampleOnlySheets.value = new Set()
}

// 只探测行数很少的工作表：整表只有【示例】说明行时，页签直接不显示。
// 大表及探测失败的页签在选中时再判断。
async function probeSampleOnlySheets() {
  if (!props.systemId) return
  const scopeValue = extractionScope.value
  const targets = allSheets.value.filter((sheet) => {
    const count = Number(sheet.row_count)
    return count > 0 && count <= SAMPLE_PROBE_MAX_ROWS && sampleCounts.value[sheetKey(sheet)] == null
      && !sampleOnlySheets.value.has(sheetKey(sheet))
  })
  for (const sheet of targets) {
    const controller = new AbortController()
    probeControllers.push(controller)
    try {
      const result = await fetchExtractionRows(props.systemId, {
        ...scopeValue,
        workbook_type: sheet.sourceType,
        sheet_name: sheet.name,
        offset: 0,
        limit: SAMPLE_PROBE_MAX_ROWS,
        exclude_samples: true,
      }, controller.signal)
      if (controller.signal.aborted) return
      if (matchesSheet(result, sheet) && checkSamples(sheet, result)) hideSampleOnlySheet(sheet)
    } catch (_error) {
      if (controller.signal.aborted) return
    }
  }
}

const filteredRows = computed(() => sampleCounts.value[sheetKey(currentSheet.value)] == null
  ? pageRows.value.filter(row => !isSampleRow(row))
  : pageRows.value)

// 表格容器实测宽度决定列宽与行密度：窄屏/浏览器放大时收窄列、改用 mini 行高，
// 宽屏再恢复完整默认列宽。用容器宽度而不是 window.innerWidth，避免侧边栏折叠时判断失真。
const gridWrap = ref(null)
const gridWidth = ref(0)
let gridObserver = null

// 维持分页与换表时的最低高度，避免行数变化造成上下跳动。
const GRID_VISIBLE_ROWS = 15

const GRID_WIDTH_PRESETS = {
  compact: { url: 180, address: 132, key: 136, base: 88 },
  medium: { url: 200, address: 142, key: 144, base: 94 },
  regular: { url: 220, address: 150, key: 150, base: 100 },
}

const gridDensity = computed(() => {
  if (!gridWidth.value) return 'regular'
  if (gridWidth.value < 760) return 'compact'
  if (gridWidth.value < 1040) return 'medium'
  return 'regular'
})

const gridSize = computed(() => (gridDensity.value === 'compact' ? 'mini' : 'small'))
const gridHeight = computed(() => {
  const rowHeight = gridSize.value === 'mini' ? 36 : 40
  const headerHeight = gridSize.value === 'mini' ? 44 : 48
  return GRID_VISIBLE_ROWS * rowHeight + headerHeight
})
const gridWidths = computed(() => GRID_WIDTH_PRESETS[gridDensity.value])

function measureGridWidth() {
  const next = Math.round(gridWrap.value?.clientWidth || 0)
  if (next && next !== gridWidth.value) gridWidth.value = next
}

function bindGridObserver() {
  gridObserver?.disconnect()
  gridObserver = null
  if (!gridWrap.value) return
  if (typeof ResizeObserver !== 'undefined') {
    gridObserver = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect?.width || 0)
      if (next && next !== gridWidth.value) gridWidth.value = next
    })
    gridObserver.observe(gridWrap.value)
  }
  measureGridWidth()
}

function handleGridResize() {
  measureGridWidth()
}

// 切换系统/轮次/工作表时强制重建表格列，避免上一张表的拖拽宽度与列状态残留。
// 宽度断点也纳入 key：缩放或侧栏折叠跨档时重新套用该档默认列宽。
const gridKey = computed(() => [
  props.systemId,
  props.runId,
  props.reviewDomain,
  currentSheet.value ? sheetKey(currentSheet.value) : '',
  isMerged.value ? 'merged' : 'single',
  gridDensity.value,
].join('|'))

watch(currentSheet, async (sheet) => {
  if (!sheet) {
    gridObserver?.disconnect()
    gridObserver = null
    return
  }
  await nextTick()
  bindGridObserver()
})

// vxe-table 按 field 取值：把 values 数组摊平成 c{idx}，并预计算公式/空值标记，
// 这样列宽拖拽、溢出提示和后续复制拿到的都是单元格实际文本。
const gridRows = computed(() => filteredRows.value.map((row, index) => {
  const flat = { display_index: page.value * PAGE_SIZE + index + 1 }
  for (const { cIdx } of dataColumns.value) {
    const value = row.values?.[cIdx]
    flat[`c${cIdx}`] = cellText(value)
    flat[`f${cIdx}`] = isFormula(value)
    flat[`e${cIdx}`] = !isFormula(value) && !hasCellValue(value)
  }
  return flat
}))

// 公式展示为公式文本（不当作有效值），其余沿用表格单元格的显示规则。
function cellText(value) {
  if (isFormula(value)) return String(value.formula || '')
  if (!hasCellValue(value)) return ''
  return renderCell(value)
}

// URL 往往很长，单独给更宽的初始列；关键实体、地址列次之，其余列保持统一最小宽度。
// 列宽只是默认值，用户仍可拖拽调整。
function isUrlColumn(header) {
  return /URL|URI|链接/i.test(String(header || ''))
}

function gridColumnWidth(header, idx) {
  const widths = gridWidths.value
  if (isUrlColumn(header)) return widths.url
  if (isAddressColumn(header)) return widths.address
  if (isKeyColumn(header, idx)) return widths.key
  return widths.base
}

const emptyRowHint = computed(() => {
  // 这一页取到了记录却一条都不剩，说明整页都是被屏蔽的示例行。
  if (pageRows.value.length) return '当前工作表只有【示例】填表说明行，已在前端屏蔽'
  if (searchQuery.value) return '请尝试清除或更改搜索关键字'
  if (sourceDomainFilter.value !== 'all') return '当前工作表没有来自该来源域的记录'
  return '当前工作表暂无数据行'
})

const emptyRowTitle = computed(() => {
  if (pageRows.value.length) return '示例行已屏蔽'
  return searchQuery.value ? '未找到匹配记录' : '暂无记录'
})

// 聚合元信息、分页和概述是独立请求，期间可能有新一轮完成。
function matchesSnapshot(result) {
  const snapshot = extractions.value
  if (!snapshot || !result) return false
  if (result.system_id != null && String(result.system_id) !== String(props.systemId)) return false
  if (result.review_domain && result.review_domain !== snapshot.review_domain) return false
  if (result.review_run_id != null && result.review_run_id !== snapshot.review_run_id) return false
  if (Array.isArray(result.source_runs)) {
    return result.source_runs.length === sourceRuns.value.length && result.source_runs.every(run =>
      sourceRunMap.value[run.review_run_id]?.review_domain === run.review_domain)
  }
  return true
}

function matchesSheet(result, sheet) {
  return matchesSnapshot(result)
    && (!result.workbook_type || result.workbook_type === sheet.sourceType)
    && (!result.sheet_name || result.sheet_name === sheet.name)
    && (!result.headers || JSON.stringify(result.headers) === JSON.stringify(sheet.headers))
}

function retryRows() {
  if (staleSheet.value) loadData(true, sheetKey(currentSheet.value))
  else loadRows()
}

async function loadRows() {
  rowsController?.abort()
  const controller = new AbortController()
  rowsController = controller
  pageRows.value = []
  staleSheet.value = false
  rowError.value = ''
  const sheet = currentSheet.value
  if (loading.value || !sheet || sheet.isTopology || !props.systemId) {
    totalRows.value = 0
    rowLoading.value = false
    return
  }
  rowLoading.value = true
  try {
    const result = await fetchExtractionRows(props.systemId, {
      ...extractionScope.value,
      workbook_type: sheet.sourceType, sheet_name: sheet.name,
      offset: page.value * PAGE_SIZE, limit: PAGE_SIZE, q: appliedSearch.value,
      exclude_sequence_from_search: appliedSearch.value ? true : undefined,
      source_review_domain: sourceDomainFilter.value,
      // 合并模式仍需服务端核对行的来源域，防止历史错标记录混入筛选结果。
      exclude_samples: true, include_source: isMerged.value,
    }, controller.signal)
    if (controller.signal.aborted || rowsController !== controller) return
    if (!matchesSheet(result, sheet)) {
      staleSheet.value = true
      rowError.value = '工作表版本已变化，请重试以更新台账。'
      return
    }
    const onlySamples = checkSamples(sheet, result)
    if (onlySamples && !appliedSearch.value && sourceDomainFilter.value === 'all' && page.value === 0) {
      hideSampleOnlySheet(sheet)
      return
    }
    totalRows.value = result.total
    if (page.value > 0 && page.value * PAGE_SIZE >= totalRows.value) {
      page.value = Math.max(0, Math.ceil(totalRows.value / PAGE_SIZE) - 1)
      return
    }
    pageRows.value = result.rows || []
  } catch (err) {
    if (!controller.signal.aborted) {
      staleSheet.value = err.response?.data?.detail?.code === 'EXTRACTION_SHEET_NOT_FOUND'
      rowError.value = readError(err, '读取工作表失败。')
    }
  } finally {
    if (rowsController === controller) rowLoading.value = false
  }
}

watch([currentSheet, page, sourceDomainFilter, appliedSearch], ([sheet, , domain, query], [previousSheet, , previousDomain, previousQuery]) => {
  const sheetChanged = sheetKey(sheet) !== sheetKey(previousSheet)
  // 搜索防抖尚未结束时切表或切域，直接使用新关键词，不能先发旧条件请求。
  const scopeChanged = sheetChanged || domain !== previousDomain
  if (scopeChanged) clearTimeout(searchTimer)
  const applySearch = scopeChanged && searchQuery.value.trim() !== query
  const resetDomain = sheetChanged && domain !== 'all'
  const resetPage = page.value !== 0 && (scopeChanged || query !== previousQuery)
  if (scopeChanged || query !== previousQuery) totalRows.value = 0
  if (applySearch) appliedSearch.value = searchQuery.value.trim()
  if (resetDomain) sourceDomainFilter.value = 'all'
  if (resetPage) page.value = 0
  if (!applySearch && !resetDomain && !resetPage) loadRows()
})
watch(searchQuery, () => {
  rowsController?.abort()
  rowLoading.value = true
  pageRows.value = []
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    const query = searchQuery.value.trim()
    if (query === appliedSearch.value) loadRows()
    else appliedSearch.value = query
  }, 300)
})

// 将包含换行或括号说明的长表头拆分为主标题与副标题，避免列宽被长说明撑开。
function splitHeader(raw) {
  const text = String(raw || '').trim()
  if (!text) return { title: '—', sub: '' }
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  if (lines.length > 1) {
    return { title: lines[0], sub: lines.slice(1).join(' ') }
  }
  const match = text.match(/^(.+?)\s*([（(][^）)]+[）)])$/)
  if (match && match[1].length >= 2) {
    return { title: match[1].trim(), sub: match[2].trim() }
  }
  return { title: text, sub: '' }
}

// 关键实体列（主机名、各类名称、模块名、用户名、网段）加粗突出，作为扫读锚点。
// 序号只是行序不承载信息，明确排除；其余工作表首列通常也是该表的实体标识，作为兜底。
function isKeyColumn(header, idx) {
  const h = String(header || '')
  if (/^(序号|编号)$/.test(h.trim())) return false
  if (/主机名|名称|模块名|用户名|帐号名|IP网段/.test(h)) return true
  return idx === 0
}

// IP、VIP、URL、网段等地址列以浅底胶囊等宽样式突出。
function isAddressColumn(header) {
  const h = String(header || '')
  return /\bIP\b|IPV4|VIP|URL|网段|映射地址/i.test(h)
}

function isCodeLike(header) {
  return /IP|URL|地址|端口|UUID|MDCN|ID|CPU|内存|磁盘|版本|编号|序号|目录|路径|命令|vg|lv/i.test(header)
}

function cellClass(header, idx) {
  const classes = ['cursor-pointer']
  if (isKeyColumn(header, idx)) {
    classes.push('font-semibold text-slate-900')
  } else {
    classes.push('text-slate-700')
  }
  if (isCodeLike(header) && !isAddressColumn(header)) {
    classes.push('font-mono text-xs')
  }
  return classes.join(' ')
}

// 合并后缺列补 null，一律按「空」渲染，不要把 null 字样显示出来。
function hasCellValue(val) {
  return val !== null && val !== undefined && val !== ''
}

function isFormula(val) {
  return typeof val === 'object' && val !== null && Boolean(val.formula)
}

function renderCell(val) {
  if (typeof val === 'boolean') return val ? '是' : '否'
  return String(val)
}

function formatChangesTooltip(changes) {
  if (!changes || changes.status !== 'changed') return ''
  const parts = []
  if (changes.added?.length) parts.push(`新增工作表: ${changes.added.join('、')}`)
  if (changes.changed?.length) parts.push(`变更工作表: ${changes.changed.join('、')}`)
  if (changes.removed?.length) parts.push(`移除工作表: ${changes.removed.join('、')}`)
  return parts.join('\n')
}

function workbookStatusText(status) {
  const map = {
    ready: '已解析',
    inherited: '沿用历史',
    stale: '材料已陈旧',
    missing: '未提交',
    failed: '解析失败',
    ambiguous: '路径冲突',
  }
  return map[status] || status || '未知'
}

function workbookStatusVariant(status) {
  if (status === 'ready') return 'ok'
  if (status === 'inherited') return 'info'
  if (status === 'stale') return 'warn'
  if (status === 'failed' || status === 'ambiguous') return 'bad'
  return 'neutral'
}

function summaryStatusText(status, text = '') {
  // unavailable 既可能是“材料不足”（带说明正文），也可能是历史轮次尚未回填（无正文），
  // 两者共用状态，按有无正文区分文案，避免把待补数据误报成材料不足。
  if (status === 'unavailable') return text ? '材料不足' : '暂未生成'
  const map = {
    ready: '已生成',
    pending: '排队中',
    generating: '生成中',
    failed: '生成失败',
  }
  return map[status] || status || '未就绪'
}

function summaryStatusVariant(status) {
  if (status === 'ready') return 'ok'
  if (status === 'pending' || status === 'generating') return 'info'
  if (status === 'failed') return 'bad'
  return 'neutral'
}

function toggleHeaderView() {
  if (loading.value) return
  headerView.value = headerView.value === 'current' ? 'original' : 'current'
  page.value = 0
  loadData(true, sheetKey(currentSheet.value))
}

async function loadData(resetPoll = true, selectedSheetKey = null) {
  dataController?.abort()
  summaryError.value = ''
  summaryStale.value = false
  pollingSummary.value = false
  retryingRunId.value = null
  sourcesOpen.value = false
  downloadingSource.value = ''
  sourceError.value = ''
  hideSourceTip()
  downloadError.value = ''
  downloadingXlsx.value = false
  rowsController?.abort()
  pageRows.value = []
  clearTimeout(pollTimer)
  if (!props.systemId) {
    loading.value = false
    return
  }
  // 换轮次/范围后重新判断哪些工作表只有示例行，避免沿用上一轮的结论。
  resetSampleProbes()
  const controller = new AbortController()
  dataController = controller
  if (resetPoll) {
    pollCount = 0
    probeCount = 0
    loading.value = true
  }
  error.value = ''
  try {
    const res = await fetchExtractionMetadata(props.systemId, extractionScope.value, controller.signal)
    if (controller.signal.aborted) return
    if ((res.system_id != null && String(res.system_id) !== String(props.systemId))
      || (props.runId && res.review_run_id != null && String(res.review_run_id) !== String(props.runId))) {
      error.value = '台账范围已变化，请重试。'
      tableExpanded.value = false
      return
    }
    extractions.value = res
    if (selectedSheetKey) {
      const index = displaySheets.value.findIndex((sheet) => sheetKey(sheet) === selectedSheetKey)
      if (index >= 0) activeIdx.value = index
    }
    // 稍后再探测示例表，先让当前工作表的数据请求拿到队列，避免首屏被探测请求拖慢。
    clearTimeout(probeTimer)
    probeTimer = setTimeout(probeSampleOnlySheets, 1200)
    schedulePoll()
  } catch (err) {
    if (!controller.signal.aborted) {
      tableExpanded.value = false
      error.value = readError(err, '读取标准清单提取数据失败。')
    }
  } finally {
    if (resetPoll && dataController === controller) {
      loading.value = false
    }
  }
}

async function pollSummary() {
  const systemId = props.systemId
  const controller = dataController
  if (!systemId || !controller || controller.signal.aborted || pollingSummary.value) return
  clearTimeout(pollTimer)
  pollingSummary.value = true
  try {
    // 聚合模式同样只取轻量的 assets-summary，参数与 metadata 保持同一范围。
    const result = await fetchAssetSummary(systemId, scopeParams({ reviewDomain: props.reviewDomain, runId: props.runId }), controller.signal)
    if (controller.signal.aborted || dataController !== controller) return
    if (!matchesSnapshot(result)) {
      summaryStale.value = true
      summaryError.value = '概述轮次已变化，请刷新台账。'
      return
    }
    extractions.value.summary = result.summary
    summaryError.value = ''
  } catch (err) {
    if (!controller.signal.aborted) summaryError.value = readError(err, '读取概述状态失败。')
  } finally {
    if (!controller.signal.aborted && dataController === controller) {
      pollingSummary.value = false
      schedulePoll()
    }
  }
}

// 历史轮次由后台按批回填接口清单概述：assets 行可能还不存在，summary 也可能为空；
// 序列化会把“尚未生成”表达成无正文的 unavailable，同样值得继续探测。
// 只在接口清单有数据、资产表缺失/解析失败时探测，避免对正常系统发无意义请求。
function summaryAwaitingBackfill() {
  const wb = workbooks.value
  if (!wb.interfaces?.sheets?.length) return false
  if (wb.assets && !['missing', 'failed', 'ambiguous'].includes(wb.assets.status)) return false
  const summary = assetSummary.value
  if (!isMerged.value) return !summary || (summary.status === 'unavailable' && !summary.text)
  const sections = summary?.domain_summaries || []
  return (wb.interfaces.sources || []).some((source) => {
    if (!['ready', 'inherited'].includes(source.status)) return false
    const entry = sections.find((item) => item.review_domain === source.review_domain)
    return !entry || (entry.status === 'unavailable' && !entry.text)
  })
}

function schedulePoll() {
  clearTimeout(pollTimer)
  if (summaryStale.value) return
  const status = assetSummary.value?.status
  if (status === 'pending' || status === 'generating') {
    if (pollCount < MAX_POLLS) {
      pollCount += 1
      pollTimer = setTimeout(() => {
        pollSummary()
      }, 4000)
    }
    return
  }
  // 有正文的 unavailable 是最终结论（材料不足），不再探测。
  if (summaryAwaitingBackfill() && probeCount < MAX_PROBES) {
    probeCount += 1
    pollTimer = setTimeout(() => {
      pollSummary()
    }, PROBE_INTERVAL_MS)
  }
}

function sourceRoundText(source) {
  return roundText(source.runId, source.domain) || reviewDomainLabel(source.domain)
}

async function downloadSource(source) {
  const signal = dataController?.signal
  if (!props.systemId || !signal || signal.aborted || downloadingSource.value) return
  downloadingSource.value = source.key
  sourceError.value = ''
  try {
    const { blob, filename } = await downloadSourceWorkbook(props.systemId, source.runId, source.kind, signal)
    if (!signal.aborted) saveBlob(blob, filename)
  } catch (err) {
    if (signal.aborted) return
    const message = await readBlobError(err, '源工作簿下载失败。')
    if (!signal.aborted) sourceError.value = message
  } finally {
    if (!signal.aborted) downloadingSource.value = ''
  }
}

async function downloadXlsx() {
  const signal = dataController?.signal
  if (!props.systemId || !signal || signal.aborted || downloadingXlsx.value) return
  downloadingXlsx.value = true
  downloadError.value = ''
  try {
    const { blob, filename } = await downloadSystemExtractionsXlsx(props.systemId, scope.value, signal)
    if (!signal.aborted) saveBlob(blob, filename)
  } catch (err) {
    // 下载失败只提示本行，避免整页被错误卡片替换掉。
    if (signal.aborted) return
    const message = await readBlobError(err, '提取信息表下载失败。')
    if (!signal.aborted) downloadError.value = message
  } finally {
    if (!signal.aborted) downloadingXlsx.value = false
  }
}

// 重试按来源轮次逐个发起：合并模式的每个概述分段传自己的 review_run_id，
// 单轮模式不带参数，回落到当前查看的轮次。
async function handleRetrySummary(retryRunId = null) {
  const targetRunId = Number(retryRunId) || props.runId || extractions.value?.review_run_id
  if (!props.systemId || !targetRunId || retryingRunId.value !== null || pollingSummary.value) return
  const controller = dataController
  clearTimeout(pollTimer)
  retryingRunId.value = targetRunId
  try {
    await retryAssetSummary(props.systemId, targetRunId)
    if (controller?.signal.aborted || dataController !== controller) return
    const section = summarySections.value.find((item) => Number(item.retryRunId) === Number(targetRunId))
    const entry = assetSummary.value?.domain_summaries?.find((item) => reviewDomainOf(item.review_domain) === section?.reviewDomain)
    if (entry) entry.status = 'pending'
    else if (assetSummary.value) assetSummary.value.status = 'pending'
    pollCount = 0
    probeCount = 0
    await pollSummary()
  } catch (err) {
    if (!controller?.signal.aborted && dataController === controller) {
      summaryError.value = readError(err, '重试生成概述失败。')
      schedulePoll()
    }
  } finally {
    if (dataController === controller) retryingRunId.value = null
  }
}

watch(
  () => [props.systemId, props.runId, props.reviewDomain, props.refreshKey],
  () => {
    rowsController?.abort()
    extractions.value = null
    activeIdx.value = 0
    headerView.value = 'current'
    page.value = 0
    clearTimeout(searchTimer)
    searchQuery.value = ''
    appliedSearch.value = ''
    sourceDomainFilter.value = 'all'
    tableExpanded.value = false
    ledgerOpen.value = false
    loadData()
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('resize', handleGridResize)
})

onBeforeUnmount(() => {
  clearTimeout(pollTimer)
  clearTimeout(searchTimer)
  dataController?.abort()
  rowsController?.abort()
  clearTimeout(probeTimer)
  probeControllers.forEach((controller) => controller.abort())
  gridObserver?.disconnect()
  gridObserver = null
  window.removeEventListener('resize', handleGridResize)
})
</script>
