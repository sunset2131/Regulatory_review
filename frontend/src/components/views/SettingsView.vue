<template>
  <section class="settings-shell min-w-0" :data-viewer="viewing" aria-labelledby="settings-title">
    <header class="settings-header-row">
      <div class="flex min-w-0 flex-wrap items-center gap-2.5">
        <h1 id="settings-title" class="page-title">
          设置
        </h1>

        <div v-if="settings" class="flex flex-wrap items-center gap-1.5">
          <Badge v-if="viewing" variant="info"><LockKeyhole aria-hidden="true" />只读</Badge>
          <Badge variant="secondary">审核 AI {{ reviewAiReady ? '已配置' : '配置不全' }}</Badge>
          <Badge variant="secondary">SMTP {{ mailReady ? '已配置' : '配置不全' }}</Badge>
          <Badge v-if="totalPendingCount > 0" variant="warn">{{ totalPendingCount }} 项待生效</Badge>
          <Badge v-if="dirty" variant="info">{{ handoffDirty ? '联动设置未保存' : edits.length + ' 项未保存' }}</Badge>
        </div>
      </div>

      <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <div class="relative flex w-full min-w-0 items-center sm:w-60" :class="{ 'max-sm:flex-1': viewing }">
          <label for="settings-search" class="sr-only">查找设置</label>
          <Search class="pointer-events-none absolute left-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            id="settings-search"
            ref="searchInput"
            v-model="search"
            type="search"
            placeholder="搜索配置名称或变量名"
            class="scroll-m-4 pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden"
            :disabled="!settings"
          />
          <Button
            v-if="search"
            type="button"
            variant="ghost"
            size="icon-sm"
            class="absolute right-0.5 text-muted-foreground"
            aria-label="清空搜索"
            @click="clearSearch"
          >
            <X aria-hidden="true" />
          </Button>
        </div>

        <AccountAccess v-if="!viewing" />
        <Button v-else type="button" variant="outline" :disabled="Boolean(busy)" @click="load">
          <RefreshCw data-icon="inline-start" aria-hidden="true" />刷新
        </Button>
        <Button v-if="!viewing" type="button" variant="outline" @click="openHistory">
          <History :size="14" />
          <span>修改历史</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          v-if="!viewing && groupKey !== 'asset_handoff'"
          :disabled="Boolean(busy) || dirty"
          :title="dirty ? '保存或取消修改后即可重新读取 .env' : '重新读取服务器 .env 文件'"
          @click="reload"
        >
          <RefreshCw aria-hidden="true" />
          <span>{{ busy === 'reload' ? '读取中…' : '重新读取' }}</span>
        </Button>
      </div>
    </header>

    <!-- 顶部全局状态/报错条 -->
    <div v-if="reloadProblem" ref="reloadAlert" tabindex="-1" class="mt-3">
      <Alert variant="destructive" class="[overflow-wrap:anywhere]">
        <AlertCircle aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="font-medium">{{ reloadProblem.message }}</p>
          <ul v-if="Object.keys(reloadProblem.fields).length" class="mt-1 list-inside list-disc space-y-0.5 text-xs">
            <li v-for="(message, key) in reloadProblem.fields" :key="key">
              <code class="rounded bg-rose-100/80 px-1 py-0.5 font-mono">{{ key }}</code> {{ message }}
            </li>
          </ul>
        </div>
      </Alert>
    </div>

    <Alert
      v-else-if="reloadStatus?.status && reloadStatus.status !== 'ok' || reloadStatus?.message"
      class="mt-3 [overflow-wrap:anywhere]"
      variant="info"
      role="status"
    >
      <CheckCircle2 aria-hidden="true" />
      <span>
        <strong class="font-semibold">.env 重载：</strong>
        {{ reloadStatus.message || resultStatus(reloadStatus.status) }}
      </span>
    </Alert>

    <!-- 搜索结果浮层列表 -->
    <section v-if="keyword" aria-label="搜索结果" class="mt-3">
      <Card class="gap-0 p-2.5">
        <div class="flex items-center justify-between px-2 pb-1.5 text-xs text-slate-500">
          <span>匹配结果</span>
          <span class="num font-semibold text-slate-700">{{ matches.length }} 项</span>
        </div>
        <p v-if="!matches.length" class="px-2 py-3 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]" role="status">
          没有找到匹配“{{ search.trim() }}”的设置项。
        </p>
        <ul v-else class="max-h-60 divide-y divide-slate-100 overflow-y-auto">
          <li v-for="match in matches" :key="`${match.group.key}-${match.field.key}`">
            <Button
              type="button"
              variant="ghost"
              class="w-full justify-between gap-3 px-2.5 py-2 text-left whitespace-normal"
              :disabled="pendingOperation"
              @click="openMatch(match)"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{{ match.field.label || match.field.key }}</span>
                  <Badge variant="info">{{ groupLabel(match.group.key) }}</Badge>
                </div>
                <code class="mt-0.5 block font-mono text-xs text-slate-500 [overflow-wrap:anywhere]">{{ match.field.key }}</code>
              </div>
              <ChevronRight :size="14" class="shrink-0 text-slate-400" />
            </Button>
          </li>
        </ul>
      </Card>
    </section>

    <div class="settings-workbench">
      <!-- 桌面端左侧粘性配置项导航 -->
      <nav class="settings-subnav hidden lg:block" aria-label="设置分组">
        <div class="mb-2 flex items-center justify-between px-2 pt-0.5">
          <span class="text-xs font-semibold tracking-wide text-muted-foreground">配置项</span>
          <Badge variant="neutral" class="num">{{ Object.keys(SETTINGS_GROUPS).length }}</Badge>
        </div>

        <div class="flex flex-col gap-1">
          <Button
            v-for="(label, key) in SETTINGS_GROUPS"
            :key="key"
            type="button"
            variant="ghost"
            class="settings-subnav__item w-full gap-2.5 px-2.5 py-2.5"
            :data-active="key === groupKey"
            :aria-current="key === groupKey ? 'page' : undefined"
            :disabled="pendingOperation"
            @click="$emit('select-group', key)"
          >
            <component :is="GROUP_ICONS[key] || SlidersHorizontal" :size="15" class="settings-subnav__icon" />
            <span class="min-w-0 flex-1 text-left">
              <span class="block truncate text-sm font-semibold leading-snug">{{ groupLabel(key) }}</span>
              <span class="mt-0.5 block truncate text-xs leading-tight text-muted-foreground">{{ groupShortDesc(key) }}</span>
            </span>
            <span
              class="settings-subnav__dot"
              :class="groupDotClass(key)"
              :title="groupDotTitle(key)"
            />
          </Button>
        </div>
      </nav>

      <nav class="flex flex-wrap gap-1.5 lg:hidden" aria-label="设置分组">
        <Button
          v-for="(label, key) in SETTINGS_GROUPS"
          :key="key"
          type="button"
          :variant="key === groupKey ? 'secondary' : 'outline'"
          size="sm"
          :aria-current="key === groupKey ? 'page' : undefined"
          :class="key === groupKey && 'border-[var(--color-primary-border)] bg-[var(--color-primary-soft)] text-[var(--color-primary-active)]'"
          :disabled="pendingOperation"
          @click="$emit('select-group', key)"
        >
          <component :is="GROUP_ICONS[key] || SlidersHorizontal" :size="13" />
          {{ groupLabel(key) }}
        </Button>
      </nav>

      <div class="flex min-w-0 flex-col gap-3.5" :aria-busy="Boolean(busy)">
        <!-- 加载骨架屏 -->
        <Card v-if="!settings && !loadError" class="gap-4 p-4 sm:p-5" role="status" aria-label="正在读取设置">
          <div class="flex items-center gap-3 border-b border-slate-100 pb-3">
            <Skeleton class="size-8 rounded-lg" />
            <div class="space-y-1.5">
              <Skeleton class="h-4 w-32 rounded" />
              <Skeleton class="h-3 w-56 rounded" />
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div v-for="n in 4" :key="n" class="space-y-1.5">
              <Skeleton class="h-3.5 w-24 rounded" />
              <Skeleton class="h-9 w-full rounded-lg" />
            </div>
          </div>
        </Card>

        <!-- 加载失败 -->
        <Alert v-if="loadError" variant="destructive" class="flex flex-wrap items-center justify-between gap-2">
          <span class="flex items-center gap-2">
            <AlertCircle :size="15" class="shrink-0 text-rose-500" />
            {{ loadError }}
          </span>
          <Button type="button" variant="outline" :disabled="Boolean(busy)" @click="load">
            <RefreshCw :size="13" />
            重新读取设置
          </Button>
        </Alert>

        <!-- 空分组 -->
        <Card v-if="settings && viewing && groupKey === 'asset_handoff'" class="flex-row items-center gap-3 p-5">
          <div class="settings-card__icon"><Link2 aria-hidden="true" /></div>
          <div>
            <h2 class="font-semibold">资产平台联动</h2>
            <p class="mt-1 text-sm text-muted-foreground">仅管理员可查看和管理交接令牌与授权范围。</p>
          </div>
        </Card>
        <AssetHandoffSettings v-else-if="settings && groupKey === 'asset_handoff'"
          @dirty="handoffDirty = $event" @pending="handoffPending = $event" @enabled="handoffEnabled = $event" />
        <Card v-else-if="settings && !group" class="p-8 text-center text-sm text-muted-foreground">
          该分组当前没有可用设置。
        </Card>

        <template v-if="group">
          <!-- 保存冲突/错误提示 -->
          <div v-if="saveError" ref="saveAlert" tabindex="-1">
            <Alert variant="destructive" class="[overflow-wrap:anywhere]">
              <AlertCircle aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="font-medium">{{ saveError.message }}</p>
                <div v-if="saveError.conflict" class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span>草稿已保留。重新读取后请核对最新值，再保存修改。</span>
                  <Button type="button" variant="outline" :disabled="Boolean(busy)" @click="load">
                    重新读取并保留草稿
                  </Button>
                </div>
              </div>
            </Alert>
          </div>

          <!-- 保存成功通知 -->
          <Alert v-if="saveNotice" variant="success" role="status">
            <CheckCircle2 aria-hidden="true" />
            <span>{{ saveNotice.message || SAVE_MESSAGES[saveNotice.section] }}</span>
          </Alert>

          <!-- 部署形态 + 容器托管参数（只读字段独立于编辑区） -->
          <DeploymentOverview
            v-if="groupKey === 'deployment'"
            :mode="deploymentMode"
            :fields="managedFields"
          />

          <section
            v-for="(section, sIndex) in sections"
            :key="section.key"
            :aria-labelledby="`settings-section-${section.key}`"
          >
            <Card class="gap-0 overflow-visible p-4 sm:p-5">
              <header class="settings-card__head">
                <div class="flex min-w-0 items-start gap-3">
                  <div class="settings-card__icon">
                    <component :is="GROUP_ICONS[groupKey] || SlidersHorizontal" :size="16" />
                  </div>
                  <div class="min-w-0">
                    <h2 :id="`settings-section-${section.key}`" class="text-base font-semibold leading-snug">
                      {{ sections.length === 1 ? sectionSingleTitle(groupKey) : `${groupLabel(groupKey)} · ${section.title}` }}
                    </h2>
                    <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {{ sectionDescription(section.key) }}
                    </p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <Badge v-if="sIndex === 0 && pendingFields" variant="warn">
                    {{ pendingFields }} 项待生效{{ pendingAction }}
                  </Badge>
                  <Button
                    v-if="sectionEditCount(section.key) > 0 || (section === sections.at(-1) && dirty)"
                    type="button"
                    variant="ghost"
                    :disabled="!dirty || Boolean(busy)"
                    @click="discard"
                  >
                    <RotateCcw :size="13" />
                    <span>取消修改</span>
                  </Button>
                  <Button
                    type="button"
                    v-if="!viewing"
                    :disabled="saveDisabled(section.key)"
                    @click="save(section.key)"
                  >
                    {{ busy === 'save' && sectionEditCount(section.key) ? '保存中…' : saveLabel(section.key) }}
                  </Button>
                </div>
              </header>

              <div v-if="sIndex === 0" class="mb-4 flex flex-wrap items-start gap-x-8 gap-y-3 text-xs leading-5">
                <dl class="flex min-w-0 flex-col gap-1">
                  <dt class="text-muted-foreground">当前生效来源</dt>
                  <dd class="flex flex-wrap gap-x-3 gap-y-1" data-settings-sources>
                    <span v-for="[label, count] in sourceCounts" :key="label">{{ label }} {{ count }} 项</span>
                  </dd>
                </dl>
                <dl v-if="!viewing && hasTest" class="flex min-w-0 flex-1 basis-56 flex-col gap-1" data-settings-test-summary>
                  <dt class="text-muted-foreground">本页最近测试</dt>
                  <dd v-if="busy === 'test'" role="status">正在测试…</dd>
                  <dd v-else-if="lastTest" class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Badge :variant="testPassed ? 'ok' : 'bad'">{{ testPassed ? '通过' : testOutcome ? '未通过' : '请求异常' }}</Badge>
                    <span>{{ testTarget }} · {{ lastTest.mode === 'draft' ? '草稿' : '已存值' }}</span>
                    <time :datetime="lastTest.receivedAt" title="本页收到响应的北京时间" class="num">
                      {{ historyDate(lastTest.receivedAt) }}
                    </time>
                  </dd>
                  <dd v-else>暂无当前配置的测试结果</dd>
                </dl>
                <Button v-if="!viewing && hasTest" type="button" variant="outline" size="sm" class="self-center"
                  :disabled="testDisabled" @click="focusTest">前往测试</Button>
              </div>

              <div class="flex flex-col gap-4">
                <div v-for="block in section.blocks" :key="block.key" class="flex flex-col gap-4">
                  <h3 v-if="block.title" class="border-t border-slate-100 pt-3.5 text-[14px] font-semibold text-[color:var(--color-ink-soft)]">
                    {{ block.title }}
                  </h3>

                  <ReadingCapabilities v-if="block.title === '图文阅读'" :viewer="viewing" :key="group.effective_version" />
                  <div v-if="block.common.length" class="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                    <SettingsField
                      v-for="field in block.common"
                      :key="field.key"
                      :field="field"
                      :draft="drafts[field.key]"
                      :error="fieldError(field.key)"
                      :busy="Boolean(busy)"
                      :viewer="viewing"
                      :force-locked="serviceFieldLocked(field)"
                      @change="handleFieldChange(field.key, $event)"
                    />
                  </div>

                  <div v-if="!viewing && block.key.endsWith('-service') && servicePairingWarning" class="settings-note flex-wrap" role="status">
                    <Info :size="14" class="mt-0.5 shrink-0 text-amber-500" />
                    <span class="min-w-0 flex-1">{{ servicePairingWarning }}</span>
                    <Button
                      v-if="canRestoreServicePair"
                      type="button"
                      variant="link"
                      class="w-full justify-start p-0 text-xs whitespace-normal sm:w-auto"
                      :disabled="Boolean(busy)"
                      @click="restoreServicePair"
                    >
                      地址与 Token 一起恢复文件配置
                    </Button>
                  </div>

                  <div v-if="!viewing && block.key.endsWith('-service') && serviceReuseNote" class="settings-note flex-wrap" role="status">
                    <Info :size="14" class="mt-0.5 shrink-0 text-slate-400" />
                    <span class="min-w-0 flex-1">{{ serviceReuseNote }}</span>
                  </div>

                  <!-- 高级参数子面板（轻量化展开，无厚重嵌套框） -->
                  <details
                    v-if="block.advanced.length"
                    class="settings-subpanel"
                    :open="expanded[block.key]"
                    @toggle="expanded[block.key] = $event.target.open"
                  >
                    <summary class="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm font-semibold text-[color:var(--color-ink-soft)] hover:text-[color:var(--color-ink)]">
                      <span class="inline-flex items-center gap-1.5">
                        <ChevronRight
                          :size="14"
                          class="text-slate-400"
                          :class="expanded[block.key] && 'rotate-90 text-[color:var(--color-primary)]'"
                        />
                        <span>高级参数</span>
                        <span class="num rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                          {{ block.advanced.length }}
                        </span>
                      </span>
                      <span class="text-xs font-normal text-muted-foreground">
                        {{ expanded[block.key] ? '点击收起' : block.title === '图文阅读' ? '图片质量、工作表与 PDF' : '展开配置并发、超时与高级项' }}
                      </span>
                    </summary>
                    <div class="mt-3.5 grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
                      <SettingsField
                        v-for="field in block.advanced"
                        :key="field.key"
                        :field="field"
                        :draft="drafts[field.key]"
                        :error="fieldError(field.key)"
                        :busy="Boolean(busy)"
                        :viewer="viewing"
                        :force-locked="serviceFieldLocked(field)"
                        @change="handleFieldChange(field.key, $event)"
                      />
                    </div>
                  </details>
                </div>
              </div>
            </Card>
          </section>

          <!-- 通用文档解析服务连接测试 -->
          <section
            v-if="!viewing && groupKey === 'document_tools' && serviceFields.length"
            aria-labelledby="settings-document-service-test-title"
          >
            <Card class="gap-0 overflow-visible p-4 sm:p-5">
              <header class="settings-card__head">
                <div class="flex min-w-0 items-start gap-3">
                  <div class="settings-card__icon">
                    <ServerCog :size="16" />
                  </div>
                  <div class="min-w-0">
                    <h2 id="settings-document-service-test-title" class="text-base font-semibold leading-snug">
                      文档服务连接测试
                    </h2>
                    <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      先检查服务状态，再用合成的 DOCX 验证 Token 和解析结果。不会保存修改或发送真实材料。
                    </p>
                  </div>
                </div>
                <Badge :variant="serviceConfigured ? 'ok' : 'neutral'">
                  当前配置：{{ serviceStateLabel }}
                </Badge>
              </header>

              <div class="mt-3 flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  :disabled="testDisabled || (serviceTestMode === 'draft' && !documentServiceDirty)"
                  @click="testDocumentService"
                >
                  <FlaskConical :size="14" class="text-[color:var(--color-primary)]" />
                  <span>{{ busy === 'test' ? '测试中…' : '测试连接' }}</span>
                </Button>

                <div class="relative inline-flex items-center">
                  <label for="settings-service-test-mode" class="sr-only">文档服务测试配置来源</label>
                  <SettingsSelect
                    id="settings-service-test-mode"
                    v-model="serviceTestMode"
                    size="sm"
                    :options="serviceTestModeOptions"
                    :disabled="Boolean(busy)"
                  />
                </div>

                <span class="text-xs text-muted-foreground">
                  {{ documentServiceDirty ? '保存请使用上方「保存」；当前草稿可直接测试。' : '修改服务地址或 Token 后可测试当前草稿。' }}
                </span>
              </div>

              <div v-if="testError?.probe === DOCUMENT_SERVICE_PROBE" ref="serviceTestAlert" tabindex="-1" class="mt-3">
                <Alert variant="destructive" class="[overflow-wrap:anywhere]">
                  <AlertCircle aria-hidden="true" />
                  <span>{{ testError.message }}</span>
                </Alert>
              </div>

              <Alert
                v-if="testOutcome?.probe === DOCUMENT_SERVICE_PROBE"
                class="mt-3 break-words"
                :variant="testOutcomeVariant"
                role="status"
              >
                <div class="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 v-if="isSuccessStatus(testOutcome.status)" :size="14" class="shrink-0 text-emerald-600" />
                  <AlertCircle v-else :size="14" class="shrink-0 text-rose-500" />
                  <span>
                    通用文档解析服务 ·
                    {{ testOutcome.mode === 'draft' ? '当前草稿' : '已保存设置' }} ·
                    {{ resultStatus(testOutcome.status) }}
                  </span>
                </div>
                <p v-if="testOutcome.message" class="mt-1 leading-relaxed opacity-90">{{ testOutcome.message }}</p>
                <p v-if="testOutcome.code || testOutcome.request_id" class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs opacity-90">
                  <span v-if="testOutcome.code">错误码 <code class="font-mono">{{ testOutcome.code }}</code></span>
                  <span v-if="testOutcome.request_id">请求 ID <code class="font-mono [overflow-wrap:anywhere]">{{ testOutcome.request_id }}</code></span>
                </p>
              </Alert>
            </Card>
          </section>

          <section
            v-if="!viewing && TEST_LABELS[groupKey]"
            aria-labelledby="settings-test-title"
          >
            <Card class="gap-0 overflow-visible p-4 sm:p-5">
              <header class="settings-card__head">
                <div class="flex min-w-0 items-start gap-3">
                  <div class="settings-card__icon">
                    <FlaskConical :size="16" />
                  </div>
                  <div class="min-w-0">
                    <h2 id="settings-test-title" class="text-base font-semibold leading-snug">
                      连接测试
                    </h2>
                    <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      使用当前有效配置或运行时草稿发送最小化连通校验，仅验证连接、鉴权与参数可用性。
                    </p>
                  </div>
                </div>
              </header>

              <div class="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  :disabled="testDisabled || (testMode === 'draft' && !testableDirty)"
                  @click="runTest"
                >
                  <Sparkles v-if="groupKey === 'review_ai'" :size="14" class="text-[color:var(--color-primary)]" />
                  <FlaskConical v-else :size="14" class="text-[color:var(--color-primary)]" />
                  <span>{{ busy === 'test' ? '测试中…' : TEST_LABELS[groupKey] }}</span>
                </Button>

                <div class="relative inline-flex items-center">
                  <label for="settings-test-mode" class="sr-only">测试配置来源</label>
                  <SettingsSelect
                    id="settings-test-mode"
                    v-model="testMode"
                    size="sm"
                    :options="testModeOptions"
                    :disabled="Boolean(busy)"
                  />
                </div>

                <span
                  v-if="dirty && edits.some(({ field }) => settingsSection(field) !== 'live')"
                  class="text-xs text-muted-foreground"
                >
                  草稿测试仅覆盖运行时设置，文件设置请先保存。
                </span>
              </div>

              <div
                v-if="testError && testError.probe !== DOCUMENT_SERVICE_PROBE"
                ref="testAlert"
                class="mt-3"
                tabindex="-1"
              >
                <Alert variant="destructive">
                  <AlertCircle aria-hidden="true" />
                  <span>{{ testError.message }}</span>
                </Alert>
              </div>

              <Alert
                v-if="testOutcome && testOutcome.probe !== DOCUMENT_SERVICE_PROBE"
                class="mt-3 break-words"
                :variant="testOutcomeVariant"
                role="status"
              >
                <div class="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 v-if="isSuccessStatus(testOutcome.status)" :size="14" class="shrink-0 text-emerald-600" />
                  <AlertCircle v-else :size="14" class="shrink-0 text-rose-500" />
                  <span>
                    {{ testOutcome.mode === 'draft' ? '当前运行时草稿' : '已保存设置' }} ·
                    {{ testOutcome.sentMail ? '测试邮件' : TEST_LABELS[groupKey] }} ·
                    {{ resultStatus(testOutcome.status) }}
                  </span>
                </div>
                <p v-if="testOutcome.message" class="mt-1 leading-relaxed opacity-90">{{ testOutcome.message }}</p>
              </Alert>
            </Card>
          </section>

          <section v-if="!viewing && groupKey === 'mail'" aria-labelledby="settings-mail-title">
            <Card class="gap-0 overflow-visible p-4 sm:p-5">
              <header class="settings-card__head">
                <div class="flex min-w-0 items-start gap-3">
                  <div class="settings-card__icon">
                    <Send :size="15" />
                  </div>
                  <div class="min-w-0">
                    <h2 id="settings-mail-title" class="text-base font-semibold">发送测试</h2>
                    <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      立即使用上方所选配置发送一封真实测试邮件，请填写部署允许的测试邮箱地址。
                    </p>
                  </div>
                </div>
              </header>

              <Field class="gap-2.5" :data-invalid="Boolean(recipientError)">
                <FieldLabel for="settings-test-recipient">测试收件地址</FieldLabel>
                <Input
                  id="settings-test-recipient"
                  ref="recipientInput"
                  v-model.trim="recipient"
                  type="email"
                  required
                  placeholder="收件人邮箱，例如 operator@example.com"
                  :disabled="Boolean(busy)"
                  :aria-invalid="Boolean(recipientError)"
                  :aria-describedby="recipientError ? 'settings-recipient-error' : undefined"
                  autocomplete="off"
                />
                <div class="flex flex-wrap items-center gap-2.5">
                  <Button type="button" variant="outline" :disabled="testDisabled" @click="sendTestMail">
                    <Send :size="13" />
                    <span>发送测试邮件</span>
                  </Button>
                  <FieldError v-if="recipientError" id="settings-recipient-error">{{ recipientError }}</FieldError>
                </div>
              </Field>
            </Card>
          </section>
          <!-- 审核与任务分组专属「报告材料覆盖联动映射」维护卡片 -->
          <CoverageMapCard v-if="!viewing && groupKey === 'review'" />
        </template>
      </div>
    </div>

    <!-- 修改历史侧滑抽屉 -->
    <Teleport v-if="!viewing" to="body">
      <dialog
        ref="historyDialog"
        class="overlay-enter settings-history m-0 ml-auto h-dvh max-h-none w-full max-w-xl border-0 border-l border-slate-200/85 bg-white p-0 text-slate-800 shadow-2xl"
        aria-labelledby="settings-history-title"
        @click.self="closeHistory"
      >
        <div class="flex h-full flex-col">
          <header class="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-4">
            <div class="flex items-center gap-2.5">
              <div class="settings-card__icon">
                <History :size="16" />
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <h2 id="settings-history-title" class="text-[16px] font-bold text-[color:var(--color-ink)]">修改历史</h2>
                  <Badge v-if="history" variant="neutral" class="num">共 {{ history.total }} 条</Badge>
                </div>
                <p class="text-xs text-muted-foreground">追踪页面设置与 .env 文件的变更审计记录</p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="关闭修改历史"
              autofocus
              @click="closeHistory"
            >
              <X :size="17" />
            </Button>
          </header>

          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-[color:var(--color-canvas)] px-5 py-2.5">
            <div class="relative inline-flex items-center">
              <label for="settings-history-group" class="sr-only">分组筛选</label>
              <SettingsSelect
                id="settings-history-group"
                v-model="historyGroup"
                size="sm"
                class="min-w-[160px]"
                :options="historyGroupOptions"
                @change="showHistoryPage(0)"
              />
            </div>
            <Button type="button" variant="outline" :disabled="historyLoading" @click="showHistoryPage(historyOffset)">
              <RefreshCw aria-hidden="true" />
              <span>刷新</span>
            </Button>
          </div>

          <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5">
            <div v-if="historyLoading" class="space-y-2.5" role="status" aria-label="正在读取修改历史">
              <Skeleton v-for="n in 4" :key="n" class="h-20 rounded-xl" />
            </div>

            <Alert v-else-if="historyError" variant="destructive" class="flex items-center justify-between gap-2">
              <span>{{ historyError }}</span>
              <Button type="button" variant="outline" @click="showHistoryPage(historyOffset)">重试</Button>
            </Alert>

            <template v-else-if="history">
              <div v-if="!history.items.length" class="settings-note justify-center py-8">
                当前筛选条件下暂无修改记录。
              </div>

              <ul v-else class="space-y-2.5">
                <li
                  v-for="item in history.items"
                  :key="item.id"
                  class="rounded-xl border border-slate-200/80 bg-[color:var(--color-canvas)]/70 p-3.5 [overflow-wrap:anywhere]"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <Badge variant="info">{{ groupLabel(item.group) }}</Badge>
                      <span class="text-sm font-semibold text-[color:var(--color-ink)]">{{ historyAction(item.action) }}</span>
                    </div>
                    <time class="num text-xs text-muted-foreground" :datetime="item.created_at">
                      {{ historyDate(item.created_at) }}
                    </time>
                  </div>
                  <div v-if="item.keys?.length" class="mt-2 flex flex-wrap gap-1">
                    <code
                      v-for="keyName in item.keys"
                      :key="keyName"
                      class="rounded-md border border-slate-200/80 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-600"
                    >
                      {{ keyName }}
                    </code>
                  </div>
                  <p class="mt-2 text-xs text-muted-foreground">
                    {{ settingsSourceLabel(item.source) }}<span v-if="item.client"> · {{ item.client }}</span>
                  </p>
                </li>
              </ul>
            </template>
          </div>

          <footer
            v-if="history && history.total > SETTINGS_HISTORY_LIMIT"
            class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-[color:var(--color-canvas)] px-5 py-3 text-xs text-slate-600"
          >
            <span class="num">
              第 {{ historyOffset + 1 }}–{{ Math.min(historyOffset + SETTINGS_HISTORY_LIMIT, history.total) }} 条，共 {{ history.total }} 条
            </span>
            <div class="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                :disabled="historyOffset === 0 || historyLoading"
                @click="showHistoryPage(historyOffset - SETTINGS_HISTORY_LIMIT)"
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"
                :disabled="historyOffset + SETTINGS_HISTORY_LIMIT >= history.total || historyLoading"
                @click="showHistoryPage(historyOffset + SETTINGS_HISTORY_LIMIT)"
              >
                下一页
              </Button>
            </div>
          </footer>
        </div>
      </dialog>
    </Teleport>
  </section>
</template>

<script setup>
import ReadingCapabilities from './ReadingCapabilities.vue'
import AccountAccess from './AccountAccess.vue'
import { computed, nextTick, onMounted, ref, toRef, watch } from 'vue'
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ChevronRight,
  FileText,
  FlaskConical,
  History,
  LockKeyhole,
  Info,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ServerCog,
  Link2,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-vue-next'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import SettingsField from './SettingsField.vue'
import AssetHandoffSettings from './AssetHandoffSettings.vue'
import SettingsSelect from './SettingsSelect.vue'
import CoverageMapCard from './CoverageMapCard.vue'
import DeploymentOverview from './DeploymentOverview.vue'
import {
  DOCUMENT_SERVICE_FIELDS, DOCUMENT_SERVICE_PROBE, SETTINGS_DEPLOYMENT_MODES, SETTINGS_GROUPS, SETTINGS_HISTORY_LIMIT,
  SETTINGS_MANAGED_SECTION, documentServiceFieldLocked, documentServicePairingHint, isDocumentServiceField,
  settingsDeploymentMode, settingsFieldReadOnly, settingsPending, settingsSection, settingsSourceLabel, useSettings,
} from '../../composables/useSettings'

const props = defineProps({ groupKey: { type: String, required: true }, viewer: Boolean })
const emit = defineEmits(['select-group', 'dirty', 'pending'])
const {
  settings, group, drafts, edits, dirty: fieldDirty, testableDirty, documentServiceDirty, busy, loadError, saveError, saveNotice,
  reloadError, reloadStatus, testOutcome, testError, history, historyLoading, historyError, setDraft, discard, load, save,
  reload, test, loadHistory,
} = useSettings(toRef(props, 'groupKey'), props.viewer)
const viewing = computed(() => props.viewer || settings.value?.read_only === true)
const handoffDirty = ref(false)
const handoffPending = ref(false)
const handoffEnabled = ref(null)
const dirty = computed(() => fieldDirty.value || handoffDirty.value)

const GROUP_ICONS = {
  review_ai: Sparkles,
  mail: Mail,
  notifications: Bell,
  document_tools: FileText,
  asset_handoff: Link2,
  review: SlidersHorizontal,
  deployment: ServerCog,
}

const GROUP_SHORT_DESC = {
  review_ai: '模型连接与密钥',
  mail: 'SMTP 与认证配置',
  notifications: '审后邮件提醒开关',
  document_tools: '解析服务地址与凭证',
  asset_handoff: '交接令牌与只读权限',
  review: '并发、限流与材料分类',
  deployment: '端口、目录与数据库',
}

const GROUP_FULL_DESC = {
  review_ai: '用于材料提取、语义核查与报告摘要，保存后立即生效。',
  mail: '配置发信 SMTP 服务器、端口加密方式与登录凭据。',
  notifications: '控制审核完成或人工确认通过后的邮件通知投递策略。',
  document_tools: '配置解析服务的内网地址与访问 Token。仅切换协议且目标不变时可沿用页面保存的 Token。',
  review: '控制单任务并发、上传体积上限、ZIP 文件名编码与超时保护。',
  deployment: '管理服务监听地址、数据存储目录与 PostgreSQL 连接参数。',
}

const TEST_LABELS = {
  review_ai: '测试 AI 连接',
  mail: '测试 SMTP 连接',
}
const ACTION_LABELS = {
  set: '更新设置', restore_file: '恢复文件配置', save: '保存设置', reload: '重载 .env', reload_env: '重载 .env',
  runtime: '保存运行时设置', file: '保存文件设置',
}
const SECTION_TITLES = { live: '运行时设置', standby: '部署环境备用值', file: '文件设置 (.env)' }
const SAVE_MESSAGES = {
  live: '运行时设置已保存并生效。',
  standby: '备用值已写入 .env，现用值仍由部署环境控制。',
  file: '已写入 .env，请按字段提示完成重启或重新构建。',
}
const RESULT_LABELS = {
  ok: '成功', success: '成功', passed: '通过', reloaded: '已重载', unchanged: '配置无变更',
  error: '失败', failed: '失败', timeout: '超时', unavailable: '服务不可用',
  auth_failed: '认证失败', unreachable: '无法连接', model_unavailable: '模型不可用', pending: '等待处理',
  invalid_recipient: '收件地址无效', invalid_target: '连接目标无效', not_configured: '配置不完整',
  invalid_config: '配置无效', busy: '服务繁忙', protocol_error: '响应不符合约定',
  rate_limited: '请求频率过高', unsupported: '测试不可用',
}
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })

const search = ref('')
const keyword = computed(() => search.value.trim().toLowerCase())
const expanded = ref({})
const testMode = ref('saved')
const serviceTestMode = ref('saved')
const recipient = ref('')
const recipientInput = ref(null)
const searchInput = ref(null)
const saveAlert = ref(null)
const testAlert = ref(null)
const serviceTestAlert = ref(null)
const reloadAlert = ref(null)
const historyDialog = ref(null)
const historyGroup = ref('')
const historyOffset = ref(0)

const pendingOperation = computed(() => handoffPending.value || Boolean(busy.value && busy.value !== 'load'))
const testModeOptions = computed(() => [
  { value: 'saved', label: '已保存设置' },
  { value: 'draft', label: '当前运行时草稿', disabled: !testableDirty.value },
])
const serviceTestModeOptions = computed(() => [
  { value: 'saved', label: '已保存设置' },
  { value: 'draft', label: '当前草稿', disabled: !documentServiceDirty.value },
])
const serviceFields = computed(() => (group.value?.fields ?? []).filter(isDocumentServiceField))
const serviceUrlField = computed(() => serviceFields.value.find((field) => field.key === 'DOCUMENT_SERVICE_URL'))
const serviceTokenField = computed(() => serviceFields.value.find((field) => field.key === 'DOCUMENT_SERVICE_TOKEN'))
const serviceConfigured = computed(() => Boolean(
  serviceUrlField.value?.value && serviceTokenField.value?.secret_configured
))
const serviceStateLabel = computed(() => {
  if (!serviceUrlField.value && !serviceTokenField.value) return '未配置'
  if (serviceConfigured.value) return '已配置'
  if (!serviceUrlField.value?.value) return '缺少服务地址'
  return '缺少访问 Token'
})
const serviceRestorableFields = computed(() => serviceFields.value.filter((field) => (
  settingsSection(field) === 'live'
  && !serviceFieldLocked(field)
  && field.status !== 'deprecated'
  && settingsSourceLabel(field.source) === '页面设置'
)))
const canRestoreServicePair = computed(() => serviceRestorableFields.value.length === 2)
const servicePairingHint = computed(() => documentServicePairingHint({
  urlField: serviceUrlField.value,
  tokenField: serviceTokenField.value,
  urlDraft: serviceUrlField.value ? drafts.value[serviceUrlField.value.key] : undefined,
  tokenDraft: serviceTokenField.value ? drafts.value[serviceTokenField.value.key] : undefined,
}))
const servicePairingWarning = computed(() => servicePairingHint.value.warning)
const serviceReuseNote = computed(() => servicePairingHint.value.note)
const historyGroupOptions = computed(() => [
  { value: '', label: '全部分组' },
  ...Object.keys(SETTINGS_GROUPS).map((key) => ({ value: key, label: groupLabel(key) })),
])
const pendingFields = computed(() => group.value?.fields.filter(settingsPending).length ?? 0)
const pendingAction = computed(() => {
  const actions = group.value?.fields.filter(settingsPending).map(field => field.apply_action) || []
  const restart = actions.some(action => action === 'restart' || action === 'restart_and_rebuild')
  const rebuild = actions.some(action => action === 'rebuild' || action === 'restart_and_rebuild')
  return restart && rebuild ? ' · 需重启并重建' : restart ? ' · 需重启' : rebuild ? ' · 需重建' : ''
})
const sourceCounts = computed(() => {
  const counts = new Map()
  for (const field of group.value?.fields ?? []) {
    if (field.status === 'deprecated') continue
    const label = settingsFieldReadOnly(field) ? '部署托管' : settingsSourceLabel(field.source)
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return counts
})
const hasTest = computed(() => Boolean(TEST_LABELS[props.groupKey] || (props.groupKey === 'document_tools' && serviceFields.value.length)))
const testDisabled = computed(() => Boolean(busy.value || saveError.value?.conflict))
const lastTest = computed(() => {
  const result = testOutcome.value || testError.value
  return result?.group === props.groupKey && result.receivedAt ? result : null
})
const testPassed = computed(() => isSuccessStatus(testOutcome.value?.status))
const testTarget = computed(() => {
  if (lastTest.value?.probe === DOCUMENT_SERVICE_PROBE) return '文档服务连接'
  if (lastTest.value?.sentMail) return '测试邮件'
  return props.groupKey === 'mail' ? 'SMTP 连接' : '审核 AI 连接'
})
const totalPendingCount = computed(() => (settings.value?.groups ?? []).reduce((sum, item) => sum + item.fields.filter(settingsPending).length, 0))
const deploymentMode = computed(() => settingsDeploymentMode(settings.value))
const managedFields = computed(() => (group.value?.fields ?? []).filter(settingsFieldReadOnly))

const configured = field => field?.configured ?? Boolean(field?.value)
const reviewAiReady = computed(() => {
  const g = settings.value?.groups.find((item) => item.key === 'review_ai')
  if (!g) return false
  const byKey = Object.fromEntries(g.fields.map((f) => [f.key, f]))
  return Boolean(configured(byKey.AI_BASE_URL) && configured(byKey.AI_MODEL) && byKey.AI_API_KEY?.secret_configured)
})

const mailReady = computed(() => {
  const g = settings.value?.groups.find((item) => item.key === 'mail')
  if (!g) return false
  const byKey = Object.fromEntries(g.fields.map((f) => [f.key, f]))
  return configured(byKey.SMTP_HOST) && (configured(byKey.SMTP_FROM) || configured(byKey.SMTP_USERNAME))
})

const reloadProblem = computed(() => reloadError.value || (reloadStatus.value?.status === 'error' ? {
  message: reloadStatus.value.message || '重载失败，请检查 .env 后重试。',
  fields: reloadStatus.value.fields || {},
} : null))
const recipientError = computed(() => testError.value?.fields.recipient
  || (testOutcome.value?.sentMail && testOutcome.value.status === 'invalid_recipient' ? testOutcome.value.message : ''))
const matches = computed(() => {
  if (!keyword.value) return []
  const handoff = { key: 'asset_handoff', fields: [{ key: 'Token / IP / HTTP', label: '资产平台联动、令牌与只读授权' }] }
  return [...(settings.value?.groups ?? []), handoff].flatMap((item) => item.fields
    .filter((field) => [field.key, field.label, groupLabel(item.key)].some((text) => text?.toLowerCase().includes(keyword.value)))
    .map((field) => ({ group: item, field })))
})

// 部署分组的只读字段由部署总览卡片展示；其他分组若收到只读标记，
// 仍按原分区展示为只读行，避免字段消失在编辑区之外。
function settingsFieldBelongsTo(field, section) {
  if (settingsFieldReadOnly(field)) {
    return props.groupKey === 'deployment'
      ? section === SETTINGS_MANAGED_SECTION
      : section === (field.apply_action === 'live' ? 'live' : 'file')
  }
  return settingsSection(field) === section
}

const sections = computed(() => Object.keys(SECTION_TITLES).flatMap((key) => {
  const fields = (group.value?.fields ?? []).filter((field) => settingsFieldBelongsTo(field, key))
  if (!fields.length) return []
  const service = props.groupKey === 'document_tools' ? fields.filter(isDocumentServiceField) : []
  const local = fields.filter((field) => !service.includes(field))
  const blocks = [
    { key: `${key}-service`, title: service.length && local.length ? '通用文档解析服务' : '', fields: service },
    { key, title: service.length ? '图文阅读' : '', fields: local },
  ].filter((block) => block.fields.length).map((block) => {
    const commonFields = block.fields.filter((field) => !field.advanced || isDocumentServiceField(field))
    const advancedFields = block.fields.filter((field) => field.advanced && !isDocumentServiceField(field))
    const promoteAdvanced = commonFields.length === 0 && advancedFields.length > 0
    return {
      ...block,
      common: promoteAdvanced ? advancedFields : commonFields,
      advanced: promoteAdvanced ? [] : advancedFields,
    }
  })
  return [{ key, title: SECTION_TITLES[key], blocks }]
}))

const testOutcomeVariant = computed(() => {
  const status = testOutcome.value?.status
  if (isSuccessStatus(status)) return 'success'
  if (['pending', 'not_configured', 'invalid_config', 'busy', 'unsupported'].includes(status)) return 'warning'
  return 'destructive'
})

watch(dirty, (value) => emit('dirty', value), { flush: 'sync' })
watch(testableDirty, (value) => {
  if (!value) testMode.value = 'saved'
}, { flush: 'sync' })
watch(documentServiceDirty, (value) => {
  if (!value) serviceTestMode.value = 'saved'
}, { flush: 'sync' })
watch(pendingOperation, (value) => emit('pending', value), { flush: 'sync' })
watch(() => props.groupKey, () => {
  handoffDirty.value = false
  handoffPending.value = false
  expanded.value = {}
  testMode.value = 'saved'
  serviceTestMode.value = 'saved'
  recipient.value = ''
})
watch(saveError, (error) => focusError(error, saveAlert))
watch(testError, (error) => {
  if (!error) return
  if (error.probe === DOCUMENT_SERVICE_PROBE) {
    focusError(error, serviceTestAlert)
  } else if (!error.fields.recipient) {
    focusError(error, testAlert)
  }
})
watch(recipient, () => {
  if (testError.value?.sentMail || testError.value?.fields.recipient) testError.value = null
  if (testOutcome.value?.sentMail) testOutcome.value = null
})
watch(recipientError, async (error) => {
  if (!error) return
  await nextTick()
  recipientInput.value?.focus()
})
watch(reloadProblem, (error) => focusError(error, reloadAlert))
onMounted(load)

function isSuccessStatus(status) {
  return ['ok', 'success', 'passed', 'reloaded', 'unchanged'].includes(status)
}

function groupLabel(key) {
  return settings.value?.groups.find((item) => item.key === key)?.label || SETTINGS_GROUPS[key] || key
}

function groupShortDesc(key) {
  if (key === 'deployment' && deploymentMode.value) {
    return `${SETTINGS_DEPLOYMENT_MODES[deploymentMode.value].label} · 端口与目录`
  }
  return GROUP_SHORT_DESC[key]
}

function sectionSingleTitle(key) {
  const label = groupLabel(key)
  return /[A-Za-z0-9]$/.test(label) ? `${label} 配置` : `${label}配置`
}

function groupPendingCount(key) {
  const item = settings.value?.groups.find((entry) => entry.key === key)
  return item ? item.fields.filter(settingsPending).length : 0
}

function groupDotClass(key) {
  if (key === 'asset_handoff') return handoffEnabled.value ? 'is-on' : 'is-off'
  if (groupPendingCount(key) > 0) return 'is-warn'
  const item = settings.value?.groups.find((entry) => entry.key === key)
  if (!item) return 'is-off'
  if (key === 'review_ai') return reviewAiReady.value ? 'is-on' : 'is-off'
  if (key === 'mail') return mailReady.value ? 'is-on' : 'is-off'
  if (key === 'notifications') {
    const enabled = item.fields.find((f) => f.key === 'NOTIFICATION_ENABLED')?.value
    return enabled ? 'is-on' : 'is-off'
  }
  return 'is-on'
}

function groupDotTitle(key) {
  if (key === 'asset_handoff' && viewing.value) return '仅管理员可查看'
  if (key === 'asset_handoff' && handoffEnabled.value === null) return '打开查看联动状态'
  const p = groupPendingCount(key)
  if (p > 0) return `${p} 项部署变更待生效`
  return groupDotClass(key) === 'is-on' ? '已配置' : '未启用或待配置'
}

function sectionDescription(sectionKey) {
  if (viewing.value) return '仅可查看当前生效的配置，服务地址和凭据已隐藏。'
  if (sectionKey === 'live') return GROUP_FULL_DESC[props.groupKey] || '保存后立即在运行时生效。'
  if (sectionKey === 'standby') return '当前由服务器环境变量接管，此处保存仅写入 .env 备用值。'
  return '保存到后端 .env。进程环境变量优先，前端和构建参数需在部署端同步修改。'
}

function sectionEditCount(sectionKey) {
  return edits.value.filter(({ field }) => settingsSection(field) === sectionKey).length
}

function fieldError(key) {
  return saveError.value?.fields[key] || testError.value?.fields[key] || reloadProblem.value?.fields[key] || ''
}

function saveDisabled(section) {
  return Boolean(busy.value) || Boolean(saveError.value?.conflict) || !edits.value.some(({ field }) => settingsSection(field) === section)
}

function saveLabel(section) {
  if (section === 'live') return '保存'
  if (section === 'standby') return '保存备用值'
  const actions = edits.value.filter(({ field }) => settingsSection(field) === section).map(({ field }) => field.apply_action)
  const restart = actions.some((action) => action === 'restart' || action === 'restart_and_rebuild')
  const rebuild = actions.some((action) => action === 'rebuild' || action === 'restart_and_rebuild')
  if (restart && rebuild) return '保存（需重启重建）'
  if (restart) return '保存（需重启）'
  if (rebuild) return '保存（需重建）'
  return '保存文件'
}

async function focusField(key) {
  const block = sections.value.flatMap((section) => section.blocks).find((item) => item.advanced.some((field) => field.key === key))
  if (block) expanded.value[block.key] = true
  await nextTick()
  const input = document.getElementById(`setting-${key}`)
  const undo = document.getElementById(`setting-${key}-undo`)
  const card = document.getElementById(`setting-${key}-field`)
  const target = [input, undo, card].find((element) => element && !element.disabled)
  target?.focus()
  return Boolean(target)
}

async function focusError(error, alert) {
  if (!error) return
  const keys = Object.keys(error.fields)
  const field = group.value?.fields.find((item) => keys.includes(item.key))
  if (field && await focusField(field.key)) return
  await nextTick()
  alert.value?.focus()
}

function clearSearch() {
  search.value = ''
  searchInput.value?.focus()
}

async function openMatch({ group: matchGroup, field }) {
  if (matchGroup.key !== props.groupKey) {
    emit('select-group', matchGroup.key)
    await nextTick()
    if (matchGroup.key !== props.groupKey) return
  }
  if (matchGroup.key === 'asset_handoff' || await focusField(field.key)) search.value = ''
}

function serviceFieldLocked(field) {
  if (!isDocumentServiceField(field)) return undefined
  // 部署锁定的 Token 也锁住地址：没有可配对的凭证时不能改目标。
  if (field.key === 'DOCUMENT_SERVICE_URL' && documentServiceFieldLocked(serviceTokenField.value)) return true
  return documentServiceFieldLocked(field)
}

function handleFieldChange(key, change) {
  if (viewing.value) return
  // 更换解析服务地址并恢复文件配置时，地址与 Token 必须成对恢复。
  if (props.groupKey === 'document_tools' && key === 'DOCUMENT_SERVICE_URL' && change?.action === 'restore_file') {
    const token = serviceTokenField.value
    if (token && serviceRestorableFields.value.some((field) => field.key === token.key)) {
      setDraft(token.key, { action: 'restore_file' })
    }
  }
  setDraft(key, change)
}

function restoreServicePair() {
  for (const field of serviceRestorableFields.value) setDraft(field.key, { action: 'restore_file' })
}

function focusTest() {
  const title = props.groupKey === 'document_tools' ? 'settings-document-service-test-title' : 'settings-test-title'
  const section = document.getElementById(title)?.closest('section')
  section?.scrollIntoView({ block: 'nearest' })
  section?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true })
}

function runTest() {
  return test(testMode.value, '')
}

function testDocumentService() {
  return test(serviceTestMode.value, '', {
    probe: DOCUMENT_SERVICE_PROBE,
    fields: DOCUMENT_SERVICE_FIELDS,
  })
}

function sendTestMail() {
  if (recipientInput.value?.reportValidity()) test(testMode.value, recipient.value)
}

function resultStatus(status) {
  return Object.hasOwn(RESULT_LABELS, status) ? RESULT_LABELS[status] : status || '完成'
}

function historyAction(action) {
  return Object.hasOwn(ACTION_LABELS, action) ? ACTION_LABELS[action] : action || '更新设置'
}

function historyDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date)
}

function showHistoryPage(offset) {
  historyOffset.value = offset
  loadHistory({ group: historyGroup.value, offset })
}

function openHistory() {
  historyDialog.value?.showModal()
  showHistoryPage(0)
}

function closeHistory() {
  historyDialog.value?.close()
}
</script>

<style scoped>
.settings-shell[data-viewer="true"] :deep(:is(.settings-dropdown__trigger, [data-slot="input"], [data-slot="textarea"]):disabled) {
  color: var(--color-ink-soft);
  background-color: var(--field-surface);
  border-color: var(--field-border);
  opacity: 1;
  box-shadow: none;
  cursor: default;
  -webkit-text-fill-color: currentColor;
}

.settings-header-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.settings-workbench {
  margin-top: 1rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}

@media (min-width: 64rem) {
  .settings-workbench {
    grid-template-columns: 14rem minmax(0, 1fr);
  }
}

.settings-subnav {
  position: sticky;
  top: 1rem;
  padding: 0.625rem;
  border-radius: var(--radius-card);
  background: var(--color-card);
  border: 1px solid var(--color-hair);
}

.settings-subnav__item[aria-current="page"] {
  background: var(--color-primary-soft);
  border-color: var(--color-primary-border);
  color: var(--color-primary-active);
}

.settings-subnav__icon {
  color: var(--color-muted);
}

.settings-subnav__item[aria-current="page"] .settings-subnav__icon {
  color: var(--color-primary);
}

.settings-subnav__dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--color-hair-strong);
}

.settings-subnav__dot.is-on {
  background: var(--color-ok);
}

.settings-subnav__dot.is-warn {
  background: var(--color-warn);
}

.settings-shell :deep(.settings-card__head) {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 1rem;
  margin-bottom: 1rem;
  border-bottom: 1px solid var(--color-hair);
}

.settings-shell :deep(.settings-card__icon),
.settings-history .settings-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  flex-shrink: 0;
  border-radius: var(--radius-ctl);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.settings-subpanel {
  border-top: 1px solid var(--color-hair);
  padding-top: 0.75rem;
}

.settings-subpanel > summary::-webkit-details-marker {
  display: none;
}

.settings-note {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.625rem 0.75rem;
  border-radius: var(--radius-ctl);
  border: 1px solid var(--color-hair);
  background: var(--color-canvas);
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--color-muted);
}

.settings-history {
  inset: 0 0 0 auto;
}

.settings-history::backdrop {
  background-color: var(--color-overlay);
}
</style>
