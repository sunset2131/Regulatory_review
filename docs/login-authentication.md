# 账号登录与权限管理

默认网页登录账号为 `admin`。初始密码为 `admin`，仅能在服务器本机使用。首次登录后设置新密码才能打开工作台。`admin` 是唯一的平台管理员。各账号持有独立密码和会话，单次正式会话有效 8 小时。

## 初始化和启动

Linux 容器部署请按[容器部署说明](../deploy/README.md)初始化。初始或临时密码不能从发布端口登录。进入部署目录后，使用 `docker compose --env-file "$ENV_FILE" exec backend python scripts/manage_admin.py activate` 在服务器终端交互改密。已有正式密码时，直接访问部署配置中的 `PUBLIC_ORIGIN` 登录。HTTP 仅适合本机或可信内网，外部台账服务凭证仍要求 HTTPS。

更新前停止旧服务并备份 PostgreSQL。覆盖后端和完整的前端构建，沿用服务器自己的 `.env`、数据库与上传目录。认证依赖 Python 标准库。用部署所用的 Python 执行以下命令，将 Alembic 升级至当前代码要求的版本。单管理员认证从 `20261203_02` 开始提供。

Windows 便携版请在项目根目录的同一 PowerShell 窗口操作。直接启动 Python 和 `project.bat` 时应使用同一配置。按实际目标把示例中的 `.env` 换成对应文件。若进程使用 `DATABASE_URL` 覆盖值，先核实主机、库名和连接账号，再决定是否清除覆盖值。

```powershell
$env:PLATFORM_ENV_FILE = (Resolve-Path -LiteralPath '.env').Path
if (Test-Path Env:DATABASE_URL) { throw '请先核对进程中的数据库连接，确认使用配置文件后再清除覆盖值。' }
.\localinstall\runtime\python\python.exe -X utf8 .\backend\scripts\manage_database.py upgrade
.\localinstall\runtime\python\python.exe -X utf8 .\backend\scripts\manage_database.py check
```

版本检查通过后，用 `SELECT count(*) FROM platform_auth.accounts;` 在目标库确认管理员数量。仅在无管理员且需要默认账号时执行下面两条命令。在交互式终端按提示改密，完成后使用新密码登录。

```powershell
.\localinstall\runtime\python\python.exe -X utf8 .\backend\scripts\manage_admin.py init
.\localinstall\runtime\python\python.exe -X utf8 .\backend\scripts\manage_admin.py activate
```

已有管理员时保留原账号。完成检查后，依次执行 `.\project.bat --check`、`.\project.bat --start`。

Linux 使用已安装后端依赖的虚拟环境。初始化和激活仅用于确需新建默认账号的空账号表。

```bash
.venv/bin/python backend/scripts/manage_database.py upgrade
.venv/bin/python backend/scripts/manage_database.py check
```

按上方相同条件核对账号后，如需初始化，请在交互式终端执行以下命令。

```bash
.venv/bin/python backend/scripts/manage_admin.py init
.venv/bin/python backend/scripts/manage_admin.py activate
```

若选择在网页完成首次改密，请在 `init` 后跳过命令行激活，仅开放本机入口并启动服务。从服务器本机打开 `http://127.0.0.1:<前端端口>/` 登录。可在 Windows 远程桌面操作，也可通过 SSH 本地端口转发访问 Linux 的回环入口。重复执行 `init` 会保留已有密码。

## 管理普通账号

升级至 `20261228_05` 后，既有系统、任务和上传归 `admin`。其他账号保留原密码，旧会话失效，重新登录后默认没有历史授权。

1. 使用 `admin` 进入「系统设置 → 账号管理」。通过「新增账号」创建普通账号，通过「管理权限」启用、停用或勾选额外系统。保存后生效。
2. 管理员可维护全部系统。普通账号可维护自建和授权系统，包括相关审核、报告、材料和台账。撤销授权不改变所有权。停用账号会注销其会话，保留业务记录。排队与执行中的任务在开始和写入结果前核对权限。
3. 负责人名单共用，关联的系统按权限显示。涉及无权访问系统的联系人变更交由 `admin` 处理。普通账号可修改自己的登录密码，系统设置只读，地址和凭据显示为星号。
4. 原有对外服务凭证仍按原配置访问 `admin` 名下的数据。网页授权不会扩大服务凭证的可见范围。

也可以在服务器终端创建普通账号，将 `example_user` 替换为新账号名。

```bash
python backend/scripts/manage_admin.py create --username example_user
```

容器内使用 `python scripts/manage_admin.py create --username example_user`。账号以小写英文字母开头，允许小写英文字母、数字、点、下划线、连字符，最长 32 个字符。按提示输入两次正式密码，随后可在网页登录。重名时不会覆盖原账号。登录页不提供自助注册。

## 修改、重置和退出

工作台右上角的账号菜单提供修改密码和退出。日常改密校验当前密码，并撤销该账号在所有设备上的旧会话。退出只撤销当前会话。两项操作均不影响其他账号及已入队的审核任务。

新密码和重置用的临时密码须为 8 至 128 个字符，并包含至少一个大写和一个小写英文字母。

忘记密码时，在服务器交互式终端运行 `manage_admin.py reset --username example_user`，按提示输入两次临时密码。命令撤销该账号的旧会话。随后运行 `manage_admin.py activate --username example_user` 完成本机改密。这两条命令省略账号时默认操作 `admin`。运维命令没有密码参数。

## 内网 HTTP 与代理

浏览器可直接通过服务器的内网 HTTP 地址访问工作台。HTTP 入口用于可信内网部署，因为密码和会话通过 HTTP 传输。首次登录和使用临时密码改密时，从服务器本机回环地址进入。

生产反代应覆盖 `X-Forwarded-For` 和 `X-Forwarded-Proto`，保留浏览器发送的外部 `Host` 和端口。由已配置的可信代理传递实际客户端地址和协议。使用 Python 的前端代理时，将网关指向前端服务并让后端仅对该前端代理或运维回环入口开放。`SETTINGS_TRUSTED_PROXY_CIDRS` 默认信任同机回环。将网关放在独立主机上时，仅加入该网关与实际经过的受信代理地址。公开入口的实际客户端地址不能伪装成本机回环地址。

`GET /api/health` 保留无会话访问以供探针使用。浏览器写请求须与页面同源。模板下载、证据、审核和系统设置请求需要正式会话。

根路径 `/` 仅返回通用存活状态；`/docs`、`/redoc`、`/openapi.json` 需管理员会话，避免公网匿名探测接口结构。

## 台账接口

浏览器台账操作使用平台会话。外部程序如需 HTTP 对接，可在服务器启动环境配置 `AUTH_ASSET_LEDGER_TOKEN`，使用至少 32 字符的随机值。配置缺省时关闭此入口。调用方通过 HTTPS 发送 `Authorization: Bearer <凭证>`。凭证仅用于台账目录、清单、记录、历史和同步状态查询，以及记录新增、修改和逻辑失效。轮换时更新该环境变量并重启服务。直接连接 PostgreSQL 的调用继续使用既有数据库角色。

如外部应用只需读取审核评分与资产数据，使用独立的 `AUTH_REVIEW_READ_*` 只读集成配置，按系统、材料域和调用来源 CIDR 限定；不得复用管理员登录或 `AUTH_ASSET_LEDGER_TOKEN`。具体配置及接口见[纳管审核数据只读集成接口](review-data-integration.md)。

开发和联调环境的浏览器也应通过同源前端入口请求 `/api`。服务启动、审核入队和现有文档工具的依赖检查按主项目流程执行。
