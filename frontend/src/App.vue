<template>
  <div class="relative flex h-dvh overflow-hidden bg-[color:var(--color-canvas)]">
    <a class="skip-link" href="#workspace" @click.prevent="workspace?.focus()">跳到主内容</a>
    <SideNav
      :groups="navGroups"
      :active="registerPage ? 'systems' : activeNav"
      :open="navOpen"
      :collapsed="sidebarCollapsed"
      @select="handleNav"
      @close="navOpen = false"
      @toggle-collapse="toggleSidebarCollapsed"
      @go-home="handleNav('overview')"
    >
      <template #footer="{ collapsed }">
        <Button variant="ghost"
          type="button"
          class="nav-item relative mb-2 min-h-10 w-full text-left"
          :class="collapsed ? 'justify-center px-0' : 'justify-start gap-3'"
          :data-active="activeNav === 'settings'"
          :aria-current="activeNav === 'settings' ? 'page' : undefined"
          :aria-label="collapsed ? '系统设置' : undefined"
          :title="collapsed ? '系统设置' : undefined"
          @click="handleNav('settings')"
        >
          <Settings aria-hidden="true" :size="17" class="shrink-0" />
          <span v-if="!collapsed">系统设置</span>
        </Button>
      </template>
    </SideNav>

    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <TopBar
        :wide="wideWorkspace"
        :breadcrumbs="breadcrumbs"
        :nav-open="navOpen"
        :can-go-back="canGoBack"
        :loading="systemsLoading"
        :username="username"
        @toggle-nav="navOpen = !navOpen"
        @go-back="goBack"
        @crumb-click="handleCrumbClick"
        @open-palette="paletteOpen = true"
        @upload="openUpload('new')"
        @refresh="refreshAll"
        @notify="showToast"
        @change-password="toast = null; emit('change-password')"
        @logout="emit('logout')"
      />

      <!-- 上传弹窗关闭后的状态条：进行中显示进度，待确认沿用弹窗内的琥珀色调与图标。 -->
      <div
        v-if="!uploadOpen && (reviewSubmitting || uploadConfirmation)"
        class="mx-4 mt-3 flex flex-col gap-2.5 rounded-[var(--radius-ctl)] border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between lg:mx-7"
        :class="uploadAwaitingConfirmation ? 'border-amber-200/80 bg-amber-50/70' : 'border-blue-200 bg-blue-50/70'"
        role="status"
      >
        <div class="flex min-w-0 items-start gap-2.5">
          <span
            class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
            :class="uploadAwaitingConfirmation ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'"
          >
            <FileWarning v-if="uploadAwaitingConfirmation" :size="13" />
            <LoaderCircle v-else :size="13" class="animate-spin" />
          </span>
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold" :class="uploadAwaitingConfirmation ? 'text-amber-900' : 'text-blue-900'">
              {{ uploadAwaitingConfirmation ? `${uploadConfirmation.fileName} · ${uploadConfirmation.canContinue ? '待确认' : '需重新上传'}` : `${uploadFileName} · ${uploadProgress}%` }}
            </p>
            <p v-if="uploadAwaitingConfirmation" class="text-xs leading-5 text-amber-800/80">
              含 {{ uploadConfirmation.legacyOfficeFiles.length }} 个旧版 Office 文件。{{ uploadConfirmation.canContinue ? '确认后才创建审核任务。' : '跳过后没有可预审的材料。' }}
            </p>
            <p v-else class="truncate text-xs text-blue-800/80">
              {{ uploadError || uploadStatus }}
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" class="w-full sm:w-auto" @click="uploadOpen = true">
          {{ uploadAwaitingConfirmation && uploadConfirmation.canContinue ? '去确认' : '查看上传' }}
        </Button>
      </div>

      <main id="workspace" ref="workspace" tabindex="-1" class="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div
          class="mx-auto w-full min-w-0 px-3 py-4 sm:px-4 sm:py-5 lg:px-6 lg:py-6"
          :class="{ 'flex min-h-full flex-col': tablePage, 'max-w-[1680px]': !wideWorkspace }"
        >
          <div
            ref="workspacePage"
            :key="workspaceKey"
            class="flex min-w-0 flex-col gap-4"
            :class="{ 'flex-auto': tablePage }"
          >
            <!-- 审核工作台 -->
            <template v-if="activeNav === 'overview'">
              <OverviewView
                :systems="systems"
                :lists="workbenchLists"
                :group="workbench.currentGroup.value"
                @choose="workbench.choose"
                :active-tasks="activeReviewTasks"
                :recent-tasks="recentReviewTasks"
                :active-error="activeReviewTasksError"
                :recent-error="recentReviewTasksError"
                :terminal-error="terminalReviewError"
                :active-loading="activeReviewTasksLoading"
                :recent-loading="recentReviewTasksLoading"
                :systems-error="systemsError"
                @refresh-systems="loadSystems()"
                :systems-loading="systemsLoading"
                @go="handleNav"
                @turn="workbench.turn"
                @visit="visitWorkbench"
                @drill-systems="drillToSystems"
                @view-task-report="openWorkbenchReport"
                @refresh-tasks="refreshTaskLists"
              />
            </template>

            <!-- 两个登记簿视图共用页头，独立保留筛选、分页和详情返回定位。 -->
            <SystemRegister v-else-if="registerPage" :view="activeNav" @select="handleNav">
              <template #systems>
                <SystemsView
                  :systems="systems"
                  :state="registerState"
                  :rows="registerRows"
                  :ordered="registerOrder"
                  :loading="systemsLoading"
                  :error="systemsError"
                  :restore-target="registerTarget"
                  @change="changeRegister"
                  @restored="registerTarget = null"
                  @refresh="loadSystems()"
                  @open-system="openSystem($event, registerOrder)"
                  @quick-view="openQuickDrawer($event, registerOrder)"
                  @open-rectification="openSystemRectification($event, registerOrder)"
                  @upload="openUpload('new')"
                />
              </template>
              <template #milestones>
                <DomainReviewMatrix
                  :systems="systems"
                  :loading="systemsLoading"
                  :error="systemsError"
                  :navigation="milestoneNavigation"
                  @open-system="enterSystem($event.id, $event)"
                  @quick-view="openQuickDrawer($event.system, $event.ordered)"
                  @refresh="loadSystems()"
                />
              </template>
            </SystemRegister>

            <!-- 审核任务 -->
            <template v-else-if="activeNav === 'tasks'">
              <div>
                <h1 class="page-title">审核任务</h1>
                <p class="mt-1 text-sm text-[color:var(--color-muted)]">后台审核任务的排队与完成情况。</p>
              </div>
              <TasksView
                v-model:terminal-filter="taskFilter"
                :active-tasks="activeReviewTasks"
                :recent-tasks="recentReviewTasks"
                :active-error="activeReviewTasksError"
                :recent-error="recentReviewTasksError"
                :terminal-error="terminalReviewError"
                :active-loading="activeReviewTasksLoading"
                :recent-loading="recentReviewTasksLoading"
                @refresh="refreshTaskLists"
                @view-rectification="viewTaskReport($event, 'rectification')"
                @view-report="viewTaskReport"
                @view-contacts="viewTaskContacts"
                @resubmit="resubmitTask"
              />
            </template>

            <!-- 负责人列表 -->
            <template v-else-if="activeNav === 'contacts_book'">
              <div>
                <h1 class="page-title">负责人列表</h1>
                <p class="mt-1 text-sm text-[color:var(--color-muted)]">统一维护联系方式，核对历史记录并查看关联的系统。</p>
              </div>
              <AddressBookView
                @open-system="enterSystem($event, { tab: 'contacts' })"
                @notify="showToast"
              />
            </template>

            <!-- 纳管工作量 -->
            <WorkloadView v-else-if="activeNav === 'workload'" />

            <SettingsView
              v-else-if="activeNav === 'settings'"
              :viewer="appProps.username !== 'admin'"
              :group-key="settingsGroup"
              @select-group="selectSettingsGroup"
              @dirty="settingsDirty = $event"
              @pending="settingsPending = $event"
            />

            <!-- 系统详情 -->
            <template v-else>
              <template v-if="selectedSystem">
                <SystemHeader
                  :resolving="resolvingHistory"
                  :unavailable="resolvingHistory || !!detailError"
                  :system="selectedSystem"
                  :run="isAggregate ? null : selectedRun"
                  :incremental="Boolean(report?.incremental_review)"
                  :runs="runs"
                  :aggregate="isAggregate"
                  :scope="reviewScope"
                  :summary="reviewSummary"
                  :busy="reviewSubmitting || forcePassSubmitting || forcePassConfirming || !!pendingDecision || !!detailError || runsLoading || !!systemsError"
                  :save-alias="saveAlias"
                  :source-label="NAV_LABELS[sourceNav]"
                  :position="position"
                  @step="stepSystem"
                  @back="goBack"
                  @manual-pass="beginForcePass"
                  @full-review="openUpload('full', uploadDomainForActions)"
                  @recheck="openUpload('recheck', uploadDomainForActions)"
                />

                <ReviewScopeBar
                  v-if="scopeBarVisible && !detailError && !resolvingHistory"
                  :scope="reviewScope"
                  :options="reviewScopeOptions"
                  :aggregate="isAggregate"
                  :round-label="singleRoundLabel"
                  :loading="reviewSummaryLoading"
                  @select="changeReviewScope"
                  @aggregate="showAggregate"
                />

                <Alert v-if="systemsError || detailError" variant="destructive" class="flex flex-wrap items-center justify-between gap-3">
                  <span class="min-w-0 flex-1">{{ systemsError || detailError }}</span>
                  <Button type="button" variant="outline" size="sm" :disabled="systemsLoading || runsLoading" @click="refreshAll">重新加载系统</Button>
                  <Button v-if="missingRound" type="button" variant="outline" size="sm" :disabled="systemsLoading || runsLoading" @click="stepSystem(systemId)">查看最新结果</Button>
                </Alert>
                <Alert v-if="pendingDecision && !resolvingHistory && !detailError" variant="info" class="flex flex-wrap items-center justify-between gap-3" role="status">
                  <span>{{ pendingDecision.name }} 人工确认已生效，{{ forcePassSubmitting ? '正在刷新审核结果…' : '最新结果尚未加载，请刷新查看。' }}</span>
                  <Button type="button" variant="outline" :disabled="forcePassSubmitting" @click="refreshCommittedDecision(pendingDecision)">刷新审核结果</Button>
                </Alert>

                <Alert v-if="forcePassConfirming" variant="warning" role="group" aria-label="人工确认" class="block">
                  <p class="text-sm font-semibold text-amber-900">确认将 {{ forcePassTarget?.name }} · {{ reviewDomainLabel(forcePassTarget?.domain) }} · 第 {{ forcePassTarget?.runNo }} 轮人工确认为通过？</p>
                  <p class="mt-1 text-sm leading-6 text-amber-800/90">仅该材料域会追加一轮「人工确认通过」，检查项分数保留该域上一轮结果，并向已启用通知的负责人发送审核邮件。</p>
                  <label v-if="!forcePassStale" class="mt-3 block max-w-2xl text-sm">
                    <span class="font-medium">确认说明</span>
                    <Textarea
                      v-model="forcePassReason" class="mt-1 resize-y" rows="2"
                      aria-label="确认说明" aria-describedby="manual-reason-help" required maxlength="500"
                      placeholder="说明核对了哪些依据，以及本次人工通过的原因" :disabled="forcePassSubmitting"
                    />
                    <span id="manual-reason-help" class="text-xs text-[color:var(--color-muted)]">仅供平台管理员核对，最多 500 字。请勿填写口令等敏感信息。</span>
                  </label>
                  <p v-if="forcePassError" role="alert" class="mt-2 text-sm text-[color:var(--color-bad)]">{{ forcePassError }}</p>
                  <div class="mt-3 flex flex-wrap gap-2">
                    <Button v-if="forcePassStale" type="button" :disabled="forcePassSubmitting" @click="reloadDecision">刷新审核结果</Button>
                    <Button v-else type="button" :disabled="forcePassSubmitting || !forcePassReason.trim()" @click="confirmForcePass">
                      {{ forcePassSubmitting ? '确认中…' : '确认通过并通知负责人' }}
                    </Button>
                    <Button type="button" variant="outline" :disabled="forcePassSubmitting" @click="cancelForcePass">取消</Button>
                  </div>
                </Alert>

                <RoundStrip
                  v-if="!detailError && !resolvingHistory"
                  :rounds="visibleRuns"
                  :active-id="isAggregate ? null : runId"
                  :loading="runsLoading"
                  @select="openRound"
                />

                <Card v-if="!detailError && !resolvingHistory" class="gap-0 py-0">
                  <Tabs
                    :model-value="activeTab"
                    activation-mode="manual"
                    class="min-w-0 gap-0"
                    @update:model-value="activateWorkspaceTab"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-3 py-2">
                      <div ref="tabScroll" class="min-w-0 flex-1 overflow-x-auto">
                        <TabsList aria-label="系统工作区" class="bg-transparent">
                          <TabsTrigger v-for="tab in tabs" :key="tab.key" :value="tab.key"
                            class="shrink-0 px-2.5 font-semibold text-muted-foreground hover:bg-muted data-active:bg-accent data-active:text-accent-foreground sm:px-3">
                            <component :is="tab.icon" aria-hidden="true" />
                            {{ tab.label }}
                            <Badge v-if="tab.key === 'rectification' && rectificationCount" variant="bad" class="num">{{ rectificationCount }}</Badge>
                          </TabsTrigger>
                        </TabsList>
                      </div>
                      <!-- 报告导出是按轮次生成的：聚合视图没有可导出的单轮报告，先让用户选一轮 -->
                      <ReportMenu
                        v-if="activeTab === 'report'"
                        class="shrink-0"
                        :class="(isAggregate || !runId) && 'max-sm:hidden'"
                        :disabled="!downloadContext"
                        :title="isAggregate ? '报告按轮次导出，请在「审核历史」里点选一轮后再下载' : ''"
                        :downloading="downloading"
                        :context-key="runId || ''"
                        @download="downloadReport"
                      />
                    </div>
                    <TabsContent :key="activeTab" :value="activeTab" data-system-panel class="min-w-0">
                      <Alert v-if="downloadError" variant="destructive">{{ downloadError }}</Alert>
                      <Alert v-if="reportError && !isAggregate && reportTab" variant="destructive" class="flex flex-wrap items-center justify-between gap-3">
                        {{ reportError }}
                        <Button type="button" variant="outline" size="sm" @click="ensureSelectedReport">重新加载报告</Button>
                      </Alert>

                      <!-- 聚合视图有自己的骨架屏，这里的轮次报告骨架只在单轮模式下用 -->
                      <div v-else-if="panelLoading" class="space-y-3 p-3 sm:p-5">
                        <Skeleton v-for="n in 4" :key="n" class="h-16" />
                      </div>
                      <template v-else>
                        <div :key="`${activeTab}-${reviewMode}`" data-panel-body class="min-w-0 p-3 sm:p-5" :class="reportLoading && !isAggregate && activeTab !== 'dossier' && 'opacity-60'">
                          <AggregateReportView
                            v-if="activeTab === 'report' && isAggregate"
                            :scope="reviewScope"
                            :summary="reviewSummary"
                            :items="reviewItems"
                            :items-total="reviewItemsTotal"
                            :items-limit="reviewItemsLimit"
                            :items-status="reviewItemsStatus"
                            :items-loading="reviewItemsLoading"
                            :items-error="reviewItemsError"
                            :loading="reviewSummaryLoading"
                            :error="reviewSummaryError"
                            :page-index="reviewPageIndex"
                            :rounds="runs"
                            @open-item="openEvidence"
                            @open-fields="openFields"
                            @open-run="openRound"
                            @change-status="changeReviewItemStatus"
                            @change-page="changeReviewPage"
                            @refresh="refreshAll"
                          />
                          <ReportView
                            v-else-if="activeTab === 'report'"
                            :key="runId"
                            :report="report"
                            :run="selectedRun"
                            :run-id="runId"
                            :rounds="runs"
                            :system="selectedSystem"
                            :focus-item="reportFocusItem"
                            @open-item="openEvidence"
                            @open-fields="openFields"
                          />
                          <ExtractedView
                            v-else-if="activeTab === 'extracted'"
                            :system-id="systemId"
                            :run-id="isAggregate ? null : runId"
                            :review-domain="panelReviewDomain"
                            :review-domains="selectedSystem?.review_domains || []"
                            :rounds="runs"
                            :refresh-key="dataEpoch"
                          />
                          <MonitorCommandsView
                            v-else-if="activeTab === 'monitor'"
                            :system="selectedSystem"
                            :system-id="systemId"
                            :run-id="isAggregate ? null : runId"
                            :review-domain="panelReviewDomain"
                            :rounds="runs"
                            :refresh-key="dataEpoch"
                          />
                          <template v-else-if="activeTab === 'rectification'">
                            <RectificationDomains
                              v-if="isAggregate"
                              :system="selectedSystem"
                              :runs="runs"
                              @open-run="openRound"
                            />
                            <RectificationView
                              v-else
                              :system="selectedSystem"
                              :run="selectedRun"
                              :is-latest="selectedRunIsDomainLatest"
                              :report="report"
                              :run-id="runId"
                              :can-recheck="canRecheckSelectedRun"
                              @open-item="openEvidence"
                              @open-fields="openFields"
                              @recheck="openUpload('recheck', uploadDomainForActions, selectedSystem?.display_name || selectedSystem?.system_name || '')"
                            />
                          </template>
                          <DossierView
                            v-else-if="activeTab === 'dossier'"
                            :system="selectedSystem"
                            :runs="runs"
                            :aggregate="isAggregate"
                            :run-id="runId"
                            :scope="reviewScope"
                            @open-item="openEvidence"
                            @open-extracted="openDossierTab('extracted', $event)"
                            @open-rectification="openDossierTab('rectification', $event)"
                            @refresh="refreshAll"
                          />
                          <ContactsView
                            v-else-if="activeTab === 'contacts'"
                            :key="systemId"
                            :items="contactItems"
                            :loading="contactsLoading"
                            :draft="contactDraft"
                            :load-error="contactError"
                            :save-error="contactSaveError"
                            :save-contacts="saveContactsHandler"
                            :restore-legacy="restoreLegacyContacts"
                            @edit="editContacts"
                            @discard="discardContacts"
                            @reload="loadContactsTab"
                          />
                          <MilestoneView
                            v-else-if="activeTab === 'progress'"
                            :system="selectedSystem"
                            :runs="runs"
                            @refresh="loadSystems({ withDetail: true })"
                            :system-id="systemId"
                            :system-name="selectedSystem?.display_name || selectedSystem?.system_name || ''"
                            :review-domain="panelReviewDomain"
                            :refresh-key="dataEpoch"
                            @open-run="openMilestoneRun"
                          />
                        </div>
                      </template>
                    </TabsContent>
                  </Tabs>
                </Card>
              </template>

              <Card v-else class="items-center gap-0 p-10 text-center">
                <p class="text-sm font-semibold text-[color:var(--color-ink)]">还没有可查看的系统</p>
                <p class="mx-auto mt-1 max-w-md text-sm text-[color:var(--color-muted)]">从系统登记簿选择一个系统，或投递新的交维材料 ZIP 建立台账。</p>
                <Button type="button" class="mt-4" @click="openUpload('new')">投递材料</Button>
              </Card>
            </template>
          </div>
        </div>
      </main>
    </div>

    <MaterialNotice v-if="submittedMaterials && !interactionPaused" standalone active
      :model-value="true" :issues="submittedMaterials.material_preflight.issues" :context="submittedMaterials.source_file_name"
      @update:model-value="submittedMaterials = null" @tasks="handleNav('tasks')" />
    <UploadChecklistModal
      v-model="uploadChecklistOpen"
      :domain="uploadChecklistDomain"
      :action="uploadChecklistAction"
      :source-domain="uploadChecklistSourceDomain"
      :system-name="uploadChecklistName"
      :replacement="replacementScope"
      :continuation="Boolean(uploadConfirmation?.replacement)"
      @stale="staleReplacement"
      @confirm="confirmUploadChecklist"
      @open-templates="openTemplates(uploadChecklistDomain)"
    />

    <!-- 层级固定为 上传弹窗 80 < 自检弹窗 90 < 模板下载 92，不依赖挂载顺序。 -->
    <MaterialTemplateModal
      v-model="uploadTemplateOpen"
      :domain="uploadTemplateDomain"
      @notify="showToast"
    />

    <UploadModal
      :model-value="uploadOpen && !interactionPaused"
      @update:model-value="uploadOpen = $event"
      :mode="uploadMode"
      :system="uploadMode === 'new' ? null : uploadSystem || selectedSystem"
      :loading="reviewSubmitting"
      :preparing="uploadPreparing"
      :recovery-required="uploadRecoveryRequired"
      :previous-cancellable="previousUploadCancellable"
      :checking-previous="checkingPreviousUpload"
      @check-previous="recoverUploadSession()"
      :changed-basis="changedBasis"
      :error-message="uploadError"
      :invalid-contact-ids="uploadInvalidContactIds"
      :progress="uploadProgress"
      :uploaded-bytes="uploadedBytes"
      :upload-status="uploadStatus"
      :upload-file-name="uploadFileName"
      :upload-file-size="uploadFileSize"
      :confirmation="uploadConfirmation"
      :notice="uploadNotice"
      :initial-domain="uploadDomain"
      :initial-system-name="uploadSystemName"
      :initial-domain-action="uploadInitialDomainAction"
      :initial-source-domain="uploadInitialSourceDomain"
      @open-templates="openTemplates"
      @submit-file="handleUpload"
      @cancel-upload="cancelUpload"
      @cancel-previous="recoverUploadSession(true)"
      @confirm-upload="confirmUploadContinuation"
      @discard-upload="discardUploadConfirmation()"
    />

    <SystemQuickDrawer
      :open="quickDrawerOpen"
      :system="quickDrawerSystem"
      :systems="quickDrawerSystems"
      :suspended="Boolean(evidenceItem || fieldsItem || uploadOpen || uploadChecklistOpen || uploadTemplateOpen || paletteOpen)"
      @close="quickDrawerOpen = false"
      @select-system="quickDrawerSystemId = $event?.id ?? null"
      @history-changed="loadSystems()"
      @open-detail="handleQuickDrawerOpenDetail"
      @open-item="openEvidence"
      @open-fields="openFields"
      @recheck="handleQuickDrawerRecheck"
    />

    <CommandPalette
      :open="paletteOpen"
      :systems="systems"
      @close="paletteOpen = false"
      @open-system="openSystem"
      @quick-view="openQuickDrawer"
      @navigate="handleNav"
      @action="handlePaletteAction"
    />

    <!-- 聚合视图的检查项来自各域最新轮次，证据要按该项自己所属的轮次查，不能借用当前选中的轮次 -->
    <EvidenceDrawer
      ref="evidenceReader"
      :open="Boolean(evidenceItem)"
      :run-id="evidenceRunId"
      :item="evidenceItem"
      @close="evidenceItem = null"
    />

    <FieldsModal
      :open="Boolean(fieldsItem)"
      :item="fieldsItem"
      @close="fieldsItem = null"
    />

    <!-- 全局操作反馈 -->
    <Teleport to="body">
      <Alert
        v-if="toast && !interactionPaused"
        :role="toast.tone === 'bad' ? 'alert' : 'status'"
        :data-toast-tone="toast.tone"
        class="fixed inset-x-3 bottom-4 z-[95] flex w-auto max-w-none items-center gap-3 p-3.5 shadow-[var(--shadow-pop)] sm:inset-x-auto sm:right-6 sm:bottom-6 sm:max-w-md"
      >
        <span class="chip h-9 w-9 shrink-0" :class="toneClass(toast.tone)">
          <component :is="toast.icon" :size="18" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1 break-words pr-2">
          <p class="text-sm font-semibold text-slate-800">{{ toast.title }}</p>
          <AlertDescription class="mt-0.5 text-xs leading-normal">{{ toast.message }}</AlertDescription>
        </div>
        <Button
          v-if="toast.action"
          type="button"
          size="sm"
          @click="toast.action.handler"
        >
          {{ toast.action.label }}
        </Button>
        <Button
          type="button"
          variant="ghost" size="icon-sm"
          aria-label="关闭提示"
          @click="toast = null"
        >
          <X data-icon="inline-start" />
        </Button>
      </Alert>
    </Teleport>
  </div>
</template>

<script setup>
import { useReportDownloads } from './composables/useReportDownloads'
import { useTaskListNavigation } from './composables/useTaskListNavigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from 'vue'
import { preferenceKey, readingPreferences } from './lib/readingPreferences'
import { useSystemRegister } from './composables/useSystemRegister'
import { useWorkbench } from './composables/useWorkbench'
import { matchesFailedDomain } from './components/overview/workbench'
import { isRegisterView, useWorkspaceNavigation } from './composables/useWorkspaceNavigation'
import { useWorkspaceMotion } from './composables/useWorkspaceMotion'
import { resolveSequence, systemIds } from './lib/systemSequence'
import {
  Boxes, LayoutDashboard, ListChecks, FileBarChart, ScanSearch, FolderOpen,
  ListTodo, Users, SquareTerminal, CircleAlert, CircleCheck, CircleX, ShieldCheck, X, Clock3, BookUser, Calculator, Settings, FileWarning, LoaderCircle,
} from 'lucide-vue-next'
import MaterialNotice from './components/tasks/MaterialNotice.vue'
import SideNav from './components/layout/SideNav.vue'
import ViewLoadState from './components/layout/ViewLoadState.vue'
import TopBar from './components/layout/TopBar.vue'
import CommandPalette from './components/layout/CommandPalette.vue'
import OverviewView from './components/overview/OverviewView.vue'
import SystemRegister from './components/systems/SystemRegister.vue'
import SystemsView from './components/systems/SystemsView.vue'
import SystemQuickDrawer from './components/systems/SystemQuickDrawer.vue'
import SystemHeader from './components/systems/SystemHeader.vue'
import ReviewScopeBar from './components/systems/ReviewScopeBar.vue'
import RoundStrip from './components/systems/RoundStrip.vue'
import AggregateReportView from './components/report/AggregateReportView.vue'
import ReportView from './components/views/ReportView.vue'
import { rectificationDomains } from './lib/rectificationDomains'
import ContactsView from './components/views/ContactsView.vue'
import { useMilestoneNavigation } from './composables/useMilestoneNavigation'
import UploadModal from './components/system/UploadModal.vue'
import UploadChecklistModal from './components/system/UploadChecklistModal.vue'
import MaterialTemplateModal from './components/system/MaterialTemplateModal.vue'
import ReportMenu from './components/report/ReportMenu.vue'
import EvidenceDrawer from './components/report/EvidenceDrawer.vue'
import FieldsModal from './components/report/FieldsModal.vue'
import { useSystems } from './composables/useSystems'
import { closeTopDialogOnBack } from './composables/useModalFocus'
import { useContactDrafts } from './composables/useContactDrafts'
import { useSystemReview } from './composables/useSystemReview'
import { useReviewTasks } from './composables/useReviewTasks'
import { SETTINGS_GROUPS } from './composables/useSettings'
import { forcePassSystem } from './api'
import { DOMAIN_SCOPE_OPTIONS, readError, reviewDomainLabel, reviewDomainOf, scoreValue, taskDomainText, toneClass } from './lib/format'
import { useMaterialUpload } from './composables/useMaterialUpload'

const appProps = defineProps({
  interactionPaused: { type: Boolean, default: false },
  username: { type: String, default: 'admin' },
})
const readerStorage = readingPreferences(appProps.username)
const preferences = reactive(readerStorage.load())
provide(preferenceKey, preferences)
watch(preferences, readerStorage.save)
const workspace = ref(null)
const emit = defineEmits(['change-password', 'logout'])

// 工作台、登记簿和审核阅读保留即时切换。其他业务页面首次访问时再加载。
function lazyView(loader) {
  return defineAsyncComponent({
    loader, delay: 160, timeout: 30000, loadingComponent: ViewLoadState, errorComponent: ViewLoadState,
  })
}
const TasksView = lazyView(() => import('./components/views/TasksView.vue'))
const WorkloadView = lazyView(() => import('./components/views/WorkloadView.vue'))
const AddressBookView = lazyView(() => import('./components/views/AddressBookView.vue'))
const DomainReviewMatrix = lazyView(() => import('./components/views/DomainReviewMatrix.vue'))
const MilestoneView = lazyView(() => import('./components/views/MilestoneView.vue'))
const MonitorCommandsView = lazyView(() => import('./components/views/MonitorCommandsView.vue'))
const RectificationView = lazyView(() => import('./components/views/RectificationView.vue'))
const RectificationDomains = lazyView(() => import('./components/views/RectificationDomains.vue'))
const DossierView = lazyView(() => import('./components/views/DossierView.vue'))
const ExtractedView = lazyView(() => import('./components/views/ExtractedView.vue'))
const SettingsView = lazyView(() => import('./components/views/SettingsView.vue'))

const {
  systems, runs, report, systemId, runId,
  systemsLoading, runsLoading, reportLoading, systemsError, runsError, displacedRun, reportError,
  selectedSystem, selectedRun, loadSystems, selectSystem, selectSystemOnly, selectRun, loadRuns, loadReport,
  reportRunId,
  saveAlias: persistAlias, loadContacts, saveContacts, applySystemsRefresh,
} = useSystems()

// 详情页聚合视图的数据源（各域最新轮次汇总 + 检查项分页），与 useSystems 的历史单轮快照互不干扰。
const {
  scope: reviewScope, summary: reviewSummary,
  items: reviewItems, itemsTotal: reviewItemsTotal, itemsLimit: reviewItemsLimit,
  itemsStatus: reviewItemsStatus, itemsLoading: reviewItemsLoading, itemsError: reviewItemsError,
  summaryLoading: reviewSummaryLoading, summaryError: reviewSummaryError,
  pageIndex: reviewPageIndex,
  setScope: setSystemReviewScope, syncScope: syncSystemReviewScope, setItemStatus: setSystemReviewItemStatus,
  goToPage: goToSystemReviewPage, reload: reloadSystemReview, clear: clearSystemReview,
} = useSystemReview()

const {
  activeTasks: activeReviewTasks, recentTasks: recentReviewTasks,
  activeError: activeReviewTasksError,
  activeLoading: activeReviewTasksLoading, recentLoading: recentReviewTasksLoading,
  recentError: recentReviewTasksError, terminalError: terminalReviewError,
  start: startReviewTasks, registerTask: registerReviewTask,
  pauseTaskRefresh, resumeTaskRefresh, refreshTaskLists,
} = useReviewTasks({ onTaskTerminal: handleTaskTerminal })
defineExpose({ pauseTaskRefresh, resumeTaskRefresh })

const tabs = [
  { key: 'report', label: '审核报告', icon: FileBarChart },
  { key: 'extracted', label: '信息提取', icon: ScanSearch },
  { key: 'monitor', label: '监控命令参考', icon: SquareTerminal },
  { key: 'rectification', label: '整改清单', icon: ListTodo },
  { key: 'dossier', label: '交维档案', icon: FolderOpen },
  { key: 'contacts', label: '负责人', icon: Users },
  { key: 'progress', label: '交维历程', icon: Clock3 },
]

const activeTab = ref('report')
const tabScroll = ref(null)
// 直接从进度、名单等入口跳转时只平移标签栏，保留主阅读区的纵向位置。
function revealWorkspaceTab() {
  const strip = tabScroll.value
  const target = strip?.querySelector('[role="tab"][aria-selected="true"]')
  if (!target || strip.scrollWidth <= strip.clientWidth) return
  const view = strip.getBoundingClientRect()
  const item = target.getBoundingClientRect()
  if (item.left < view.left) strip.scrollLeft += item.left - view.left - 4
  else if (item.right > view.right) strip.scrollLeft += item.right - view.right + 4
}
watch(activeTab, revealWorkspaceTab, { flush: 'post' })
watch(tabScroll, (strip, _previous, onCleanup) => {
  if (!strip) return
  // 报告晚于页签返回，整改数量和可用宽度可能同时改变。
  const observer = new ResizeObserver(revealWorkspaceTab)
  observer.observe(strip)
  const list = strip.querySelector('[role="tablist"]')
  if (list) observer.observe(list)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
// 详情页的两种看法：聚合看各域最新一轮（默认），单轮看轮次条里点中的那一轮。
const reviewMode = ref('aggregate')
const register = useSystemRegister(systems)
const workbench = useWorkbench(systems, workspace)
const workbenchLists = workbench.lists
const taskList = useTaskListNavigation(workspace)
const taskFilter = taskList.filter
const milestoneNavigation = useMilestoneNavigation(workspace)
const navigationExtras = { overview: workbench, tasks: taskList, milestones: milestoneNavigation }
const { state: registerState, rows: registerRows, ordered: registerOrder } = register
const {
  activeNav, navOpen, sourceNav, position, registerTarget,
  settingsGroup, settingsDirty, settingsPending, selectSettingsGroup,
  navigateTo, handleNav, enterSystem, stepSystem, goBack,
} = useWorkspaceNavigation({
  workspace, systems, systemId, register,
  extraSnapshot: nav => navigationExtras[nav]?.snapshot(),
  restoreExtra: (state, origin) => navigationExtras[state.nav]?.restore(state.extra, origin),
  readDetail: () => {
    if (loadingSelection) return loadingSelection.intent
    const detail = { tab: activeTab.value, runId: isAggregate.value ? null : runId.value, scope: reviewScope.value }
    const focus = reportFocusItem.value
    if (focus && detail.tab === 'report' && detail.runId === focus.runId) {
      detail.focusItemId = focus.id
      detail.focusItemName = focus.name
    }
    return detail
  },
  loadDetail,
  resetDetail,
  closeOverlay: closeTopLayer,
  blocked: () => appProps.interactionPaused || hasBlockingOverlay.value
    || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'),
  notify: message => showToast({ title: '系统列表有变化', message, tone: 'warn', icon: Clock3 }),
})

const registerPage = computed(() => isRegisterView(activeNav.value))
const workspaceKey = computed(() => {
  if (registerPage.value) return 'systems'
  return activeNav.value === 'system' ? `system-${systemId.value || 'none'}` : activeNav.value
})
const { workspacePage, revealTab } = useWorkspaceMotion(workspaceKey, activeNav)
const tablePage = computed(() => registerPage.value || activeNav.value === 'contacts_book')
const wideWorkspace = computed(() => tablePage.value || ['overview', 'workload'].includes(activeNav.value)
  || (activeNav.value === 'system' && activeTab.value === 'extracted'))

function changeRegister(patch) {
  registerTarget.value = null
  register.change(patch)
}
const SIDEBAR_COLLAPSED_KEY = 'handover.sidebarCollapsed.v1'
const sidebarCollapsed = ref((() => {
  try { return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
})())
const paletteOpen = ref(false)
const quickDrawerOpen = ref(false)
const quickDrawerSystemId = ref(null)
const quickDrawerListIds = ref([])
const reportFocusItem = ref(null)

function toggleSidebarCollapsed() {
  sidebarCollapsed.value = !sidebarCollapsed.value
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed.value ? '1' : '0')
  } catch {
    // 忽略隐私模式
  }
}
// 终端任务完成后强制子视图重新取数；聚合视图下仅靠 systemId/runId/域可能不变。
const dataEpoch = ref(0)
const forcePassConfirming = ref(false)
const forcePassReason = ref('')
const forcePassSubmitting = ref(false)
const forcePassError = ref('')
const forcePassStale = ref(false)
const forcePassTarget = ref(null)
const committedDecisions = ref(new Map())
const unresolvedDecisions = new Map()
const pendingDecision = computed(() => {
  const decision = committedDecisions.value.get(runId.value)
  if (isAggregate.value || !decision || runs.value.some(run => run.id === decision.resultId)) return null
  return decision
})
const {
  contactItems, contactsLoading, contactDraft, contactError, contactSaveError,
  loadContactsTab, editContacts, discardContacts, saveContactsHandler, restoreLegacyContacts,
} = useContactDrafts(systemId, loadContacts, saveContacts)
const evidenceItem = ref(null)
const evidenceReader = ref(null)
const fieldsItem = ref(null)
const toast = ref(null)
let toastTimer = null
let workbenchUnmounted = false
const submittedMaterials = ref(null)

const {
  uploadOpen, uploadChecklistOpen, uploadChecklistDomain, uploadChecklistAction, uploadChecklistSourceDomain,
  openTemplates, uploadTemplateDomain, uploadChecklistName, replacementScope, staleReplacement,
  uploadTemplateOpen, uploadMode, uploadDomain, uploadSystemName, uploadInitialDomainAction, uploadInitialSourceDomain,
  changedBasis, uploadError, uploadInvalidContactIds, uploadNotice, reviewSubmitting, uploadPreparing, uploadRecoveryRequired,
  previousUploadCancellable, checkingPreviousUpload,
  uploadProgress, uploadedBytes, uploadStatus, uploadFileName, uploadFileSize, uploadSystem, uploadConfirmation,
  uploadAwaitingConfirmation, openUpload, confirmUploadChecklist, handleUpload, cancelUpload, recoverUploadSession,
  confirmUploadContinuation, discardUploadConfirmation,
} = useMaterialUpload({
  username: appProps.username,
  systems, runs, selectedSystem, systemId, systemsError, loadSystems, loadRuns, selectSystemOnly,
  registerReviewTask, refreshTaskLists, handleTaskTerminal, notify: showToast,
  clearToast: () => { toast.value = null }, showTasks: () => handleNav('tasks'),
  showMaterialNotice: task => { submittedMaterials.value = task },
})

function showToast({ title, message, tone = 'ok', icon = tone === 'bad' ? CircleX : tone === 'warn' ? CircleAlert : CircleCheck, action = null }) {
  clearTimeout(toastTimer)
  toast.value = { title, message, tone, icon, action }
  toastTimer = setTimeout(() => { toast.value = null }, 6000)
}

const navGroups = computed(() => [
  {
    label: '审核管理',
    items: [
      { key: 'overview', label: '审核工作台', icon: LayoutDashboard },
      { key: 'systems', label: '系统登记簿', icon: Boxes, count: systems.value.length },
      { key: 'tasks', label: '审核任务', icon: ListChecks, count: activeReviewTasks.value.length },
      { key: 'contacts_book', label: '负责人列表', icon: BookUser },
      { key: 'workload', label: '纳管工作量', icon: Calculator },
    ],
  },
  {
    label: '当前系统',
    items: [
      { key: 'system', label: '系统详情', icon: FileBarChart, disabled: !systemId.value },
    ],
  },
])

const quickDrawerSystem = computed(() => (
  systems.value.find((item) => item.id === quickDrawerSystemId.value) || null
))

const quickDrawerSystems = computed(() => resolveSequence(quickDrawerListIds.value, systems.value))

const NAV_LABELS = {
  overview: '审核工作台',
  systems: '系统登记簿',
  milestones: '系统登记簿',
  tasks: '审核任务',
  contacts_book: '负责人列表',
  workload: '纳管工作量',
  settings: '系统设置',
}

const canGoBack = computed(() => activeNav.value === 'system' || activeNav.value === 'settings')

const breadcrumbs = computed(() => {
  if (activeNav.value === 'overview') {
    return [{ label: '审核工作台' }]
  }
  if (activeNav.value === 'system') {
    const sysName = selectedSystem.value?.display_name || selectedSystem.value?.system_name || '系统详情'
    const tabLabel = tabs.find((t) => t.key === activeTab.value)?.label || '审核报告'
    return [
      { label: NAV_LABELS[sourceNav.value], nav: sourceNav.value, clickable: true },
      { label: sysName, action: 'reset-report', clickable: activeTab.value !== 'report' },
      { label: tabLabel },
    ]
  }
  if (activeNav.value === 'milestones') {
    return [
      { label: '系统登记簿', nav: 'systems', clickable: true },
      { label: '材料域审核' },
    ]
  }
  if (activeNav.value === 'settings') {
    return [
      { label: '工作台', nav: 'overview', clickable: true },
      { label: '系统设置' },
      { label: SETTINGS_GROUPS[settingsGroup.value] || settingsGroup.value },
    ]
  }
  return [
    { label: '工作台', nav: 'overview', clickable: true },
    { label: NAV_LABELS[activeNav.value] || '工作台' },
  ]
})

function handleCrumbClick(crumb) {
  if (crumb?.nav) {
    if (activeNav.value === 'system' && crumb.nav === sourceNav.value) goBack()
    else handleNav(crumb.nav)
    return
  }
  if (crumb?.action === 'reset-report') {
    if (activeTab.value !== 'report') revealTab()
    activeTab.value = 'report'
  }
}

function handlePaletteAction(action) {
  if (action === 'upload') openUpload('new')
  else if (action === 'templates') openTemplates()
  else if (action === 'refresh') refreshAll()
  else if (action === 'change-password') {
    toast.value = null
    emit('change-password')
  }
}

function drillToSystems(preset = {}) {
  if (!navigateTo('systems')) return
  register.applyPreset(preset)
  registerTarget.value = null
}

function visitWorkbench({ group, system, action, runId, domain }) {
  const ordered = workbenchLists.value[group].ordered
  workbench.mark(group, system.id, action, domain)
  if (action === 'quick') return openQuickDrawer(system, ordered)
  if (action === 'rectify' && runId && domain) {
    return enterSystem(system.id, { ordered, runId, tab: 'rectification', failedDomain: domain })
  }
  return openSystem(system, ordered)
}

function openWorkbenchReport(task) {
  workbench.mark('tasks', task.id)
  return viewTaskReport(task)
}

function openQuickDrawer(system, list = null) {
  if (!system?.id) return
  quickDrawerSystemId.value = system.id
  quickDrawerListIds.value = systemIds(Array.isArray(list) ? list : systems.value)
  quickDrawerOpen.value = true
}

// 仅在各材料域「当前最新一轮」里挑未通过轮次，避免打开已被后续通过轮次覆盖的历史失败轮次。
function handleQuickDrawerOpenDetail({ system, runId: targetRunId = null, tab = 'report' }) {
  if (!system?.id) return
  quickDrawerOpen.value = false
  return enterSystem(system.id, { ids: quickDrawerListIds.value, runId: targetRunId, tab })
}

async function handleQuickDrawerRecheck({ system, domain }) {
  if (!system?.id) return
  quickDrawerOpen.value = false
  if (systemId.value !== system.id || !selectedSystem.value) {
    // 复审只要系统对象与各域最新轮次，不为此预取详情。
    selectSystemOnly(system.id)
  }
  openUpload('recheck', domain || '', system.display_name || system.system_name || '')
}

function openSystemRectification(system, ordered) {
  return enterSystem(system?.id, { ordered, tab: 'rectification' })
}

const rectificationCount = computed(() => {
  if (isAggregate.value) {
    return rectificationDomains(selectedSystem.value, runs.value).reduce((n, row) => n + row.pendingCount, 0)
  }
  if (!selectedRunIsDomainLatest.value || selectedRun.value?.status !== 'failed') return 0
  const value = report.value
  if (!value) return 0
  if (Array.isArray(value.rectification_items)) return value.rectification_items.length
  return (value.check_results || []).filter((item) => (item.pass ?? item.passed) !== true).length
})

// 范围选择只列该系统实际存在的材料域（外加「全部域」），避免切到没有轮次的范围。
// 只有一个材料域时不列「全部域」：那时汇总与单轮结果相同，多给一个选项只会让人以为还有别的域。
// 一个域都还没有（没有轮次）时返回空：没有范围可谈，页面按单轮那套展示。
const reviewScopeOptions = computed(() => {
  const present = selectedSystem.value?.review_domains
  if (!Array.isArray(present) || !present.length) return []
  if (present.length === 1) return DOMAIN_SCOPE_OPTIONS.filter((option) => option.value === present[0])
  return DOMAIN_SCOPE_OPTIONS.filter((option) => option.value === 'all' || present.includes(option.value))
})

// 只有并存多个材料域时才有「汇总」这回事：汇总按各域最新轮次计算，
// 单域系统里汇总就是那一轮本身，所以那种系统直接按单轮展示（与多域改造前的用法一致）。
const canAggregate = computed(() => reviewScopeOptions.value.length > 1)
// 汇总是「全部域」独有的看法：范围落到具体材料域后和单域系统一样，直接看该域最新一轮。
const isAggregate = computed(() => canAggregate.value
  && reviewScope.value === 'all'
  && reviewMode.value === 'aggregate')
const reportTab = computed(() => ['report', 'rectification'].includes(activeTab.value))
const panelLoading = computed(() => activeTab.value === 'dossier' ? runsLoading.value
  : reportTab.value && (runsLoading.value || (reportLoading.value && !report.value && !isAggregate.value)))

// 审核历史跟随查看范围：范围是具体材料域时只列该域的轮次，与「看该域最新一轮」保持一致。
const visibleRuns = computed(() => (reviewScope.value === 'all'
  ? runs.value
  : runs.value.filter((run) => (run.review_domain || run.domain) === reviewScope.value)))

// 单域系统整条范围栏都不显示：没有范围可切，也没有汇总可回。
// 多域系统在单轮快照下必须保留这一条，它是回到「全部域汇总」的唯一入口。
const scopeBarVisible = computed(() => runs.value.length > 0 && canAggregate.value)

// 人工确认通过只针对一个具体材料域（后端不接受 all），所以范围要是具体域才允许操作。
const scopedDomain = computed(() => isAggregate.value
  ? (reviewScope.value && reviewScope.value !== 'all' ? reviewScope.value : '')
  : selectedRun.value?.review_domain || selectedRun.value?.domain || '')
const singleRoundLabel = computed(() => (selectedRun.value
  ? `第 ${selectedRun.value.run_no} 轮 · ${reviewDomainLabel(selectedRun.value.review_domain || selectedRun.value.domain)}`
  : ''))
// 复审/重审要指定目标域：单轮模式用该轮自身的域，聚合模式用当前查看范围。
const uploadDomainForActions = computed(() => (isAggregate.value
  ? scopedDomain.value
  : selectedRun.value?.review_domain || selectedRun.value?.domain || ''))
// 提取/监控/进度按轮次或按域取数：单轮模式传 run_id 并锁定该轮所属域，聚合模式按范围选择合并展示。
const panelReviewDomain = computed(() => (isAggregate.value
  ? reviewScope.value
  : selectedRun.value?.review_domain || selectedRun.value?.domain || 'all'))

// 某材料域的历史最新一轮：优先用后端给的域→最新轮次映射，缺失时按全局轮次号取该域最大的一轮。
function domainLatestRunId(domain) {
  if (!domain || domain === 'all') return null
  const mapped = selectedSystem.value?.latest_runs_by_domain?.[domain]
  if (mapped && runs.value.some(run => run.id === mapped && (run.review_domain || run.domain) === domain)) return mapped
  const latest = runs.value
    .filter((run) => (run.review_domain || run.domain) === domain)
    .reduce((best, run) => ((run.run_no || 0) > (best?.run_no || 0) ? run : best), null)
  return latest?.id || null
}

// 整改清单的「发起本轮复审」与 SystemHeader 口径保持一致：仅当查看的是该材料域最新一轮且未通过、无进行中操作时可用。
const selectedRunIsDomainLatest = computed(() => {
  const run = selectedRun.value
  if (!run || isAggregate.value) return false
  const domain = run.review_domain || run.domain
  if (reviewScope.value !== 'all' && reviewScope.value !== domain) return false
  const latestId = (domain ? domainLatestRunId(domain) : null) || selectedSystem.value?.latest_run_id
  return Boolean(latestId) && run.id === latestId
})

const canRecheckSelectedRun = computed(() => Boolean(
  selectedRun.value
  && !isAggregate.value
  && selectedRunIsDomainLatest.value
  && selectedRun.value.status === 'failed'
  && rectificationCount.value > 0
  && !reviewSubmitting.value
  && !forcePassSubmitting.value,
))

// 对齐范围取值：只有「全部域」有汇总要拉；具体材料域的范围和单域系统一样看单轮，不请求汇总与检查项。
function applyScope(value) {
  if (!systemId.value || !value) return Promise.resolve(null)
  if (value === 'all' && canAggregate.value) return setSystemReviewScope(systemId.value, value)
  syncSystemReviewScope(value)
  return Promise.resolve(null)
}

function ensureReviewLoaded({ keepPage = false } = {}) {
  if (!systemId.value) return Promise.resolve(null)
  const values = reviewScopeOptions.value.map((option) => option.value)
  // 范围必须在可选集合里：域被移除时多域系统回到「全部域」，单域系统锁定到那一个域（人工确认按域进行）。
  if (values.length && !values.includes(reviewScope.value)) {
    return changeReviewScope(values.includes('all') ? 'all' : values[0])
  }
  // 只有汇总视图需要 review-summary / review-items；具体域范围的数据来自 useSystems 选中的那一轮。
  if (!isAggregate.value) return Promise.resolve(null)
  return reloadSystemReview(systemId.value, { keepPage })
}

// 换范围：限定到具体材料域时没有汇总页，直接打开该域历史最新一轮（与单域系统用法一致）。
function changeReviewScope(value) {
  if (!systemId.value || !value) return Promise.resolve(null)
  if (value === 'all') {
    reviewMode.value = 'aggregate'
    // 取值可能已经是 all（从单轮快照回到汇总），setScope 会因未变化而跳过请求，这里显式刷新一次。
    if (reviewScope.value === 'all') return ensureReviewLoaded()
    return applyScope('all')
  }
  const latest = domainLatestRunId(value)
  if (!latest) {
    missingRound.value = reviewDomainLabel(value) + '的审核历史不可用，请重新加载系统。'
    return Promise.resolve(null)
  }
  reviewMode.value = 'single'
  syncSystemReviewScope(value)
  return selectRun(latest)
}

function changeReviewItemStatus(value) {
  return setSystemReviewItemStatus(systemId.value, value)
}

async function changeReviewPage(index, size) {
  const id = systemId.value
  await goToSystemReviewPage(id, index, size)
  await nextTick()
  if (id !== systemId.value || reviewItemsLoading.value || activeNav.value !== 'system') return
  const heading = workspace.value?.querySelector('[data-aggregate-heading]')
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start' })
}

// 「回到全部域汇总」：范围也要一并回到 all，否则单域范围下没有汇总可回。
function showAggregate() {
  return changeReviewScope('all')
}

// 轮次条点选 / 聚合面板点某域：切到那一轮的单轮快照。
function openRound(id) {
  reviewMode.value = 'single'
  return selectRun(id)
}

// ---- 详情页按需加载 ----
// 概览、设置、登记簿只看 GET /systems；历史、单轮报告、汇总和检查项只在真正进入详情时取。

// 单轮视图才需要报告；聚合视图只读汇总和检查项，不预取任何一轮的完整报告。
async function ensureSelectedReport() {
  if (isAggregate.value || !runId.value) return null
  if (reportRunId.value === runId.value) return null
  return loadReport(runId.value)
}

function closeTopLayer() {
  if (!appProps.interactionPaused && closeTopDialogOnBack()) return true
  // 浏览器返回先退出最上层阅读，不销毁其背后的来源和列表位置。
  if (appProps.interactionPaused || uploadOpen.value || uploadChecklistOpen.value || uploadTemplateOpen.value) return true
  for (const layer of [fieldsItem, evidenceItem, quickDrawerOpen, paletteOpen, navOpen]) {
    if (!layer.value) continue
    if (layer === evidenceItem && evidenceReader.value?.closeTopLayer()) return true
    layer.value = typeof layer.value === 'boolean' ? false : null
    return true
  }
  if (forcePassConfirming.value) {
    cancelForcePass()
    return true
  }
  return false
}

let loadingSelection = null
let detailGeneration = 0
const resolvingHistory = ref(false)
const missingRound = ref('')
const detailError = computed(() => missingRound.value || runsError.value)
function resetDetail() {
  detailGeneration += 1
  loadingSelection = null
  missingRound.value = ''
  reportFocusItem.value = null
  evidenceItem.value = null
  fieldsItem.value = null
  forcePassConfirming.value = false
  forcePassTarget.value = null
  forcePassReason.value = ''
  resolvingHistory.value = false
  clearSystemReview()
}

// 普通打开、快览、任务和进度共用入口。只有明确指定的历史轮次才跳过最新结果。
async function loadDetail(id, target, current) {
  resetDetail()
  const { runId: targetRunId, scope, tab, focusItemId, focusItemName } = target
  const request = { id, intent: { runId: targetRunId, scope, tab, focusItemId, focusItemName, failedDomain: target.failedDomain }, current }
  loadingSelection = request
  resolvingHistory.value = true
  activeTab.value = 'report'
  reviewMode.value = 'aggregate'
  try {
    const loaded = await selectSystem(id)
    if (!current() || request !== loadingSelection || runsError.value) return
    if (!loaded) {
      missingRound.value = '审核历史已更新，请重新加载系统。'
      return
    }
    if (target.failedDomain && !matchesFailedDomain(runs.value, targetRunId, target.failedDomain)) {
      missingRound.value = '该材料域的审核结果已更新，请查看最新结果后再整改。'
      return
    }
    const run = target.runId ? runs.value.find(item => item.id === target.runId) : null
    if (target.runId && !run) {
      missingRound.value = '指定轮次不在本系统的审核历史中。请重试或选择最新结果。'
      return
    }
    // 核对系统与目标轮次后才开放内容，避免展示同一系统上一轮可操作的缓存。
    resolvingHistory.value = false
    // 这些页签不依赖报告正文。打开目标页签后，报告可继续在后台读取。
    const independentTab = ['contacts', 'progress', 'dossier'].includes(target.tab)
    if (independentTab) openTab(target.tab)
    if (run) {
      reviewMode.value = 'single'
      const domain = run.review_domain || run.domain
      if (domain && (target.scope !== 'all' || !canAggregate.value)) syncSystemReviewScope(domain)
      await selectRun(run.id)
    } else if (canAggregate.value) {
      await ensureReviewLoaded()
    } else {
      const domain = reviewScopeOptions.value[0]?.value
      if (domain) syncSystemReviewScope(domain)
      reviewMode.value = 'single'
      const latest = domain ? domainLatestRunId(domain) : runs.value[0]?.id
      if (!latest && runs.value.length) {
        missingRound.value = '审核历史与所选材料域不匹配，请刷新。'
        return
      }
      if (latest) await selectRun(latest)
    }
    if (!current() || request !== loadingSelection) return
    if ((focusItemId != null || focusItemName) && activeTab.value === 'report' && !isAggregate.value && runId.value === targetRunId) {
      reportFocusItem.value = { id: focusItemId, name: focusItemName, runId: targetRunId }
    }
    if (!independentTab && target.tab && target.tab !== 'report' && activeTab.value === 'report') openTab(target.tab)
  } finally {
    if (loadingSelection === request) {
      resolvingHistory.value = false
      if (!detailError.value) {
        loadingSelection = null
        if (request.finishedTasks?.length && current()) {
          // 首个报告尚未返回时不打断导航。合并此次进入期间的所有任务，只补读一次历史。
          void refreshTaskHistory(id, request.finishedTasks, detailGeneration)
            .catch(error => console.warn('refresh after navigation failed', error))
        }
      }
    }
  }
}

function openSystem(system, ordered) {
  return enterSystem(system?.id, { ordered })
}

// 直达或恢复目标页签时已播放页面过渡，只有主动切换才单独淡入页签。
function activateWorkspaceTab(key) {
  if (key !== activeTab.value) revealTab()
  openTab(key)
}

// 总入口保留查看范围。具体字段和遗留问题则回到原域、原轮次。
async function openDossierTab(tabKey, entry) {
  if (entry) {
    const run = runs.value.find(row => row.id === entry.runId)
    if (systemId.value !== entry.systemId || !run || run.run_no !== entry.runNo
      || reviewDomainOf(run.review_domain || run.domain) !== entry.domain) return
    syncSystemReviewScope(entry.domain)
    void openRound(run.id)
  }
  activateWorkspaceTab(tabKey)
  await nextTick()
  const tab = tabScroll.value?.querySelector('[role="tab"][aria-selected="true"]')
  tab?.focus({ preventScroll: true })
  tab?.scrollIntoView({ block: 'start', inline: 'nearest' })
}

function openTab(key) {
  activeTab.value = key
  // 负责人按需加载：只有真的打开该页签才请求。
  if (key === 'contacts') loadContactsTab()
  else if (key === 'report') {
    // 从整改/空态回到报告时，聚合汇总可能还没取过（例如从整改入口直接进入）。
    if (isAggregate.value && !reviewSummary.value) void ensureReviewLoaded()
    else if (!isAggregate.value) void ensureSelectedReport()
  }
}

// 当前进度随最新轮次更新。已选择的旧轮保留，不能用某个新任务的结果覆盖历史阅读。
watch(runs, (current, previous) => {
  if (!previous.length || !current.length || activeNav.value !== 'system'
    || activeTab.value !== 'progress' || isAggregate.value || resolvingHistory.value) return
  const visible = previous.find(row => row.id === runId.value)
  if (!visible || visible.system_id !== systemId.value) return
  const domain = reviewDomainOf(visible.review_domain || visible.domain)
  if (previous.some(row => reviewDomainOf(row.review_domain || row.domain) === domain
    && (row.run_no > visible.run_no || (row.run_no === visible.run_no && row.id > visible.id)))) return
  const latest = domainLatestRunId(domain)
  if (latest && latest !== visible.id) void selectRun(latest)
}, { flush: 'post' })

// 里程碑事件 → 打开对应轮次的审核报告。
function openMilestoneRun(event) {
  if (!event?.review_run_id) return
  const id = event.system?.id ?? event.system_id ?? systemId.value
  return enterSystem(id, { runId: event.review_run_id, focusItemId: event.focusItemId, focusItemName: event.focusItemName })
}

// 精简报告省略每个检查项的 run_id。只在打开时补齐，后台刷新不能换掉阅读来源。
function bindReviewItem(item) {
  const quick = quickDrawerOpen.value
  return {
    ...item,
    system_id: item.system_id ?? (quick ? quickDrawerSystemId.value : systemId.value),
    run_id: item.run_id ?? (quick || isAggregate.value ? null : runId.value),
  }
}

function openEvidence(item) {
  evidenceItem.value = bindReviewItem(item)
}

const evidenceRunId = computed(() => evidenceItem.value?.run_id ?? null)

function openFields(item) {
  fieldsItem.value = bindReviewItem(item)
}

// 只以同一系统完整历史的成功更新为依据，不使用过滤中的轮次或最新轮映射。
watch(runs, (current, previous) => {
  if (activeNav.value !== 'system' || quickDrawerOpen.value || !previous.length || runsError.value) return
  for (const layer of [evidenceItem, fieldsItem]) {
    const item = layer.value
    if (item?.run_id && item.system_id === systemId.value && previous.some(run => run.id === item.run_id)
      && !current.some(run => run.id === item.run_id)) layer.value = null
  }
}, { flush: 'post' })

async function refreshAll() {
  const onSystemPage = activeNav.value === 'system'
  const intent = onSystemPage && loadingSelection
  const before = systemId.value
  await Promise.all([loadSystems({ withDetail: onSystemPage && !intent }), refreshTaskLists()])
  if (intent && intent === loadingSelection && intent.current() && !systemsError.value) {
    await loadDetail(intent.id, intent.intent, intent.current)
  } else if (onSystemPage && before === systemId.value && activeNav.value === 'system' && !detailError.value && !systemsError.value && !loadingSelection) {
    await ensureReviewLoaded()
    await ensureSelectedReport()
    if (activeTab.value === 'contacts') await loadContactsTab()
  }
  await recoverUploadSession()
}

// 队列为空时轮询休眠。重新进入任务页时也能发现其他管理员提交的任务。
watch(activeNav, nav => {
  if (nav === 'tasks') void refreshTaskLists({ automatic: true })
})

async function saveAlias(alias) {
  try {
    await persistAlias(systemId.value, alias)
  } catch (error) {
    throw new Error(readError(error, '别名保存失败。'))
  }
}

// 新系统不传：材料与类别不匹配是最常见的失败原因，宁可让用户重新确认一次审核类别。
// options.action / options.sourceDomain 用于恢复上次上传或重提失败任务时带回操作意图。
function viewTaskContacts(task) {
  if (!task?.system_id) return
  if (activeNav.value === 'tasks') taskList.mark(task.id, 'contacts')
  return enterSystem(task.system_id, { tab: 'contacts' })
}

function viewTaskReport(task, tab = 'report') {
  if (!task?.system_id || !task.review_run_id) return
  if (activeNav.value === 'tasks') taskList.mark(task.id, tab)
  return enterSystem(task.system_id, { runId: task.review_run_id, tab })
}

async function resubmitTask(task) {
  // 任务上冻结的 requested_domain 是当时的意图，重提时带回来，避免用户重选域。
  const domain = task?.requested_review_domain || task?.requested_domain || ''
  if (task?.task_type === 'new_full') {
    openUpload('new', domain, task?.requested_system_name || '')
    return
  }
  if (!task?.system_id) return
  const mode = task.task_type === 'recheck' ? 'recheck' : 'full'
  // 失败任务保留当时的操作意图：切换失败重提时仍默认切换，源域也带回去。
  const options = mode === 'full'
    ? { action: task?.material_domain_action || '', sourceDomain: task?.source_review_domain || '' }
    : {}
  if (!await enterSystem(task.system_id)) return
  openUpload(mode, domain, '', options)
}

// 静默刷新期间用户可能离开详情或改看同一系统的其他轮次。导航优先。
function currentDetail(id, generation) {
  return !workbenchUnmounted && generation === detailGeneration && activeNav.value === 'system' && systemId.value === id
}

function refreshTaskSystem(task) {
  const generation = detailGeneration
  return applySystemsRefresh(task.system_id, {
    withDetail: !!task.system_id && currentDetail(task.system_id, generation),
    refreshDetail(id) {
      if (!currentDetail(id, generation)) return
      if (loadingSelection) {
        if (!detailError.value && loadingSelection.current()) {
          loadingSelection.finishedTasks ??= []
          loadingSelection.finishedTasks.push(task)
        }
        return
      }
      return refreshTaskHistory(id, [task], generation)
    },
  })
}

async function refreshTaskHistory(id, tasks, generation) {
  const previous = displacedRun.value
  if (!await loadRuns(id) || !currentDetail(id, generation)) return
  dataEpoch.value += 1
  // 以提交历史更新时真正被移走的选中轮次为准。全部域汇总和其他域的旧轮不跟随任务跳转。
  const gone = displacedRun.value
  if (gone && gone !== previous && gone.systemId === id && !gone.to && !runId.value && !isAggregate.value) {
    const task = tasks.findLast(item => item.material_domain_action === 'switch_domain' && item.domain_switch_applied
      && reviewDomainOf(gone.domain) === reviewDomainOf(item.source_review_domain))
    if (!task) return
    const target = reviewDomainOf(task.requested_review_domain || task.requested_domain)
    const result = runs.value.find(run => run.id === task.review_run_id && run.system_id === task.system_id
      && reviewDomainOf(run.review_domain || run.domain) === target)
    if (!target || !result) return
    missingRound.value = ''
    reviewItemsStatus.value = ''
    reviewMode.value = 'single'
    syncSystemReviewScope(target)
    await selectRun(result.id)
    return
  }
  if (detailError.value) return
  await ensureReviewLoaded({ keepPage: true })
  if (currentDetail(id, generation)) await ensureSelectedReport()
}

const handledTerminalTaskIds = new Set()

async function handleTaskTerminal(task) {
  if (!task?.id || (task.status !== 'succeeded' && task.status !== 'failed')) return
  const taskKey = String(task.id)
  if (handledTerminalTaskIds.has(taskKey)) return
  handledTerminalTaskIds.add(taskKey)
  const switchApplied = task?.material_domain_action === 'switch_domain' && Boolean(task?.domain_switch_applied)
  try {
    await refreshTaskSystem(task)
  } catch (error) {
    console.warn('refresh after task failed', error)
  }

  // 任务上的域是本次提交的目标域；新增/更新/切换由 taskDomainText 说明意图。
  const domainNote = taskDomainText(task)

  if (task.status === 'succeeded') {
    if (switchApplied) {
      const sourceLabel = task.source_review_domain ? reviewDomainLabel(task.source_review_domain) : '原域'
      const targetLabel = reviewDomainLabel(task.requested_review_domain || task.requested_domain)
      const reviewNote = task.review_status === 'failed' ? '审核结论未通过，但切换已保存' : '审核已完成'
      showToast({
        title: '材料域切换已生效',
        message: `${sourceLabel} → ${targetLabel} 已保存：${reviewNote}。${sourceLabel} 的历史已删除，其他域不受影响。新域索引和台账可能仍在后台处理。${task.contact_notice || ''}`,
        tone: 'ok',
        icon: CircleCheck,
        action: task.system_id && task.review_run_id ? {
          label: '查看报告',
          handler: () => {
            toast.value = null
            viewTaskReport(task)
          },
        } : null,
      })
    } else if (task.contact_notice) {
      showToast({
        title: '审核完成，负责人待核对',
        message: task.contact_notice,
        tone: 'warn',
        icon: Users,
        action: task.system_id ? {
          label: '核对负责人',
          handler: () => {
            toast.value = null
            viewTaskContacts(task)
          },
        } : null,
      })
    } else {
      const score = scoreValue(task.average_score)
      showToast({
        title: '材料审核已完成',
        message: `${task.source_file_name} 审核完成${score !== null ? `（得分 ${score} 分）` : ''}${domainNote ? `，${domainNote}` : ''}`,
        tone: 'ok',
        icon: CircleCheck,
        action: task.system_id && task.review_run_id ? {
          label: '查看报告',
          handler: () => {
            toast.value = null
            viewTaskReport(task)
          },
        } : null,
      })
    }
  } else if (task.status === 'failed') {
    if (task.material_domain_action === 'switch_domain') {
      const sourceLabel = task.source_review_domain ? reviewDomainLabel(task.source_review_domain) : '原域'
      showToast({
        title: '材料域切换未生效',
        message: `${task.source_file_name}：${task.error_message || '任务执行失败'}；${sourceLabel} 的历史已保留，其他域不受影响。`,
        tone: 'bad',
        icon: CircleX,
        action: {
          label: '重新提交',
          handler: () => {
            toast.value = null
            resubmitTask(task)
          },
        },
      })
    } else {
      showToast({
        title: '材料审核未通过/失败',
        message: `${task.source_file_name}：${task.error_message || '任务执行失败'}${domainNote ? `（${domainNote}未生效，历史轮次不受影响）` : ''}`,
        tone: 'bad',
        icon: CircleX,
        action: {
          label: '重新提交',
          handler: () => {
            toast.value = null
            resubmitTask(task)
          },
        },
      })
    }
  }
}

function beginForcePass() {
  const domain = scopedDomain.value
  const run = selectedRun.value
  if (forcePassSubmitting.value || forcePassConfirming.value || pendingDecision.value
    || !selectedRunIsDomainLatest.value || !domain || run?.status !== 'failed') return
  forcePassTarget.value = {
    systemId: systemId.value, domain, baseRunId: run.id, runNo: run.run_no,
    name: selectedSystem.value?.display_name || selectedSystem.value?.system_name || '该系统',
  }
  forcePassError.value = unresolvedDecisions.get(run.id) || ''
  forcePassReason.value = ''
  forcePassStale.value = Boolean(forcePassError.value)
  forcePassConfirming.value = true
}

function cancelForcePass() {
  if (forcePassSubmitting.value) return
  forcePassConfirming.value = false
  forcePassTarget.value = null
  forcePassError.value = ''
}

async function reloadDecision() {
  const target = forcePassTarget.value
  if (!target || forcePassSubmitting.value) return
  forcePassSubmitting.value = true
  try {
    await refreshAll()
    if (activeNav.value !== 'system' || systemId.value !== target.systemId || scopedDomain.value !== target.domain
      || runId.value !== target.baseRunId || systemsError.value || runsError.value) return
    const latest = domainLatestRunId(target.domain)
    if (!latest || !runs.value.some(run => run.id === latest)) return
    await selectRun(latest)
    if (reportError.value) return
    unresolvedDecisions.delete(target.baseRunId)
    if (forcePassTarget.value === target) {
      forcePassConfirming.value = false
      forcePassTarget.value = null
    }
  } finally {
    forcePassSubmitting.value = false
  }
}

async function confirmForcePass() {
  const target = forcePassTarget.value
  if (!target || forcePassSubmitting.value || forcePassStale.value || !forcePassReason.value.trim()) return
  if (systemId.value !== target.systemId || scopedDomain.value !== target.domain
    || !selectedRunIsDomainLatest.value || selectedRun.value?.status !== 'failed'
    || runId.value !== target.baseRunId) {
    forcePassStale.value = true
    forcePassError.value = '当前系统、材料域或轮次已变化，请刷新后重新确认。'
    return
  }
  forcePassSubmitting.value = true
  forcePassError.value = ''
  let result
  try {
    result = await forcePassSystem(target.systemId, target.domain, target.baseRunId, forcePassReason.value.trim())
  } catch (error) {
    const status = error.response?.status
    const unknown = !status || status === 408 || status >= 500
    const stale = unknown || status === 409
    const message = unknown
      ? '确认结果未知，请刷新后查看最新轮次，避免重复操作。'
      : readError(error, '人工确认通过失败。')
    if (stale && !workbenchUnmounted) unresolvedDecisions.set(target.baseRunId, message)
    if (forcePassTarget.value === target) {
      forcePassStale.value = stale
      forcePassError.value = message
    }
    forcePassSubmitting.value = false
    return
  }
  if (workbenchUnmounted) return
  if (forcePassTarget.value === target) {
    forcePassConfirming.value = false
    forcePassTarget.value = null
  }
  const decision = { ...target, resultId: result?.run?.id }
  committedDecisions.value.set(target.baseRunId, decision)
  showToast({
    title: '人工确认已生效',
    message: `${target.name} 的 ${reviewDomainLabel(target.domain)} 已人工确认为通过`,
    tone: 'ok',
    icon: ShieldCheck,
  })
  await refreshCommittedDecision(decision)
}

// Once accepted, only retry reads. Never select an id absent from this system's history.
async function refreshCommittedDecision(decision) {
  const { systemId: id, domain, baseRunId, resultId } = decision
  forcePassSubmitting.value = true
  try {
    const withDetail = activeNav.value === 'system' && systemId.value === id
    if (withDetail) systemsError.value = ''
    await applySystemsRefresh(id, { withDetail })
    if (!withDetail || workbenchUnmounted || systemId.value !== id || systemsError.value || runsError.value) return
    if (!runs.value.some(run => run.id === resultId && reviewDomainOf(run.review_domain || run.domain) === reviewDomainOf(domain))) return
    committedDecisions.value.delete(baseRunId)
    if (activeNav.value === 'system' && scopedDomain.value === domain && runId.value === baseRunId) {
      await selectRun(resultId)
    }
  } catch (error) {
    if (systemId.value === id) systemsError.value = readError(error, '最新结果尚未加载。')
  } finally {
    forcePassSubmitting.value = false
  }
}

const downloadContext = computed(() => {
  if (activeNav.value !== 'system' || activeTab.value !== 'report' || isAggregate.value || !runId.value
    || resolvingHistory.value || runsLoading.value || detailError.value || selectedRun.value?.id !== runId.value) return null
  return { systemId: systemId.value, runId: runId.value }
})
const { downloadReport, downloadError, downloading } = useReportDownloads(downloadContext, () => appProps.interactionPaused)

// 域集合变化（换系统、新增材料域、域被移除）后把范围收拢到仍可选的值：
// 单域系统锁定到那一个域；从单域变成多域或系统新增了域，都回到「全部域」看汇总，否则刚登记的域在统计里看不到。
watch(displacedRun, change => {
  if (!change || activeNav.value !== 'system' || isAggregate.value || loadingSelection) return
  const domain = reviewDomainLabel(change.domain)
  if (!change.to) {
    missingRound.value = `${domain}第 ${change.from} 轮已移除，请选择最新结果。`
    return
  }
  showToast({
    title: '审核历史已更新',
    message: `${domain}第 ${change.from} 轮已移除，已定位到该域第 ${change.to} 轮。`,
    tone: 'warn', icon: Clock3,
  })
}, { flush: 'sync' })

watch(reviewScopeOptions, (options, previous) => {
  if (activeNav.value !== 'system' || !options.length || !systemId.value || loadingSelection || runsLoading.value || detailError.value) return
  const values = options.map((option) => option.value)
  const before = previous?.length || 0
  if (!values.includes(reviewScope.value)) {
    changeReviewScope(values.includes('all') ? 'all' : values[0])
    return
  }
  // 首次进入详情由入口读取汇总，域集合后续变化才由这里刷新。
  if (before > 0 && options.length > before && reviewScope.value === 'all') changeReviewScope('all')
})

watch([systemId, runId, reviewScope], () => {
  if (reportFocusItem.value && (isAggregate.value || reportFocusItem.value.runId !== runId.value)) reportFocusItem.value = null
  forcePassConfirming.value = false
  forcePassTarget.value = null
  forcePassReason.value = ''
})

// 选中系统变化只重置本地视图状态。详情数据由打开详情的入口（导航、抽屉、任务/时间线跳转）
// 显式加载，避免在概览或设置页被默认系统顺带预取。
watch(systemId, () => {
  fieldsItem.value = null
  evidenceItem.value = null
  forcePassConfirming.value = false
  reviewMode.value = 'aggregate'
  clearSystemReview()
  if (activeNav.value === 'system') activeTab.value = 'report'
}, { flush: 'sync' })

const hasBlockingOverlay = computed(() => Boolean(
  uploadChecklistOpen.value
  || uploadTemplateOpen.value
  || uploadOpen.value
  || evidenceItem.value
  || fieldsItem.value
  || settingsPending.value,
))

watch(hasBlockingOverlay, (blocked) => {
  if (blocked && paletteOpen.value) paletteOpen.value = false
})

function handleGlobalShortcut(event) {
  if (event.defaultPrevented || event.isComposing || appProps.interactionPaused) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    if (!paletteOpen.value) {
      if (hasBlockingOverlay.value || navOpen.value || event.target?.isContentEditable
        || event.target?.closest?.('input, textarea, select, [role="textbox"]')
        || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return
    }
    event.preventDefault()
    paletteOpen.value = !paletteOpen.value
  }
}

// 系统列表与审核任务互不依赖，首屏并行发起，避免串行等待。
// 首屏只取登记簿与任务列表：不自动选中默认系统，因此概览/设置不会带出历史、报告、汇总或检查项。
onMounted(async () => {
  window.addEventListener('keydown', handleGlobalShortcut)
  await Promise.all([loadSystems(), startReviewTasks()])
  // 首屏数据就绪后再处理上次没走完的上传：注册任务会刷新活动任务列表，
  // 与首刷并行会互相覆盖。
  if (!workbenchUnmounted) await recoverUploadSession()
})

onBeforeUnmount(() => {
  workbenchUnmounted = true
  window.removeEventListener('keydown', handleGlobalShortcut)
  clearTimeout(toastTimer)
})
</script>
