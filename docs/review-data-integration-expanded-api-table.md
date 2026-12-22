# 纳管系统与审核明细只读接口表

2026-12-22 · 以下 7 个接口需部署对应版本并为原凭据开通明细权限。原 8 个接口见[现行只读接口表](review-data-integration-api-table.md)。

对接方沿用已经收到的**同一枚只读凭据**。可查询授权系统、各材料域的全部留存轮次、各检查项的分数与详细值、证据、整改、清单和进度。负责人、联系人及其联系方式不在交付范围。

## 直接查询

统一使用 `GET /api/integration/v1` 下的路径，无请求体。**直接调用 `/reviews` 即可获取检查项和详细值，无需先查系统列表、材料域、轮次或检查项 ID。** 下列名称、编号和数据均为示例，实际请求中的中文按 UTF-8 做 URL 编码。

```http
GET /api/integration/v1/reviews?system_name=示例业务系统 HTTP/1.1
Host: review.example.invalid
Authorization: Bearer <原只读凭据>
Accept: application/json
```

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

## 7 个只读接口

| 编号 | GET 路径 | 适用场景和返回内容 | 专用参数 |
| --- | --- | --- | --- |
| 01 | `/reviews` | 主查询。概览、系统信息、域和轮次、审核报告结构化内容、全部检查项详情、整改、证据、有效材料目录及关联清单值 | 见下表 |
| 02 | `/materials/{source_id}` | 阅读证据或未引用材料。返回正文及解析提示、标注可定位原句的阅读版 PDF，或基准与本轮文字差异 | `format` 取 `markdown`（默认）、`pdf` 或 `comparison` |
| 03 | `/extractions` | 直接查工作簿目录、表头、各表行值、变更、来源、资产概述及拓扑图标识。可单独读取某类清单或某张表 | `workbook_type`、`sheet_name`、`header_view`（`original` 或 `current`）、`q`、`format`（`json` 或 `xlsx`） |
| 04 | `/topology/{image_id}` | 获取可公开的拓扑图，图片格式见 `Content-Type` | 无 |
| 05 | `/monitor-commands` | 监控对象、来源行、指标、Bash 和 PowerShell 参考、待补参数、就绪状态、告警及影响 | `category`、`q`、`format`（`json` 或 `xlsx`） |
| 06 | `/assets/history` | 正式台账可见业务字段的历史变更、前后值、版本、来源类型、时间及原因 | `table_code`、`record_id`、`field_code`、`from`、`to`、`source_type`、`operation` |
| 07 | `/progress` | 任务与交维进度。返回阶段、文件和检查项进度、时间、错误摘要、关联轮次、事件说明、已存检查事实和当前进度统计 | `kind`（`task` 或 `milestone`）、`task_id`、`event_id`、`active`、`status`、`processing_status`、`summary_status`、`q` |

### 通用查询规则

- 01、03、05、06、07 都接受 `system_name`（登记名或别名去除空白后精确匹配，英文区分大小写）或 `system_id`，二者选填其一。均不传时查全部授权系统。`review_domain` 可选 `B`、`M`、`S`、`S-OS`，省略时查全部可见域。名称歧义时返回 `409` 和可见候选 ID，直接用 ID 重试即可。
- 01、03、05 支持 `scope=latest` 和 `scope=history`，默认按每个系统的每个可见域分别取最新轮次，`history` 包含全部留存轮次。指定 `review_run_id` 时直接定位该轮，无需指定系统或域。01 的 `review_item_id` 同样可直接定位历史记录。精确 ID 与显式 `scope` 互斥，其他条件须与对象归属一致。
- JSON 列表使用 `schema_version: 1`、`items[]`、`next_cursor`。`limit` 默认 20，最多 50。01 按轮次分组，03 按工作表分组，05–07 按记录分页。01、03、05 的 JSON 每页还受大小限制，实际返回条数可能小于 `limit`。游标从首批查询起有效 30 分钟，只供同一凭据和查询使用，逐页复核权限。游标失效时从首批重新查询，按稳定 ID 去重。
- 02 和 04 用 01 或 03 内联提供的文件标识按需读取，标识须按 URL 组件编码。文件请求可使用 `Accept: */*`，错误仍返回 JSON。03、05 默认返回 JSON，`format=xlsx` 限定一个 `review_run_id`，按所选轮次及筛选条件生成安全副本，不传 `cursor` 和 `limit`，仅 03 可用 `workbook_type` 限定单类清单。**审核报告只提供结构化数据，无报告文件下载。**
- 07 省略 `kind` 时同时查任务和交维事件。传 `task_id` 或 `event_id` 其中之一可直接查单条详情，返回相同的列表结构。06 和 07 独立按历史记录和进度事件查询，不受最新审核轮次限制。

### 01 的查询选项与返回结构

| 参数 | 含义 |
| --- | --- |
| `view` | 默认 `detail`，返回汇总与明细。`summary` 仅取概览、系统、各域和轮次汇总 |
| `report_view` | 默认 `merged`，包含复审沿用项。`raw` 仅取当轮实际审核内容的对外视图 |
| `q`、`system_type`、`system_status` | 分别按可见系统名称或别名关键词、系统类型、系统状态筛选 |
| `item_name`、`review_item_id`、`item_status` | 按检查项名精确查询、按 ID 定位单项或筛选 `passed`、`warning`、`failed`。默认包含全部检查项 |
| `priority` | 只返回有相应整改优先级的检查项，取 `high`、`medium`、`low`。检查项筛选仅适用于 `detail` |

- `overview` 统计匹配系统及可见域的系统数、通过和失败数、通过率、最近 8 个有分数的系统均分、样本数及活跃任务数。`items[].system` 含系统名称、别名、类型、最新状态、最近审核时间、各域最新轮次及次数、按检查项数加权的分数和覆盖率。系统概览按当前可见范围计算，与所查历史轮次的 `run` 分开展示。检查项过滤不重算系统和轮次分数。
- 每组的 `review_domain` 与 `run` 标明所属域、轮次 ID、系统及域内轮号、时间、类型（`full`、`recheck`、`force_pass`）、状态、分数、通过率、预警数和覆盖率。预警计入通过，人工确认保留原项分数。`report` 按留存情况提供基准轮次、人工确认标记、材料大小、范围、目标项、缺交项、完成数、等级分布、覆盖明细、预警、解析提示、版本与整改列表。用历史轮次可还原评分趋势。尚无审核的可见域返回 `run: null` 和空明细。
- `checks[]` 给出逐项结果，`evidence[]` 和 `materials[]` 在各检查项内列出证据定位、对外材料名、实际来源轮次、引用与继承关系、解析状态、`source_id`、`preview_status`、`markdown_status` 和 `can_compare`。02 的对比状态包括 `inherited`、`no_baseline`、`identical`、`same_text`、`changed`。材料与图片按文件内容核验后开放，原始路径和上传文件名不对外返回。未核验时状态为 `restricted`，不下发阅读标识。02 的 PDF 为阅读副本，04 返回移除元数据的 PNG。
- `workbooks[]` 按轮次共享，包含关联表头与 `rows[]`，用检查项的 `workbook_refs[]` 关联。大轮次或大表可跨页，`continued: true` 表示该组在下一页继续。合并时用 `system_id + review_domain + review_run_id` 定位一轮，按 `review_item_id` 拼接检查项，按工作簿类型、表名、`table_code` 和原行号拼接行值。展示轮号不能代替 ID。

## 检查项详情字段

01 的批量结果和按 ID 查询的 `items[].checks[]` 使用同一字段定义。以下字段按保存情况提供。

| 分组 | 字段与含义 |
| --- | --- |
| 归属 | `system_id`、`review_domain`、`review_run_id`、`run_no`、`domain_run_no`、`review_item_id`、`item_name` |
| 结论 | `score`、`pass_threshold`、`passed`、`score_level`、`review_status`、`reason`、`scored_by` |
| 计分 | `score_detail` 含完整性、合规性、证据质量、缺陷风险。另有封顶前分数 `score_before_required_cap`、封顶调整 `required_cap_adjustment` 和扣分明细 `deductions[]` |
| 缺失和整改 | `missing_fields`、`critical_missing_fields`、`optional_missing_fields`、`suggestions`、`semantic_findings`、`critical_semantic_findings`。发现可含字段、问题、证据、确定性和影响 |
| 逐字段数据 | `fields[]` 含字段名称、是否命中、实际值、可用置信度、来源、原句、证据 ID 和可用定位。保留数字 0、布尔值 false、列表及多值结构 |
| 工作簿 | `workbook_validation` 含状态、规则及模板版本、必填总数和失败数、阻断明细、普通缺项分组、风险提示和自动处理。保留表、行、列、单元格、冲突首行、问题总数及截断标识 |
| 关联与沿用 | `asset_cross_check` 为同域资产关联核对统计。`inherited_from_run_no`、`evidence_run_id`、`evidence_run_no` 区分沿用和实际来源。工作簿项附 `workbook_refs[]`，列出可关联的类型、表名和来源轮次 |
| 数据可用性 | `detail_status` 取 `complete`、`partial`、`summary_only`。历史未存的值为 `null`，只存部分问题时以总数和 `truncated` 为准。受限内容用 `withheld` 标记，不能据此推断原材料缺失 |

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

资产项由程序核验，`fields` 可能为空。01 默认随检查项给出关联清单行。若只需清单，可直接用 03 按系统名、表名查值，省略类型和表名时返回可见工作表，免查目录。

```http
GET /api/integration/v1/extractions?system_name=示例业务系统&review_domain=B&sheet_name=物理主机清单&header_view=current HTTP/1.1
```

03 的响应节选。01 的 `workbooks[]` 使用相同的表和行结构。`source_run_id` 可以早于查看轮次，`fields` 按列代码给出实际业务值。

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

工作簿类型包括 `assets`、`interfaces`、`k8s`、`devices` 等。03、05 读取选定轮次已保存的数据，包含未通过轮次。账号类检查保留评分、缺项、核验统计和可公开业务信息，账号口令表原件与账号明细受限。正式台账目录与当前记录沿用现行两个资产接口，变更记录查 06。

## 按需复核

下列路径均省略前缀。文件标识是服务端返回的不透明字符串，无法通过系统名称或文件名拼接。请勿将文件标识用作永久业务主键。

| 需求 | GET 请求 |
| --- | --- |
| 读取已核验材料的正文或前后差异 | `/materials/{source_id}?format=markdown` 或 `/materials/{source_id}?format=comparison` |
| 取某系统清单，查找 `images[].image_id` 后按需打开拓扑图 | `/extractions?system_name=示例业务系统`，再取 `/topology/{image_id}` |
| 直接查询主机监控参考 | `/monitor-commands?system_name=示例业务系统&category=host` |
| 查询台账的端口变更 | `/assets/history?system_name=示例业务系统&table_code=middleware&field_code=listen_port&from=2026-01-01T00:00:00Z` |
| 直接读取系统的活动任务 | `/progress?system_name=示例业务系统&kind=task&active=true` |
| 直接读取已知轮次的交维事件 | `/progress?event_id=run%3A86` |

06 的时间范围两端均包含，推荐带时区的 ISO 8601 时间。07 的事件编号格式为 `run:轮次ID` 或 `task:任务ID`。`stats` 统计当前筛选结果中的任务和事件记录数，默认两类都返回，同一工作可能有任务和事件各一条。

## 接入与异常处理

- 原只读令牌及来源网络限制继续生效。每枚凭据与来源 IP 合计每分钟最多 120 次。批量读取优先用 01，阅读、对比和清单导出按需请求。
- 所有返回均排除负责人、联系人、电话、邮箱、凭据和密钥。若检查规则涉及联系人，允许显示“联系人字段缺失”等结论，不提供人员取值。受限文件可能只有状态。下载内容为对外阅读副本。
- `401` 核对原凭据，`403` 核对调用来源、接口权限和方法，`404` 核对系统、域、轮次及子资源归属，`409` 查看游标失效、来源缺失、歧义或内容受限的原因，`413` 表示单条数据超过 16 MiB 上限，`422` 修正参数。遇 `429` 按 `Retry-After` 等待。遇 `502/503` 保留请求标识，稍后重试。
- 查询不会发起审核、重算结论、重试摘要、修改台账或执行监控命令。
