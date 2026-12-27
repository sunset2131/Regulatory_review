# PostgreSQL 15 部署与 SQLite 迁移

## 环境与边界

Windows Server 2016 Datacenter 使用 PostgreSQL **15 系列最新小版本**（2026-10-19 官方版本表为 15.19，下载时以最新 15.x 为准）。15 系列支持至 2027-11-11，应提前规划系统升级。参考 [Windows 测试平台](https://www.postgresql.org/download/windows/) 和 [版本支持周期](https://www.postgresql.org/support/versioning/)。WSL 15.9 能做兼容测试，不建议以旧补丁版投产，也不能代替 Server 2016 原生安装验证。

应用运行时使用 PostgreSQL。未配置连接或连接使用 SQLite 时，后端会在启动前报错。历史 SQLite 可按下文用独立工具预检和迁移，原库用于核对和备份。

## 安装与依赖

Windows 安装 PostgreSQL Server 和 Command Line Tools，pgAdmin 可选。优先只监听本机；跨主机应限制防火墙/pg_hba.conf 并配置 TLS。Docker 测试须用持久卷，本机测试优先绑定 127.0.0.1。管理员执行以下 SQL（自行替换口令，不提交仓库）：

```sql
CREATE ROLE review_app LOGIN PASSWORD 'REPLACE_WITH_STRONG_PASSWORD';
CREATE DATABASE ai_review OWNER review_app ENCODING 'UTF8' TEMPLATE template0;
```

普通 Python 执行 `python -m pip install -r backend/requirements.txt`。便携部署需在联网 Windows x64 制包机重跑 `localinstall/export-dependencies.bat`，同步生成的 runtime、python-packages、manifests；旧 runtime 无 Alembic/psycopg，不能只复制清单。不要在 embeddable Python 中执行 `-m pip`。PostgreSQL 服务及 pg_dump/pg_restore 单独安装，不包含在便携 Python 中。上线时在实际 Server 2016 验证驱动加载和连接。

## 停服、预检和导入

### Windows 服务器直接运行

服务器应使用单独的配置文件、独立的 `ai_review` 库及非超级用户账号。`127.0.0.1` 始终指运行后端的机器。请保留服务器原有密钥和材料目录。

1. 停止服务器应用，保留原 SQLite 和材料目录。按前文创建空 PostgreSQL 目标库，更新服务器依赖包；确认 `localinstall/runtime/python/python.exe -c "import psycopg, alembic"` 能正常执行。
2. 修改服务器 `.env`：把旧 `DATABASE_URL=sqlite:///../data/ai_review.db` 行加 `#` 注释，增加服务器实际 PostgreSQL 连接。不改变其他配置。若终端已有 `DATABASE_URL`，先清除，环境变量优先于 `.env`（CMD 使用 `set DATABASE_URL=`；PowerShell 使用 `Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue`）。
3. 在同一 **CMD** 窗口中进入服务器项目根目录，指定所有 Python 命令和 `project.bat` 共用的配置文件绝对路径。使用分支文件时相应改为 `.env.main` 或 `.env.GOC`。核对目标库和进程环境变量。**带 `--init-schema` 会先在目标库建表或升级，之后才检查业务表是否为空。** 仅在确认要初始化的目标库上使用。

```bat
cd /d E:\Regulatory_review
set "PLATFORM_ENV_FILE=%CD%\.env"
if defined DATABASE_URL echo 请先核对进程中的 DATABASE_URL，确认使用配置文件后清除覆盖值再继续。
```

确认上述配置无误后执行初始化和预检。

```bat
.\localinstall\runtime\python\python.exe -u -X utf8 .\backend\scripts\migrate_sqlite_to_postgresql.py --source .\data\ai_review.db --init-schema
```

`--init-schema` 是显式的表结构写入许可；它会初始化/升级表结构，但预检不会写业务记录。仅对用于本项目的空目标库运行；脚本不会创建 PostgreSQL 数据库或账号，也不会修改 `.env`。

4. 确认预检通过后正式迁移，备份文件名必须未被使用过：

```bat
.\localinstall\runtime\python\python.exe -u -X utf8 .\backend\scripts\migrate_sqlite_to_postgresql.py --source .\data\ai_review.db --backup .\data\backups\before-postgresql-20261020.db --apply
```

若报告有 `unmapped_tables`，先确认这些是只需保留在 SQLite 备份中的旧表，确认后在**正式迁移命令**附加 `--allow-unmapped-tables`。若失败时已经创建备份，重试时换一个备份文件名；不删除或覆盖旧备份。不要在目标非空时强行重跑或清空数据库。

若导入发生完整性冲突，新版工具会报告 `table`、记录 `id`、`constraint` 和 `SQLSTATE`，不打印材料正文或数据库连接口令。例如 `23503` 表示外键引用不存在，`23505` 表示唯一键重复，`23514` 表示检查约束不满足。整笔业务导入会回滚；请保留错误定位信息后排查，不要关闭约束、删除源记录或反复清空目标库。旧工具若仅显示 `IntegrityError`，同步新版 `backend/db/sqlite_transfer.py` 后换新备份文件名重试。

如果明确是 `workbook_extractions_summary_source_run_id_fkey`，表示历史概述的来源轮次已不存在。同步新版 `backend/db/sqlite_transfer.py` 与 `backend/scripts/migrate_sqlite_to_postgresql.py`，可显式增加 `--repair-missing-summary-source`。该选项仅在临时 SQLite 迁移副本中将失效的 `summary_source_run_id` 置空，不删除提取记录、不修改概述正文、有效引用、概述状态或原库；完整备份仍保留原值。预检和导入输出 `repairs` 逐条列出旧值与新值，内容校验针对修复后的副本执行。其他孤立外键仍然拒绝迁移，不会关闭 PostgreSQL 约束。正式导入需停服并指定新的备份文件名。

5. 看到“迁移完成，计数和内容校验已通过”后，继续按下文「切流与并发」完成版本检查和账号核对。同步同一版本的完整 `frontend/dist`、`backend`（含 `db`、`migrations` 及 SQL 文件）、`project.bat`、`wait-service.ps1` 和便携依赖。当前负责人提交要求名单 ID 与版本，旧前端的手填数据无法保存。

下面补充 PowerShell / 普通 Python 调用与安全边界。

完成/取消上传，等待 queued/running 审核及生成中的摘要结束，再用 project.bat 停服。迁移工具拒绝有活动上传/审核的源库，不支持跨库续跑。另备份代码、.env、uploads 和 outputs；数据库迁移不复制 ZIP，原材料路径必须保留。

以下从项目根目录 PowerShell 执行，先只设置当前终端目标，暂不改实际 .env。密码须 URL 编码（如 @ 为 %40），也可省略 DSN 密码并用 libpq PGPASSFILE 提供。python 可替换为便携 Python 的完整路径：

```powershell
$env:PLATFORM_ENV_FILE = (Resolve-Path -LiteralPath '.env').Path
$env:DATABASE_URL='postgresql+psycopg://review_app:URL_ENCODED_PASSWORD@127.0.0.1:5432/ai_review'
python backend/scripts/manage_database.py upgrade
python backend/scripts/manage_database.py check
python backend/scripts/migrate_sqlite_to_postgresql.py --source ./data/ai_review.db
```

PostgreSQL 启动检查 Alembic revision，不自动补列。预检只在 SQLite backup API 制作的临时副本运行旧结构升级，检查完整性、外键、类型/长度，输出表计数/内容摘要；源库只读，目标业务表必须为空，默认不写入。

核对后正式导入，备份文件名必须尚不存在：

```powershell
python backend/scripts/migrate_sqlite_to_postgresql.py --source ./data/ai_review.db --backup ./data/backups/before-postgresql.db --apply
```

若输出 unmapped_tables，未登记旧表仅留在完整 SQLite 备份中；核对后才可附加 `--allow-unmapped-tables`。当前业务表禁止静默丢行或截断。目标非空拒绝覆盖。

导入加目标表排他锁并再次查空，在一个事务中分批复制，保留主键、外键、报告、负责人、快照和 UTC 无时区时间；修复自引用，逐表校验计数/内容摘要，通过可回滚的 ALTER SEQUENCE RESTART 恢复序列。任一错误回滚业务数据，原 SQLite 不改；schema 初始化为独立操作，空 schema 可保留后重试。

## 切流与并发

1. 导入成功后，确认当前 `PLATFORM_ENV_FILE` 指向启动时使用的文件。若 PowerShell 预检使用临时连接，将验证过的目标连接写入该文件，再执行 `Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue` 清除临时覆盖。使用持续注入的数据库连接时，核对实际服务进程与迁移进程指向同一目标库。
2. 在同一终端运行 `python backend/scripts/manage_database.py check`。便携部署将 `python` 替换为 `.\localinstall\runtime\python\python.exe`。核对正式导入时源工作副本和目标的表计数及摘要。旧名单在每次制作工作副本时可能生成新的随机版本，因此不同次预检的摘要可能不同。
3. 在目标库用 `SELECT count(*) FROM platform_auth.accounts;` 核对管理员数量。管理员表独立于导入的业务表。仅当账号数为零且需要默认管理员时运行 `python backend/scripts/manage_admin.py init`，随后在同一交互式终端执行 `python backend/scripts/manage_admin.py activate`，按提示完成本机改密。两步都可以在停服期间完成。已有管理员时跳过这两步。后续管理见[登录说明](login-authentication.md)。
4. 确认同版前端已经就位，依次运行 `.\project.bat --check`、`.\project.bat --start`。检查各域历史、报告及原件、预警筛选、提取台账、摘要、导出和受控新审核。按[负责人名单升级核对](../deploy/operations.md#负责人名单升级核对)逐系统确认历史联系人，未关联的旧记录不会收信。

连接池默认每进程 pool_size=5、max_overflow=5，取连接/连接建立等待 10 秒、写锁等待 10 秒。协调器长期占用一个连接，审核子进程独立建池；不是全站请求上限。保留单 API worker、审核任务 1、队列 20、上传 2、重请求 2 及原 AI 槽限制，不要增加 Uvicorn workers。

PostgreSQL 事务锁维护原 SQLite 的短状态变更串行语义；AI/解析/SMTP 不在锁内。会话锁拒绝同库重复协调器，不等于分布式扩容。写锁超时失败并回滚，不无限等待或自动重试；结合 request_id 查询状态后处理。

## 备份与回滚

用 PostgreSQL 15 客户端和 PGPASSFILE 或交互口令，避免命令行暴露密码：

```powershell
& 'C:/Program Files/PostgreSQL/15/bin/pg_dump.exe' -h 127.0.0.1 -p 5432 -U review_app -d ai_review -Fc -f ./data/backups/ai_review.dump
& 'C:/Program Files/PostgreSQL/15/bin/pg_restore.exe' --list ./data/backups/ai_review.dump
```

定期复制到数据库磁盘外，并在独立空库演练 `pg_restore --exit-on-error --no-owner --no-privileges -d <恢复库> <备份>`。备份不包含角色、.env 和材料文件，另行保管。

升级已有 PostgreSQL 部署时，先停服、备份并核验备份，再用 `backend/scripts/manage_database.py upgrade` 和 `check` 验证数据库与代码版本。资产校验所需 revision 为 `20261202_01`。回滚时先停写并保存升级后数据，再用经过验证的升级前 PostgreSQL 备份恢复到匹配旧版代码的 revision。升级后有新增业务写入时，先完成数据对账与恢复方案。

delete_review_run.py 只操作显式指定 SQLite，不支持 PostgreSQL，不能误删备份并认为当前库已变更。PostgreSQL 清理工具另行设计。历史清单回填在 PostgreSQL 上 --apply 前要求 --backup-file 指定停服 pg_dump 备份，程序仅检查存在/非空，管理员须验证可恢复。

## 隔离验证

设置 POSTGRES_TEST_ADMIN_URL 指向测试维护库后运行 `python -m pytest backend/tests/test_postgresql.py -q`；自动创建/删除随机 review_test_* 库，不改维护库业务数据和实际 .env。需建库权限，禁止指向生产。未配置时测试跳过，跳过不算真库通过；WSL 测试不代表 Windows 原生安装和实际离线包已验证。
