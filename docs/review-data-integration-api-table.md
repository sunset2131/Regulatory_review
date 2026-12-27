# 纳管平台对外只读接口文档

2026-12-22 · API v1 · 共 15 个 GET 接口

**要同步所有授权系统的检查项和详细值，直接请求 `/reviews`。** 只查某个系统时加 `system_name`，查历次审核时加 `scope=history`。无需先获取系统列表、材料域或轮次 ID。

[直接查询](#直接查询) · [接口目录](#接口目录) · [查询参数与分页](#查询参数与分页) · [检查项详情字段](#检查项详情字段) · [调用示例](#调用示例) · [错误处理](#错误处理)

## 直接查询

全部 15 个接口共用以下基础地址，继续使用已开通明细权限的**原只读凭据**。

`http://192.168.70.86:9089/api/integration/v1`

以下请求返回所有授权系统各材料域的最新审核。读取 `items[].checks[].fields[].value` 可取得检查项的实际值，资产类清单行值见 `items[].workbooks[].rows[].fields`。

```http
GET /api/integration/v1/reviews HTTP/1.1
Host: 192.168.70.86:9089
Authorization: Bearer <原只读凭据>
Accept: application/json
```

后文的路径均拼接在完整基础地址之后。名称、编号和返回值均为示例。中文和游标等查询参数值须按 UTF-8 做 URL 编码。

| 需要的数据 | 直接发送的 GET 请求（省略前缀） |
| --- | --- |
| 全部授权系统、每个域最新一轮的检查结果及详细值 | `/reviews` |
| 某系统所有域的全部留存轮次 | `/reviews?system_name=示例业务系统&scope=history` |
| 所有系统历次审核及逐项明细 | `/reviews?scope=history` |
| 某系统 B 域最新一轮的监控服务详细值 | `/reviews?system_name=示例业务系统&review_domain=B&item_name=监控服务` |
| 跨系统查同一检查项的失败原因及整改 | `/reviews?item_name=监控服务&item_status=failed` |
| 已知轮次或检查项 ID，直接核对原记录 | `/reviews?review_run_id=86` 或 `/reviews?review_item_id=903` |
| 仅需概览、系统登记信息及各域最新分数 | `/reviews?view=summary` |

默认响应内含可交付的字段值、证据原句、整改和关联工作表行值。单页能装下时只需一次请求。若 `next_cursor` 非空，保持原查询条件，追加 `cursor=<上一页返回的值>` 继续请求同一路径，直到 `next_cursor` 为 `null`。无需按系统或检查项分别循环调用。

### 接入约定

- 每次请求都带 `Authorization: Bearer <原只读凭据>`。仅支持 `GET`，不带请求体。管理员登录会话不能代替凭据。
- 以上 HTTP 入口仅供受信任的内网或专网使用。HTTP 不加密凭据和响应。跨网络接入请使用平台提供的 HTTPS 入口。不要把凭据写入 URL、代码、命令历史或日志。
- 同时校验来源 IP、系统和材料域。`B`、`M`、`S`、`S-OS` 是四个材料域。未开通明细权限的凭据只能使用基础接口。
- 默认使用 `Accept: application/json`，读取 PDF、PNG、XLSX 可使用 `Accept: */*`。列表响应包含 `schema_version: 1`，文件直接返回二进制。响应使用 `Cache-Control: no-store`。
- 同一枚凭据与同一来源 IP 的 15 个接口共用每分钟 120 次的限额。超过限额后按 `Retry-After` 等待。

## 接口目录

### 基础接口（01–08）

路径中的 `{system_id}`、`{review_domain}`、`{run_id}` 和 `{table_code}` 均须替换为实际值。`{run_id}` 使用 `review_run_id`，不能用展示轮号 `run_no` 或 `domain_run_no`。表中列出的是额外查询参数。

| 编号 | GET 路径 | 用途和主要返回 | 查询参数 |
| --- | --- | --- | --- |
| 01 | `/systems` | 授权系统列表，含 `system_id`、名称、可见域和各域最新审核摘要 | `review_domain`、`offset`、`limit` |
| 02 | `/systems/{system_id}` | 单个系统的登记名、显示名、可见域及各域最新审核摘要 | 无 |
| 03 | `/systems/{system_id}/domains/{review_domain}/review-summary` | 指定域的最新状态、检查项总数、通过数、失败数、预警数、均分、通过率和覆盖率 | 无 |
| 04 | `/systems/{system_id}/domains/{review_domain}/review-runs` | 历史轮次，含轮次 ID、轮号、审核类型、状态、分数、覆盖率和创建时间 | `offset`、`limit` |
| 05 | `/systems/{system_id}/domains/{review_domain}/review-runs/{run_id}` | 指定历史轮次的审核概要 | 无 |
| 06 | `/systems/{system_id}/domains/{review_domain}/review-runs/{run_id}/items` | 指定轮次各项的 ID、名称、分数、阈值、通过标记、评分等级和状态。详细值用 09 | `offset`、`limit` |
| 07 | `/systems/{system_id}/domains/{review_domain}/assets/tables` | 正式台账目录，含表代码、名称、记录数、同步状态、来源轮次及可读字段 | 无 |
| 08 | `/systems/{system_id}/domains/{review_domain}/assets/tables/{table_code}/records` | 当前有效台账记录，含记录 ID、版本、来源轮次、工作表、行号、更新时间及字段值 | `offset`、`limit`、`keyword`（最多 200 字符，仅搜索可见字段） |

### 明细接口（09–15）

| 编号 | GET 路径 | 适用场景和返回内容 | 专用查询参数 |
| --- | --- | --- | --- |
| 09 | `/reviews` | 主查询。概览、系统信息、域和轮次、审核报告结构化内容、全部检查项详情、整改、证据、有效材料目录及关联清单值 | 见[审核查询选项](#审核查询选项) |
| 10 | `/materials/{source_id}` | 阅读证据或未引用材料。返回正文及解析提示、标注可定位原句的阅读版 PDF，或基准与本轮文字差异 | `format` 取 `markdown`（默认）、`pdf` 或 `comparison` |
| 11 | `/extractions` | 直接查工作簿目录、表头、各表行值、变更、来源、资产概述及拓扑图标识。可单独读取某类清单或某张表 | `workbook_type`、`sheet_name`、`header_view`（`original` 或 `current`）、`q`、`format`（`json` 或 `xlsx`） |
| 12 | `/topology/{image_id}` | 获取可公开的拓扑图，图片格式见 `Content-Type` | 无 |
| 13 | `/monitor-commands` | 监控对象、来源行、指标、Bash 和 PowerShell 参考、待补参数、就绪状态、告警及影响 | `category`、`q`、`format`（`json` 或 `xlsx`） |
| 14 | `/assets/history` | 正式台账可见业务字段的历史变更、前后值、版本、来源类型、时间及原因 | `table_code`、`record_id`、`field_code`、`from`、`to`、`source_type`、`operation` |
| 15 | `/progress` | 任务与交维进度。返回阶段、文件和检查项进度、时间、错误摘要、关联轮次、事件说明、已存检查事实和当前进度统计 | `kind`（`task` 或 `milestone`）、`task_id`、`event_id`、`active`、`status`、`processing_status`、`summary_status`、`q` |

**如何选择资产接口？** 查当前正式台账用 07、08，查某轮审核提交的清单用 09、11，查正式台账字段变更前后的值用 14。未通过审核的轮次也可能有清单快照。

## 查询参数与分页

| 接口 | 分页参数 | 下一页与结束条件 |
| --- | --- | --- |
| 01、04、06、08 | `offset` 默认 0，最大 1,000,000。`limit` 默认 100，范围 1–200 | 响应含 `items`、`total`、`offset`、`limit`。用当前偏移量加实际条数作为下一页的 `offset`，达到 `total` 或返回空数组时结束 |
| 09、11、13、14、15 的 JSON 列表 | `limit` 默认 20，范围 1–50。首批省略 `cursor` | 保持原条件和 `limit`，用本页 `next_cursor` 请求下一页。仅在 `next_cursor` 为 `null` 时结束 |
| 02、03、05、07、10、12 及 XLSX 导出 | 无 | 单次读取，不传分页参数 |

09 按轮次分组，11 按工作表分组，13–15 按记录分页。09、11、13 的响应还受大小限制，返回条数可能小于 `limit`。同一轮或同一表的 `continued: true` 表示下一页还有该组的数据。游标从首批查询起有效 30 分钟，绑定原凭据、权限和查询条件。失效后从首批重新查询，按稳定 ID 去重。

### 明细接口的通用筛选

- **09、11、13、14、15** 支持 `system_name` 或 `system_id`，二者选填其一。名称按登记名或别名去除空白后精确匹配，英文区分大小写。名称歧义时返回 `409` 和可见候选 ID。省略系统条件时查全部授权系统，省略 `review_domain` 时查全部可见域。
- **09、11、13** 默认使用 `scope=latest`，每个系统的每个可见域分别取最新一轮。`scope=history` 包含所有留存轮次。指定 `review_run_id` 可直查历史轮次，09 还支持 `review_item_id` 直查单项。精确轮次或检查项 ID 不能与显式 `scope` 同传。
- **11、13** 默认返回 JSON。导出时传 `format=xlsx` 和一个 `review_run_id`。11 可用 `workbook_type` 限定单类清单。**审核报告只提供结构化数据，不提供报告文件下载。**
- **14、15** 分别按台账历史和处理进度查询，不接受 `scope`。15 省略 `kind` 时同时查任务与交维事件，传 `task_id` 或 `event_id` 其中一个可直查单条记录。
- 不传空值、重复键或未列出的查询参数。`q` 在 09 搜索可见系统名称和别名，在 11 搜索可见清单行，在 13、15 搜索对应的可见记录。

### 审核查询选项

以下参数适用于 09 `/reviews`。

| 参数 | 含义 |
| --- | --- |
| `view` | 默认 `detail`，返回汇总与明细。`summary` 仅取概览、系统、各域和轮次汇总 |
| `report_view` | 默认 `merged`，包含复审沿用项。`raw` 仅取当轮实际审核内容的对外视图 |
| `q`、`system_type`、`system_status` | 按系统名称或别名关键词、类型（`应用系统`、`OS纳管`）、状态（`passed`、`failed`）筛选 |
| `item_name`、`review_item_id`、`item_status` | 按检查项名精确查询、按 ID 定位单项或筛选 `passed`、`warning`、`failed`。默认包含全部检查项 |
| `priority` | 只返回有相应整改优先级的检查项，取 `high`、`medium`、`low`。检查项筛选仅适用于 `detail` |

- `overview` 统计匹配系统及可见域的系统数、通过和失败数、通过率、最近 8 个有分数的系统均分、样本数及活跃任务数。`items[].system` 含系统名称、别名、类型、最新状态、最近审核时间、各域最新轮次及次数、按检查项数加权的分数和覆盖率。系统概览按当前可见范围计算，与所查历史轮次的 `run` 分开展示。检查项过滤不重算系统和轮次分数。
- 每组的 `review_domain` 与 `run` 标明所属域、轮次 ID、系统及域内轮号、时间、类型（`full`、`recheck`、`force_pass`）、状态、分数、通过率、预警数和覆盖率。预警计入通过，人工确认保留原项分数。`report` 按留存情况提供基准轮次、人工确认标记、材料大小、范围、目标项、缺交项、完成数、等级分布、覆盖明细、预警、解析提示、版本与整改列表。用历史轮次可还原评分趋势。尚无审核的可见域返回 `run: null` 和空明细。
- `checks[]` 给出逐项结果，`evidence[]` 和 `materials[]` 在各检查项内列出证据定位、对外材料名、实际来源轮次、引用与继承关系、解析状态、`source_id`、`preview_status`、`markdown_status` 和 `can_compare`。10 的对比状态包括 `inherited`、`no_baseline`、`identical`、`same_text`、`changed`。材料与图片按文件内容核验后开放，原始路径和上传文件名不对外返回。未核验时状态为 `restricted`，不下发阅读标识。10 的 PDF 为阅读副本，12 返回移除元数据的 PNG。
- `workbooks[]` 按轮次共享，包含关联表头与 `rows[]`，用检查项的 `workbook_refs[]` 关联。大轮次或大表可跨页，`continued: true` 表示该组在下一页继续。合并时用 `system_id + review_domain + review_run_id` 定位一轮，按 `review_item_id` 拼接检查项，按工作簿类型、表名、`table_code` 和原行号拼接行值。展示轮号不能代替 ID。

## 检查项详情字段

09 的批量结果和按 ID 查询的 `items[].checks[]` 使用同一字段定义。以下字段按保存情况提供。

| 分组 | 字段与含义 |
| --- | --- |
| 归属 | `system_id`、`review_domain`、`review_run_id`、`run_no`、`domain_run_no`、`review_item_id`、`item_name` |
| 结论 | `score`、`pass_threshold`、`passed`、`score_level`、`review_status`、`reason`、`scored_by` |
| 计分 | `score_detail` 含完整性、合规性、证据质量、缺陷风险。另有封顶前分数 `score_before_required_cap`、封顶调整 `required_cap_adjustment` 和扣分明细 `deductions[]` |
| 缺失和整改 | `missing_fields`、`critical_missing_fields`、`optional_missing_fields`、`suggestions`、`semantic_findings`、`critical_semantic_findings`。发现可含字段、问题、证据、确定性和影响 |
| 逐字段数据 | `fields[]` 含字段名称、是否命中、实际值、可用置信度、来源、原句、证据 ID 和可用定位。保留数字 0、布尔值 false、列表及多值结构 |
| 工作簿 | `workbook_validation` 含状态、规则及模板版本、必填总数和失败数、阻断明细、普通缺项分组、风险提示和自动处理。保留表、行、列、单元格、冲突首行、问题总数及截断标识 |
| 关联与沿用 | `asset_cross_check` 为同域资产关联核对统计。`inherited_from_run_no`、`evidence_run_id`、`evidence_run_no` 区分沿用和实际来源。工作簿项附 `workbook_refs[]`，列出可关联的类型、表名和来源轮次 |
| 数据可用性 | `detail_status` 取 `complete`、`partial`、`summary_only`。历史未存的字段可能省略或为 `null`，只存部分问题时以总数和 `truncated` 为准。受限内容用 `withheld` 标记，不能据此推断原材料缺失 |

按 `item_name=监控服务` 查询的响应节选。该项沿用第 4 轮材料，告警阈值已命中，告警订阅为普通缺项。

```json
{
  "schema_version": 1,
  "items": [
    {
      "system_id": 12,
      "system": {
        "system_name": "示例业务系统"
      },
      "review_domain": "B",
      "run": { "review_run_id": 86, "run_no": 5, "domain_run_no": 3, "review_type": "recheck" },
      "checks": [
        {
          "system_id": 12,
          "review_domain": "B",
          "review_run_id": 86,
          "run_no": 5,
          "domain_run_no": 3,
          "review_item_id": 903,
          "item_name": "监控服务",
          "score": 99,
          "pass_threshold": 80,
          "passed": true,
          "review_status": "warning",
          "score_detail": { "completeness": 40, "compliance": 29, "evidence_quality": 15, "defect_risk": 15 },
          "reason": "监控部署已提供，缺少告警订阅说明。",
          "deductions": [
            { "dimension": "optional_missing_fields", "points": 1, "reason": "缺少告警订阅" }
          ],
          "critical_missing_fields": [],
          "optional_missing_fields": ["告警订阅"],
          "suggestions": ["补充告警订阅和通知方式。"],
          "fields": [
            { "name": "告警阈值", "found": true, "value": "CPU 使用率连续 5 分钟超过 85%", "source_file_name": "材料1.docx", "evidence": "CPU 使用率连续 5 分钟超过 85% 触发告警。", "evidence_run_id": 73, "evidence_run_no": 4 },
            { "name": "告警订阅", "found": false, "value": null }
          ],
          "inherited_from_run_no": 4,
          "detail_status": "complete",
          "evidence": [
            { "source_id": "src_demo_01", "source_run_id": 73, "field_name": "告警阈值", "preview_status": "ready" }
          ]
        }
      ],
      "continued": false
    }
  ],
  "next_cursor": null
}
```

### 资产类检查项的详细值

资产项由程序核验，`fields` 可能为空。09 默认随检查项给出关联清单行。若只需清单，可直接用 11 按系统名、表名查值，省略类型和表名时返回可见工作表，免查目录。

```http
GET /api/integration/v1/extractions?system_name=示例业务系统&review_domain=B&sheet_name=物理主机清单&header_view=current HTTP/1.1
Host: 192.168.70.86:9089
Authorization: Bearer <原只读凭据>
Accept: application/json
```

11 的响应节选。09 的 `workbooks[]` 使用相同的表和行结构。`source_run_id` 可以早于查看轮次，`fields` 按列代码给出实际业务值。

```json
{
  "schema_version": 1,
  "items": [
    {
      "system_id": 12,
      "review_domain": "B",
      "review_run_id": 86,
      "workbook_type": "assets",
      "sheet_name": "物理主机清单",
      "rows": [
        {
          "table_code": "physical_host",
          "row_number": 7,
          "source_run_id": 73,
          "fields": {"host_name": "app-demo-01", "business_ipv4": "192.0.2.10", "cpu_cores": "8", "memory_gb": "32"}
        }
      ],
      "continued": false
    }
  ],
  "next_cursor": null
}
```

工作簿类型包括 `assets`、`interfaces`、`k8s`、`devices` 等。11、13 读取选定轮次已保存的数据，包含未通过轮次。账号类检查保留评分、缺项、核验统计和可公开业务信息，账号口令表原件与账号明细受限。正式台账目录及当前记录见 07、08，变更记录见 14。

## 调用示例

### 材料、清单与进度

下列路径均省略前缀。从 09 的 `checks[].evidence[]` 或 `checks[].materials[]` 取得 `source_id`，从 09 的 `workbooks[].images[]` 或 11 的 `items[].images[]` 取得 `image_id`。使用实际标识并按 URL 组件编码。请勿将文件标识用作永久业务主键。

| 需求 | GET 请求 |
| --- | --- |
| 读取已核验材料的正文或前后差异 | `/materials/{source_id}?format=markdown` 或 `/materials/{source_id}?format=comparison` |
| 取某系统清单，查找 `images[].image_id` 后按需打开拓扑图 | `/extractions?system_name=示例业务系统`，再取 `/topology/{image_id}` |
| 直接查询主机监控参考 | `/monitor-commands?system_name=示例业务系统&category=host` |
| 查询台账的端口变更 | `/assets/history?system_name=示例业务系统&table_code=middleware&field_code=listen_port&from=2026-01-01T00:00:00Z` |
| 直接读取系统的活动任务 | `/progress?system_name=示例业务系统&kind=task&active=true` |
| 直接读取已知轮次的交维事件 | `/progress?event_id=run%3A86` |

14 的时间范围两端均包含，推荐带时区的 ISO 8601 时间。15 的事件编号格式为 `run:轮次ID` 或 `task:任务ID`。`stats` 统计当前筛选结果中的任务和事件记录数，默认两类都返回，同一工作可能有任务和事件各一条。

### PowerShell 直接读取检查项详细值

在受信任的终端输入凭据，运行以下脚本可按页读取最新结果。将 `$query` 改为 `'scope=history&limit=20'` 可读取全部留存轮次。若只需一个系统，使用 `$query = 'system_name=' + [uri]::EscapeDataString('示例业务系统')`。

```powershell
$api = 'http://192.168.70.86:9089/api/integration/v1'
$secure = Read-Host "请输入原只读凭据，不含 Bearer 前缀" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

$headers = @{
    Authorization = "Bearer $token"
    Accept = "application/json"
}

$query = 'limit=20'
$cursor = $null
do {
    $uri = "$api/reviews?$query"
    if ($cursor) {
        $uri += '&cursor=' + [uri]::EscapeDataString($cursor)
    }
    $page = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers -ErrorAction Stop
    foreach ($group in $page.items) {
        foreach ($check in $group.checks) {
            [pscustomobject]@{
                System = $group.system.system_name
                Domain = $group.review_domain
                RunId  = $group.run.review_run_id
                ItemId = $check.review_item_id
                Item   = $check.item_name
                Score  = $check.score
                Fields = $check.fields
            }
        }
        # 需要清单行值时，逐页处理 $group.workbooks 中每张表的 rows
    }
    $cursor = $page.next_cursor
} while ($cursor)
```

### PowerShell 分页列出授权系统

此查询可用于维护系统目录，调用 `/reviews` 时可直接跳过。

```powershell
$offset = 0
do {
    $uri = "$api/systems?offset=$offset&limit=100"
    $result = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers -ErrorAction Stop
    $result.items | Select-Object system_id, system_name, review_domains
    $offset += $result.items.Count
} while ($result.items.Count -gt 0 -and $offset -lt $result.total)
```

### PowerShell 查询指定系统最新评分

以下片段复用上文的 `$api` 和 `$headers`。将 `12` 和 `B` 换成实际系统 ID 和材料域。

```powershell
$systemId = 12
$domain = "B"

$summary = Invoke-RestMethod `
    -Method Get `
    -Uri "$api/systems/$systemId/domains/$domain/review-summary" `
    -Headers $headers

$summary | Format-List
```

### PowerShell 查询历史轮次及检查项评分

```powershell
$runs = Invoke-RestMethod `
    -Method Get `
    -Uri "$api/systems/$systemId/domains/$domain/review-runs?offset=0&limit=20" `
    -Headers $headers

$runs.items | Format-Table review_run_id, run_no, status, average_score, pass_rate, created_at
```

当 `$runs.items` 非空时，可取第一轮的 ID 查询检查项。示例只取首批评分，需要逐字段结果时可用 `/reviews?review_run_id=86`。

```powershell
$runId = $runs.items[0].review_run_id
$items = Invoke-RestMethod `
    -Method Get `
    -Uri "$api/systems/$systemId/domains/$domain/review-runs/$runId/items?offset=0&limit=100" `
    -Headers $headers

$items.items | Format-Table item_name, score, pass_threshold, passed, score_level, review_status
```

### PowerShell 查询正式台账目录和记录

先获取清单目录，再使用响应中的 `table_code` 查询记录。

```powershell
$tables = Invoke-RestMethod `
    -Method Get `
    -Uri "$api/systems/$systemId/domains/$domain/assets/tables" `
    -Headers $headers

$tables | ConvertTo-Json -Depth 8
```

```powershell
$tableCode = "<从清单目录响应中取得的 table_code>"
$records = Invoke-RestMethod `
    -Method Get `
    -Uri "$api/systems/$systemId/domains/$domain/assets/tables/$tableCode/records?offset=0&limit=100&keyword=Nginx" `
    -Headers $headers

$records | ConvertTo-Json -Depth 10
```

## 错误处理

按 HTTP 状态码判断处理方式。基础接口可能在 `detail.code` 返回错误码，明细接口的 `detail` 也可能直接是提示文本。

| HTTP 状态码 | 处理方式 |
| --- | --- |
| 401 | 核对 `Authorization` 请求头和凭据，确认凭据未被撤销 |
| 403 | 核对来源 IP、接口权限及请求方法。若 `/systems` 可用而 `/reviews` 被拒绝，请确认该枚凭据已开通明细权限 |
| 404 | 核对系统、域、轮次、表代码、检查项或文件标识。未授权资源也可能返回 404 |
| 409 | 同名系统按候选 ID 重试。过期游标从首批重新查询。文件受限或来源变化时检查可用状态。导出超限时改用 JSON 分页 |
| 413 | 单条或单组数据超过 16 MiB 处理上限，记录轮次 ID 并联系平台方 |
| 422 | 核对参数名称、取值、分页范围及互斥条件，尤其注意 `scope` 与精确 ID |
| 429 | 按 `Retry-After` 指定的秒数等待，降低并发和轮询频率 |
| 502、503 | 暂时无法读取源文件或相关服务尚未就绪。稍后重试，持续失败时向平台方提供时间与请求标识 |

## 数据范围与安全边界

- 本文仅涵盖审核数据只读接口。调用不会发起审核、修改结论、写入台账、触发通知或执行监控命令。管理员接口和独立资产交接接口使用各自的授权。
- 对接范围排除负责人、联系人、电话、邮箱、主机账号、用户规划、数据库用户、口令、密钥和证书私钥路径。涉及人员字段的检查仍可保留分数与缺项结论。
- 材料和拓扑图仅在内容核验后提供。受限材料不影响读取其他可见的技术字段。保留 `0`、`false` 与列表值，区分未命中、历史未留存和受限数据。
