# 纳管平台前端规范

这里是本项目唯一的前端规范入口。业务规则以内部 API 和各模块的实际校验为准。改页面时先查 [全局样式](src/style.css)、[公共组件](src/components/ui) 和同类页面，新增公共行为时同步更新本文。

## 默认组件库

全系统使用 Vue 3、Tailwind CSS 4 和 [shadcn-vue](https://shadcn-vue.com/docs/installation/vite)。组件源码位于 [ui](src/components/ui)，以 [components.json](components.json) 的 `reka-vega` 和 JavaScript 配置为准，行为由 Reka UI 提供。图标沿用 `lucide-vue-next`。使用本地字体和构建产物，浏览器不访问外部组件站点。各业务页面实际覆盖和专用控件见 [改造记录](../docs/renovation/03b-shadcn-workbench.md)。

| 场景 | 组件与用法 |
|---|---|
| 操作 | `Button`、`ButtonGroup`，只读状态用 `Badge` 或 `StatusBadge`。导出与账户菜单用 `DropdownMenu` 组合，既支持鼠标也支持键盘 |
| 分区 | `Card`、`AppCard`、`Item`、`Separator`、`Tabs`、`Breadcrumb`、`Kbd`。涉及请求的页签用手动激活，方向键仅移动焦点 |
| 查询 | `SearchField` 组合 `InputGroup`，保留中文组词、键盘清空和回焦。单选筛选用 `SegmentedControl`，选项值可为布尔、数字或空字符串。材料域需要重复选中时直接用受控 `ToggleGroup` |
| 表单 | `Field`、`FormField`、`Input`、`Textarea`、`NativeSelect`、`Checkbox` 和 `RadioGroup`。显式绑定选项值，保留 0 和 false。输入框需要聚焦时用组件暴露的 `focus()`，原生校验用 `reportValidity()` |
| 列表 | `TableFrame` 组合 `Table`，滚动条只放一层。翻页用 `AppPagination`，固定容量传 `fixed-size`。紧凑页码使用受控 `Pagination` |
| 反馈 | `Alert`、`Skeleton`、`EmptyState`、`Progress`。不同请求分开显示状态，保留局部重试。进度只按同一计量单位的真实完成量和总量展示 |
| 弹层 | `AppModal` 组合 Dialog、Portal、标题、说明、关闭和底部操作。使用统一的焦点管理，避免再叠加另一套 Escape 与 Tab 拦截 |

从 `@/components/ui/组件目录` 导入组件，类名合并用 `@/lib/utils` 导出的 `cn`。业务行为放在业务页或组合函数中。新增注册表组件时先查看官方 Vue 文档、项目配置和同类组件，优先在临时副本中生成并检查差异，保留已有组件的主题和键盘行为。不要用重新初始化覆盖定制的源码。补齐行为测试和可见状态截图，检查依赖锁文件与离线构建。

## 工作区

- 左侧为全局导航，顶部显示当前位置与全局操作，正文使用一个明确的一级标题。系统内同时标明系统名、材料域、汇总或第几轮。无数据时说清楚下一步，避免在标题、说明、面板和页脚重复提示。
- 页面内容在 `main#workspace` 中滚动。桌面左右内边距 24，常用模块间距 16，控件间距 8。窄屏从 12 起，表格可按行重排或在局部横滚，避免整页左右拖动。横屏需要保留可滚动的正文和能操作的关闭按钮。
- 任务处理与材料结论分别展示。任务完成后可能仍有检查项未通过。人工确认为通过时保留原始分值与未通过项。只有数据源明确给出人工决定时才标注。历史展示系统轮号 `run_no`，接口使用记录主键 `id`。
- 统计与筛选用同一个完整集合。系统和任务使用不同单位。缺分显示「—」，有效 0 分参与统计。示例见 [概览](src/components/overview/OverviewView.vue) 和 [分数规则](src/lib/format.js)。
- 工作台统计卡依次展示在管系统、已通过、待整改、平均分。四卡使用白底和同色主数字，状态色只用于图标、小标签和右上角的浅色点缀。处理中任务在页头独立显示。
- [工作台队列](src/components/overview/ReviewQueue.vue)在待整改和最近审核间切换，各自保留页码，切换时内容淡入 140 毫秒。近期任务按创建时间展示，材料包和技术错误按需展开。材料域通过率只统计该域有明确结论的系统。

## 视觉规则

使用本机中文字体与 Lucide 线性图标。背景为浅灰，普通面板实白，蓝色表示可操作或当前选择。成功、待注意、错误配合状态文字出现，正文与辅助文字以可读为先。平台固定使用浅色界面，包括系统偏好深色时。

| 层级 | 使用办法 |
|---|---|
| 基础值 | 色阶只在 style.css 中定义，例如 `--blue-600`、`--slate-600` |
| 语义 | 页面使用 `--color-canvas`、`--color-card`、`--color-ink`、`--color-muted`、`--color-primary`、`--color-hair`。结论使用 `--color-ok`、`--color-warn`、`--color-bad` 与配套浅底色 |
| 组件 | 通过 `@theme inline` 和组件变体映射背景、主色、弱文字、边框、焦点、表格等语义。新增模板避免直接写色值或单独定义一套按钮 |
| 字号 | 一级标题 20，区块标题 14–16，正文 14，辅助信息至少 12。优先 rem，数值使用 `.num` 等宽数字 |
| 控件 | `Button` 默认主操作，次要用 `variant="outline"`，文本用 `ghost` 或 `link`，危险操作用 `destructive`。默认高度 36，行内 `size="sm"` 高 32，图标按钮使用 `size="icon"` 和可访问名称。触屏主要操作至少 44 |
| 容器 | 页面用 `.page-title`，区块用 `AppCard`，悬浮内容用 `.surface-popover`。普通面板以边框分区，不叠加阴影、光晕、背景纹理或模糊 |
| 例外 | Markdown 正文、PDF、原始图片、富文本编辑器、拓扑图和专业工作簿保留内容格式与必要的定位。VXE 固定列使用不透明背景 |

**保留有用的交互反馈。** 系统详情页头四项指标共用字号、字重和数字基线，单位使用辅助字号。窄屏分两列。轮次卡片、选中边框、检查项分值和状态层次、悬停高亮、完整理由、展开明细均应保留。键盘聚焦说明也可查看全文。检查结果弹窗用一个完整的圆角边框包住工作簿核对、扣分原因、整改建议和缺失字段，提取字段另列。报告内直接展开时沿用原有分隔线。

**检查结果随内容调整。** 弹窗和行内展开共用同一布局。空间足够且条数接近时，左侧列出扣分原因，右侧列出整改建议，建议单独编号。单组内容、条数悬殊或容器偏窄时纵向阅读。工作簿、缺失字段和语义发现各用整行。空栏目汇总在一行，窄屏可换行。

**检查项默认打开检查结果。** 单域和全部域共用 [CheckItem](src/components/report/CheckItem.vue)。点击摘要与按下「检查结果」使用同一入口，关闭后焦点回到该项的结果按钮。拖选说明、行内展开与「源文件」互不触发。缺少来源标识时仍可打开结果。

**轮次均分按域查看。** [ScoreTrendCard](src/components/report/ScoreTrendCard.vue) 展示最近有分轮次与上一有分轮次之差。单点仅展示得分。折线有显式刻度，长历史在图内滚动，默认定位到末轮。键盘用方向键逐点查看，Home 和 End 到首末点，Esc 收起提示。

**材料提醒共用弹窗。** [材料提醒](src/components/tasks/MaterialNotice.vue)用于上传入队提示、审核任务和本轮报告。缺件提醒不触发确认，用户点击「查看明细」后才打开弹窗。报告中可定位检查项，切域失败时单独展示目标域清单问题。任务的操作按钮、心跳与摘要同行，材料提醒和清单核对各占整行。失败原因跟在处理状态旁，长消息可展开，复制始终使用完整错误原文。弹窗关闭后恢复键盘焦点。

**智能增量复审只用于更新已有材料域。** 仍需上传完整 ZIP，默认全部重审。改变系统、材料域或基准轮次会取消勾选。任务只标注已申请的策略，[单轮报告](src/components/report/IncrementalReview.vue)展示实际重审与复用数量。详情中可查看逐项原因、来源轮次和文件变化。文件清单按服务端总数统计，明细不完整时注明展示条数，缺少可比对的记录时单独说明。

**跨轮追踪按需展开。** 进入单域整改清单后，[跨轮追踪](src/components/views/RectificationHistory.vue)按新增、持续、已修复、人工处置和待核对筛选，截至所选轮次，最多回看同域最近 50 轮、300 组问题。历史截断或不连续时，首次发现和核验次数只反映展示范围。沿用、复用和人工处置不计入核验。查看历程中的检查结果或源文件时，按需核对该轮报告、系统、材料域和检查项标识及名称。无法唯一定位时禁止跳转。本轮清单的角标、复制和复审保持原口径。

**交维档案只读。** 打开[交维档案](src/components/views/DossierView.vue)后，单轮看所选快照，全部域分列各域最新轮次。概况、常用运维文档和整改历史通过 `dossier`、`dossier/documents` 和 `rectification-history` 分别查询。各域合计最多两个在途请求，失败可单独重试，切换范围或离开页签会取消旧请求。返回结果必须匹配系统、材料域、轮次主键和轮次号。

资源数字是各表记录数，不能合计为实物资产数量。文档记载和材料审核结论不代表现场已验证。概况和运维保障按字段或工作簿回查，常用文档按材料标识定位，缺档时不会自动选择其他文件。页头的信息提取保留当前查看范围。字段台账和预审遗留问题回到来源轮次。预审遗留问题只排除已修复记录，人工处置保留原结论和确认说明。

**交维历程优先展示问题和整改要求。** [审核历史卡片](src/components/views/MilestoneEvent.vue)区分域内轮次、当前有效结论、原始未通过项和处理任务。[AI 说明](src/components/views/MilestoneSummary.vue)只对符合四段协议的说明重排。有效轮次默认展开问题和要求，窄屏上下排列。已通过项与预警说明可以展开，旧版纯文本可查看全文。点击「查看检查项」后按需加载并打开弹窗，选中检查项可定位到对应轮次的报告。预警计入通过并单独展示一次，缺失字段按必填、选填和未分级区分。

**打开源文件时默认展开材料栏。** 材料栏和顶部共用[阅读方式](src/components/report/ReaderModes.vue)，按材料可用性显示「预览原文件」「渲染 Markdown」「对比两轮」。有正文可读时，材料栏会说明如何查看和搜索排版后的正文。桌面上材料栏与正文并排，移动端使用浮层，选择文件或按返回键会先收起材料栏。手动收起后，切换阅读方式保留全宽。阅读位置仅存当前会话内存。预览原文件时只记住在平台工具栏选定的页码、定位点与缩放，浏览器 PDF 插件内部的手动调整无法恢复。

**按钮和图标保持原位。** 悬停、按下和选中只改变颜色或边框。没有弹起、缩放、位移、扫光和循环脉冲。展开箭头可以即时改变指向。临时等待用「正在加载」「保存中」等文字，禁用重复提交。长时间解析可用一处 `motion-safe:animate-spin`，同时提供可读进度。尊重系统减少动效设置。

**让内容切换保持轻量。** [主页面和系统页签](src/composables/useWorkspaceMotion.js)进入用 120 毫秒的透明度过渡。直接跳转到指定页签只执行一次。业务弹层在遮罩外层使用 `.overlay-enter`，150 毫秒内淡入，关闭立即移除并恢复焦点。会话保护画面立即覆盖。材料域审核明细随内容高度展开和收起，同时改变透明度，展开 160 毫秒，收起 130 毫秒。收起时立即停止响应点击和键盘操作。开启「减少动态效果」时跳过这些动画。

## 表格和表单

列表从 [TableFrame](src/components/ui/TableFrame.vue) 开始，原生表头和行保留在页面。筛选按当前页面范围命名，编辑或危险入口放在行末。不要将一整行嵌进另一个按钮。操作列用独立按钮并阻止触发行点击。

- 主表页在 App 的 `tablePage` 中声明，外层逐级传递可用空间。表体使用剩余高度，行高随内容，分页贴底。短屏允许工作区滚动以保证分页可达。弹窗表格用 `AppModal width="table"` 搭配 `TableFrame embedded`，保留页脚操作。工具栏把查询与操作各自成组，窄屏整组换行。
- 搜索、输入、多行文本和下拉框共用 `--field-border`、`--field-surface`，常态浅色无阴影。分段筛选使用 `.segmented`。保留键盘焦点、错误、禁用、未保存和高对比度反馈。负责人姓名和邮箱必填，联系电话选填，可共用。空电话允许选人、关联和上传。

- 系统登记簿的两个视图和负责人列表使用独立筛选区。下方的 `TableFrame` 用一张 `Card` 包住表头、表体和分页，四角由外框统一裁切。负责人弹窗传 `embedded` 保留紧凑工具栏。表体独立滚动，分页放在滚动区外，表头和页脚共用 `--table-head`。高亮行横向铺满，不再单独设置圆角。名称、排序和行操作保持无下划线，交互提示用文字色、行底色与焦点框。
- [系统登记簿](src/components/systems/SystemRegister.vue) 使用 shadcn-vue Tabs 切换「系统列表」和[材料域审核](src/components/views/DomainReviewMatrix.vue)，共用 [SystemListToolbar](src/components/systems/SystemListToolbar.vue)。只挂载当前表格。两个视图分别统计筛选后的全量结果，任务处理失败数单列。矩阵只用系统清单里的域摘要，选定一个域时仅展示和统计该域。点击有有效轮次的结论可直接看报告。
- [提取台账](src/components/views/ExtractedView.vue)采用相同的普通与放大视图。展示序号按筛选结果连续生成。原表中的“序号”列不显示且不参与搜索。其余字段按原下标取值，保留业务编号。
- [纳管工作量](src/components/views/WorkloadView.vue)的同排字段统一使用 `gap-2`，单选组标题使用等距下边距。有效输入时始终显示明细，错误时隐藏无效合计和明细，修复后自动显示。工作量明细与合计随工作区上下滚动，窄屏表格局部横滚。

```vue
<TableFrame label="系统登记簿" :loading="loading" :error="error" :empty="total === 0" @retry="reload">
  <template #toolbar>
    <SearchField v-model="query" label="在登记簿搜索系统" />
  </template>
  <thead><tr><th scope="col">系统名称</th></tr></thead>
  <tbody>
    <tr v-for="row in visibleRows" :key="row.id">
      <td><Button variant="link" @click="open(row)">{{ row.display_name }}</Button></td>
    </tr>
  </tbody>
  <template #empty><EmptyState title="没有符合条件的系统" /></template>
  <template #pagination>
    <AppPagination label="系统分页" unit="个系统" :page="page" :page-size="pageSize"
      :total="total" :loading="loading" @update:page="changePage" @update:page-size="changePageSize" />
  </template>
</TableFrame>
```

- 单独提供 `#mobile` 可在手机用卡片替代表格。自定义表格可沿用 `.table-toolbar`、`.table-scroll`、`.data-table`。加载、真正为空、筛选无结果、请求失败分开表达。失败时不允许操作旧结果。
- [AppPagination](src/components/ui/AppPagination.vue) 页码从 1 开始，容量 10、20、50、100。名单默认 100，系统登记簿默认 20。筛选与容量变化回首页，删除末页最后一项时回退。时间线事件使用服务端游标时保留「加载更多」，不推算页数。
- [系统列表](src/composables/useSystemRegister.js)和[材料域审核](src/composables/useMilestoneNavigation.js)分别保留筛选与分页。进入详情时保留有序系统 ID，返回时用最新数据定位页码和控件。矩阵按系统、域和动作区分原入口。旧名「交维总进度」仍能在命令搜索中找到材料域审核。不要将查询词、姓名或原文写入浏览器历史。单轮检查项本地分页，汇总检查项服务端分页，各自从第 1 页起。
- 搜索在输入变化时立即作废旧请求，再防抖发起下一次请求。使用取消信号和请求序号。取消本页全选只影响本页可选项，确认时提交完整选中集。参考 [负责人选择器](src/components/system/ContactPickerModal.vue) 和 [查询状态](src/composables/useAddressBook.js)。

```vue
<FormField label="邮箱" required hint="用于发送审核通知" :error="emailError" v-slot="{ control }">
  <Input v-bind="control" v-model="email" type="email" />
</FormField>
```

[FormField](src/components/ui/FormField.vue) 提供关联的标签、必填状态和错误描述，页面保留业务校验。输入法组词期间避免回车误保存，提交期间同步拦截二次点击。需要回车保存时，Enter 与保存共用表单提交入口。失败时保留输入、突出错误并定位字段。包含个人信息的草稿只在当前账号和系统的工作区内保留，保存成功、主动放弃或切换账号后清理。正文、联系人和凭据不放进 URL。

## 弹层和键盘

优先用 [AppModal](src/components/ui/AppModal.vue)。特殊抽屉使用 [useModalFocus](src/composables/useModalFocus.js) 管理初始焦点和返回位置。弹层须有标题、关闭按钮和明确的操作结果。仅顶层处理 Tab、Shift+Tab、Escape，保留原生对话框和表单控件行为。关闭时回到触发位置或合理的相邻入口。切换系统时终止旧请求，关闭原件阅读时释放对象 URL。中文输入法组词、改密和弹层编辑期间避免全局快捷键误触。

从页面第一个 Tab 可以跳到正文。`Button` 的默认元素为 `type="button"` 的原生按钮。提交操作明确使用 `type="submit"`，跨表单按钮显式关联 `form`。仅过滤候选的输入框需要独立于保存表单，避免回车意外写入。图标单用时提供 `aria-label`，有相邻文字时标为装饰。可切换状态配套 `aria-pressed`、`aria-expanded` 或 `aria-current`。焦点轮廓至少 2 像素，不能被固定栏遮挡。操作结果和加载状态使用 `role="status"`，需要立即处理的错误使用 `role="alert"`。

## 本地运行和回归

在 frontend 目录中使用 Node.js 22 和 npm。开发代理地址由项目环境配置决定。浏览器测试直接读取构建产物，API 使用虚构数据，不需要启动开发服务器。

```sh
npm ci
npm run dev
```

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
npm run test:browser -- correctness manual-decision design-system
```

独立功能页按需加载。登录页不预取工作台、表格或提取页，常用的详情组件和审核历史交互仍可直接使用。异步模块加载失败时提供明确提示，用户可选择重新加载。自检、模板和放大表按从上到下的顺序响应返回操作，关闭后恢复触发控件的焦点。正在填写的上传表单需保护已选材料。

构建完成后用 `npm run test:browser -- --measure` 比较工作台与提取页。该模式使用七个独立浏览器上下文，记录首次显示工作台、第一次切到提取页及返回后再进入的脚本量和用时。脚本量来自浏览器的 `decodedBodySize`，不包括 CSS 和图像。比较时固定浏览器、夹具、构建方式及缓存状态。墙钟时间会受机器负载影响，不应直接套用到生产网络。

有现成 Chromium 可设置 `PLAYWRIGHT_EXECUTABLE_PATH`，独立构建设置 `TEST_DIST`，需要截图时设置 `TEST_ARTIFACTS` 到仓库外。根路径与 `/material-review/` 都要测试，特别关注异步模块和 Worker。检查 375、390、768、1280、1440 和 1920 像素宽度，另测手机横屏、加大字号、减少动效、长系统名和失败重试。新增复现脚本放在 tests 目录，文件名以 `.e2e.mjs` 结尾，默认导出异步函数，接收 page、部署前缀和可选截图目录。
