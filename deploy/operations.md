# 纳管平台容器运维

首次安装见[快速部署](README.md)。以下命令在 `deploy` 目录执行。请将配置文件路径改成这套部署实际使用的位置。旧版可能使用 `/etc/regulatory-review/review.env`。

```bash
ENV_FILE="$HOME/.config/regulatory-review/review.env"
review_compose() { docker compose --env-file "$ENV_FILE" "$@"; }
review_compose config --quiet
```

使用干净的终端，避免同名环境变量覆盖文件配置。配置文件权限设为 `0600`。`config --quiet` 只校验编排，分享日志时不要附带完整配置或密钥。

## 准备镜像

平台只构建 `frontend` 和 `backend`。从[独立文档服务](https://github.com/sunset2131/document-processing-service)的发布方获取镜像包。使用默认版本时，导入后核对 revision 是否为 `545ec6c0068febb61094ede1556e22eec77160d9`。

```bash
docker load -i /path/to/document-service.tar
docker image inspect document-processing-service:1.2.0-545ec6c0068f \
  --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

可通过 `PLATFORM_FRONTEND_IMAGE`、`PLATFORM_BACKEND_IMAGE`、`DOCUMENT_SERVICE_IMAGE` 指定独立镜像标签。构建前后端时保持 `ENTITY_INFORMATION_ENABLED` 一致。

### 升级图文阅读服务

已有部署先核对数据库版本和在途任务。已达到 `20261228_05` 的实例无需为图文阅读另做迁移。备份原镜像引用、编排文件及受保护的环境文件。按原项目名和原有覆盖文件启动，保留五个卷、数据库连接、服务凭证、域名、端口及转发。仅在环境文件中更新三个镜像引用。先验证新镜像能以原参数启动，再在任务空闲时切换。

同机后端沿用 `http://document-service:8000`，无需映射新的宿主机端口。平台的 40 MiB 单文件和 300 页限制保持不变。登录后检查已保存连接、阅读能力、Word 图文、Excel 续读、PDF 预览及历史报告。旧版本不支持图文包时仍可读取纯文字。若验收失败且数据库版本未变，可恢复原镜像配置并重新创建这三个服务，保留现有数据卷。

构建默认从 `https://registry.npmjs.org/` 下载锁文件指定版本，并校验完整性。内网构建机可以在私有 env 文件设置 `NPM_REGISTRY=https://npm.example.com/`，两个目标会共用此构建参数。请使用可从构建网络访问的地址，不在 URL 中放凭证。下面的备用命令需要手工给两条 `docker build` 传入相同的 `--build-arg NPM_REGISTRY=https://npm.example.com/` 才能使用自选仓库。

### 无 buildx 的构建机

优先使用 `review_compose build frontend backend`。若 Docker 仅提供旧构建器，可在 `deploy` 目录执行以下命令。示例使用默认镜像名及功能开关。

```bash
DOCKER_BUILDKIT=0 docker build -f Dockerfile --target frontend -t regulatory-review-frontend:local ..
DOCKER_BUILDKIT=0 docker build -f Dockerfile --target backend -t regulatory-review-backend:local ..
```

构建需要访问 npm、PyPI、Debian 软件源。若网络受限，在可联网的构建机完成构建后离线交付。

### 离线交付

两台机器的 CPU 架构须匹配。构建机导出三个镜像，记录镜像 ID 和文件摘要。

```bash
docker image save -o review-images.tar regulatory-review-frontend:local \
  regulatory-review-backend:local document-processing-service:1.2.0-545ec6c0068f
sha256sum review-images.tar > review-images.tar.sha256
```

把归档和校验文件、同版本 `deploy` 目录一并交付。保留 `compose.yaml`、`listeners.yaml`、`init_env.py` 和 `.env.example`。凭证、数据库、私钥和业务材料单独保管。

```bash
sha256sum -c review-images.tar.sha256 && docker load -i review-images.tar
```

目标机跳过构建。已有数据按下文升级，空库按[首次安装](README.md)初始化。

## 入口和凭证

| 配置项 | 作用 |
| --- | --- |
| `TLS_ENABLED=false` | 前端 HTTP，默认 8080。不会挂载证书目录。 |
| `TLS_ENABLED=true` 或未设置 | 前端 HTTPS，默认 8443。证书缺失时启动失败，不自动降级。 |
| `PUBLIC_ORIGIN` | 浏览器实际访问的完整来源，只写协议、主机和非默认端口。80 或 443 为对应协议的默认端口时省略。 |
| `PUBLISH_ADDRESS`、`PUBLISH_PORT` | 宿主机绑定地址和端口，默认仅本机。修改后同步修改 `PUBLIC_ORIGIN`。 |
| `SETTINGS_ALLOWED_CLIENT_CIDRS` | 允许打开设置页的客户端网段，默认包含回环和私有网段。 |
| `INGRESS_PREFIX` | 默认 `172.30.249`。前端使用该 /29 网段的 .6，后端只信任此代理地址。 |

平台的浏览器入口、后端访问文档服务的 URL、外部台账 API 的凭证要求相互独立。浏览器使用 HTTP 时，外部台账专用 Bearer 凭证仍须通过 HTTPS 调用。

**证书权限。** 前端以 UID/GID 10001 运行。若使用专门为平台准备的证书副本，可按下例授权。不要改变其他系统共用的私钥权限。

```bash
TLS_DIR=/etc/regulatory-review/tls
sudo chown root:10001 "$TLS_DIR" "$TLS_DIR/server.crt" "$TLS_DIR/server.key"
sudo chmod 750 "$TLS_DIR"
sudo chmod 644 "$TLS_DIR/server.crt"
sudo chmod 640 "$TLS_DIR/server.key"
```

## 自动接入与换密

新装运行 `python3 init_env.py`。如需单独指定新配置路径，可用 `python3 init_env.py --output /私有目录/review.env`，并将本页开头的 `ENV_FILE` 改成该路径。配置保存在支持硬链接的本地文件系统，文件权限为 `0600`。重复执行不会覆盖原文件，也不会连接数据库。

**配置项及用途**

| 参数 | 由谁使用 |
| --- | --- |
| `SETTINGS_ENCRYPTION_KEY` | 后端加密网页保存的凭证。与数据库一起备份，请勿重新生成或当作文档 Token 使用。 |
| `DOCUMENT_SERVICE_DEFAULT_TOKEN` | 自动生成的单个调用方凭证。平台只把它用于 `http://document-service:8000`。 |
| `DOCUMENT_CLIENT_TOKENS` | 文档服务端的调用方映射。模板通过变量引用复用上述平台凭证。保留引用和定义顺序，不要给整个 JSON 再套单引号，否则引用不会展开。 |
| `DOCUMENT_SERVICE_URL` 与 `DOCUMENT_SERVICE_TOKEN` | 手动部署锁定。一般保留注释。进程环境里即使是空字符串也会锁定对应字段。 |

**如何修改和恢复**

- 默认显示为「文件配置」。若想使用另一套服务，在网页同时提交新地址和匹配的新 Token。网页操作不会改写文档服务的授权表。保留 PostgreSQL 和原加密密钥时，重建容器后网页覆盖仍然生效。
- 要回到同机服务，在网页选择成对恢复文件配置，保存后测试「已保存设置」。若进程或 `/app/settings/.env` 已显式设置任一服务字段，自动配对会停用，先核对原有配置来源。
- 同机换密前排空任务。使用模板引用时，只更新私有配置的 `DOCUMENT_SERVICE_DEFAULT_TOKEN`，使用新的 32 字节随机十六进制值。执行 `review_compose up --no-build -d --wait` 重建相关容器，检查是否仍有网页覆盖并测试连接。手动管理 JSON 映射时须同步更新服务端授权。
- 旧版独立映射仍有效。未设置自动变量时，平台继续读取原来的网页或部署配置。升级已有系统无需运行初始化命令。

## 日常操作

| 目的 | 命令 |
| --- | --- |
| 查看状态 | `review_compose ps` |
| 查看日志 | `review_compose logs --tail=100 frontend backend document-service` |
| 停止服务 | `review_compose stop` |
| 启动或应用配置 | `review_compose up --no-build -d --wait` |

切换 HTTP 与 HTTPS 会改变来源配置，需等在途任务结束后重新执行 `up`。只执行 `restart` 不会加载新的编排配置。

- 同一数据库只运行一个协调器。多套环境应分开项目名、网段、端口、数据库和私有配置。保持原部署的 Compose 项目名以复用卷，默认名为 `regulatory-review`。
- 停机时先等在途任务结束，再执行 `review_compose stop`。后端退出时仍需连接 PostgreSQL 释放协调器锁。等后端停止后再停数据库或断开网络，提前断网可能导致停机超时。
- PostgreSQL 保存审核结果、台账和网页凭证密文。保留 `uploads`、`outputs`、`logs`、`data`、`settings` 五个卷。网页部署设置位于 `/app/settings/.env`，文件日志位于 `/app/logs`。升级不要使用 `down -v`。
- 文档服务默认 2 vCPU、2 GiB，单文件 40 MiB，PDF 300 页。服务故障时历史报告和原 PDF 仍可查看，Office 预览可能返回 503。服务恢复、连接测试通过后再提交失败的审核。
## 审核耗时核对

在后台进程和审核工作进程日志中按同一个任务编号查找以下事件。需要关联导出时，从审核任务取得 `review_run_id`。记录毫秒数时应同时记录材料规模、数据库类型及测试环境。

| 事件 | 可读信息 | 统计范围 |
| --- | --- | --- |
| `review_task_claimed` | `task_id`、`queue_ms` | 任务创建到工作进程领取。上传 ZIP 的网络和校验时间在这之前 |
| `review_stage_timings` | `task_id`、`outcome`、`elapsed_ms`、`stages_ms` | 单个工作进程的总耗时及顺序阶段。重复进入同一阶段时累计。异常退出可能只有最后一条心跳 |
| `ai_request_started` | `task_id`、`purpose`、`attempt`、`slot_wait_ms` | 该次调用等候可用模型并发名额的时间 |
| `report_rendered` | `run_id`、`format`、`outcome`、`elapsed_ms` | 单次导出渲染，包含失败尝试，不含下载传输 |

`detecting_domain` 包含材料类别判断和审核准备，`extracting_workbooks` 是清单提取。`reviewing` 包含各检查项、模型等待及这期间的懒加载和补充解析，子线程仅更新计数。`persisting` 包含保存、提交和返回前的清理。进度和阶段时间由编排线程统一切换。模型调用可以并行，直接相加会重复计算。日志没有任务汇总时应结合心跳、进程退出和任务最终状态核对，不能当作零耗时。

## 网页部署参数在容器中何时生效

设置接口在响应顶层返回部署模式 `deployment_mode`：`compose`（项目 `compose.yaml` 后端固定注入）、`container`（后端镜像预置，或存在 `/.dockerenv`、`/run/.containerenv` 时兜底识别）或 `native`。仅容器模式下的「部署参数」分组应用只读边界，其他分组与原生部署不受影响。网页保存仍写入后端 settings 卷的 `/app/settings/.env`，它与宿主机传给 Compose 的 `--env-file` 是两个文件，网页不会改写编排或重建容器。

| 归属（`managed_by`） | 涉及字段 | 修改方式 |
| --- | --- | --- |
| `environment`（进程注入） | Compose 注入的数据库地址、Markdown 开关、后端监听与挂载目录等；任何数据库池参数若被注入同样锁定 | 修改宿主机私有配置或编排及挂载，执行 `review_compose up -d --force-recreate backend`。数据库与目录变更需先迁移数据 |
| `frontend`（前端容器） | `FRONTEND_HOST`、`FRONTEND_PORT`、`VITE_API_PROXY_TARGET`、`PROXY_READ_TIMEOUT`，页面提示「请在前端容器查看」 | 前端不读取后端 settings 卷。在私有配置或前端服务环境中修改并重建前端容器，更改来源时同步核对后端允许来源 |
| `build`（镜像构建） | `ENTITY_INFORMATION_ENABLED`，页面显示后端镜像内 `settings-build.json` 的记录值，缺失或格式不符时显示「未知」 | 修改构建参数，用同一参数重新构建并更新前后端两个镜像 |

默认 Compose 未注入的数据库池与超时 5 项（连接池容量、额外连接数、连接超时、等待超时、锁超时）仍可在网页保存，写入 `/app/settings/.env` 后执行 `review_compose restart backend`，再核对生效值。未启用的参数维持原有状态，当前没有运行效果。

容器模式下提交含被管理字段的保存或恢复（含混合批次）会被整体拒绝，返回 `422` 及各字段的维护提示，文件与历史不变；原生部署保留原语义，进程注入字段在网页保存备用值。复用旧卷升级时，`.env` 中的历史备用值保留但不展示、不被改写。

**权限边界。** 管理员登录只覆盖网页可编辑字段；进程环境、编排文件、镜像构建参数与前端容器配置属于服务器运维，须在部署端修改。设置接口的登录、内网网段与同源校验不变。

### 改动后核对

- `GET /api/settings` 顶层 `deployment_mode` 与实际部署一致；网页 `.env` 中的同名变量或请求参数不改变识别结果。
- 容器模式：默认 Compose 的 8 个注入字段、4 个前端字段与 1 个构建开关只读，前端字段值为空，`DATABASE_URL` 只显示凭证是否已配置；混合批次返回 `422` 且文件、历史不变。
- 仅未注入池参数的批次保存成功，重启后端后核对生效值。
- 原生模式保存进程注入字段仍写入备用值；其余分组行为不变。

## 已有部署升级

1. 留存旧镜像、私有配置、设置加密密钥与证书。用同版本的 `compose.yaml` 和 `listeners.yaml` 准备新镜像，首次引入 HTTP 选项时务必更新前端镜像。旧 HTTPS 配置可以沿用。
2. 暂停新提交，等待任务结束。执行 `review_compose stop frontend backend`，备份同一时点的 PostgreSQL 和持久卷。若从 Windows 迁入，先用 `project.bat --stop` 停旧服务，恢复原上传目录的相对路径。
3. 确认 `DATABASE_URL`、`SETTINGS_ENCRYPTION_KEY`、项目名和卷指向原部署，单独执行下列命令。发生错误先停止操作。已有管理员无需再次初始化。

```bash
review_compose run --no-deps --rm backend python scripts/manage_database.py upgrade
review_compose run --no-deps --rm backend python scripts/manage_database.py check
review_compose up --no-build -d --wait
```

4. 核对 `/api/health`、管理员登录、设置保存、文档服务探针、历史轮次、原件下载、报告、台账同步和修改历史。当前迁移 `20261228_05`，历史系统和审核归 `admin`，保留密码并注销其他账号的旧会话。检查普通账号可见范围、共享负责人和脱敏设置。已有普通账号或独立业务记录时禁止直接降级到共享版本。`20261228_03` 和 `20261228_04` 新增任务私有解析明细、执行代次和恢复信息，降级会删除这些记录。此前 `20261228_02` 新增上传增量选项和完整审核私有快照。旧轮次无需回填，回退会丢失这两列。此前 `20261228_01` 为审核任务新增可空的 `material_feedback_json`。旧任务无需回填。降级会删除任务反馈列，请先备份。用测试包核对缺件提醒、任务自动入队和报告导出。此前 `20261227_02` 新增负责人名单关联和版本检查，升级后按[负责人名单升级核对](#负责人名单升级核对)处理。`20261227_01` 新增人工确认记录，已有记录时拦截降级。此前的 `20261223_01` 允许在服务器终端[创建额外账号](../docs/login-authentication.md)，保留原账号和会话。此前的 `20261212_03` 删除内部资产检索的五张派生缓存表及投影队列，并移除审计触发器中的投影入队语句。正式台账、审计、历史报告与原始文件保留。回退需同时恢复升级前的数据库和程序。上一版迁移 `20261212_02` 将 ZIP 编码移入「审核与任务」，清除废弃的本机转换工具配置。运行中遇到升级锁占用时，应先确认旧协调器已停止。

**回退。** 停止新协调器，单独保留升级后新增数据，恢复同一时间点的程序、编排文件、数据库、卷和凭证。核对增量任务、原件和通知后再开放入口。回退至 `2c572ee` 时，旧版还要求在部署层显式授权相同的文档服务 HTTP 基址。单独回退数据库迁移不能还原已清除的本机路径。

旧版 HTTPS 隔离演练记录见[任务四验收](../docs/superpowers/plans/2026-12-12-document-service-linux-cutover.md)。


### 材料解析与任务恢复

新任务默认记录解析明细。关键材料核对默认处于观察模式，自动恢复默认关闭。切换策略前先完成在途任务并备份，按[运行与验收](../docs/renovation/21-material-reliability.md#11-运行与验收)核对适用范围。Compose 中修改 `REVIEW_EVIDENCE_MODE` 或 `REVIEW_RECOVERY_ENABLED` 后需要重新创建后端容器。旧轮次不回填，升级后首次增量复审可能按新策略重新计算。

## 负责人名单升级核对

1. 先完成在途审核和上传，核实数据库、上传目录、旧程序及配置均有备份。前端、后端与数据库一同升级。确认迁移头为 `20261228_05`。旧客户端无法继续提交纯文本负责人。
2. 在「负责人列表 → 历史待核对」逐系统检查。原记录保持可读，不会按同名、同电话或相同邮箱直接绑定。先补全名单中的姓名和邮箱。电话选填，允许多人共用。历史记录和名单均有电话时，号码不一致的记录会列为资料冲突。旧文本未经核对不向该人员发信。
3. 进入每个系统的负责人页，核对完整名单、各人开关和遗漏项，确认整组后再保存。若发现选错，可在没有后续修改时撤回本次核对，恢复原有待核对记录。发生版本冲突时刷新，重新核对后再保存。恢复、启停、名单修改与重试 AI 说明均不会补发旧通知。
4. 用测试邮箱和模拟 SMTP 验证已核对人员可以接收新轮次通知、关闭开关后不发送。不要使用真实用户做演练。旧任务或审核中途名单变化时，审核结果仍保留，任务提示重新核对。确认后只影响后续审核。
5. 一旦已有关系、通知版本或核对记录，迁移会拒绝有损降级。程序整体回退使用同一备份时点的数据库、材料和服务镜像，先记录升级后的新增业务及其恢复方式，禁止只换回旧后端。
