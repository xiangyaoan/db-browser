# TODO — dsh-db-browser

改进清单。勾选项已完成；未勾选项按优先级排列，欢迎提 PR。

## 发版流程

- **每次发布前递增 `package.json` 的 `version`。** DSH 插件管理器用版本号判断"这是一个包的更新"；版本不变时，用 git URL 重新 `install_bundle` 会返回 `ambiguous-install`，且不会自动重载运行中的插件（需要手动「禁用 → 启用」）。
- 递增规则按语义化版本：只修 bug 用 patch，加功能用 minor，破坏性变更用 major。
- 同步更新 `CHANGELOG.md`，并打 git tag（`v2.2.0` 形式），方便回溯。

## 安全

- [x] 添加 `LICENSE`（MIT）并在 `package.json` 声明 `license`
- [x] 声明 `engines.dsh` 版本范围
- [x] 统一 `.gitignore`（含 `.env*`、`.tmp-*/`、`coverage/`）
- [x] 连接密码改用 DSH `ctx.credentials` 记录存储，`connections.json` 和页面 `localStorage` 不再保存明文密码（旧数据首次加载时自动迁移）
- [x] `db_query` 默认只读模式：只允许 SELECT/SHOW/EXPLAIN/DESCRIBE；页面上勾选「允许 AI 工具写入此连接」后才放开写操作
- [x] SQL Server 连接改为可配置加密，默认 `encrypt: true`，允许信任自签证书
- [ ] 页面执行删除连接等危险操作时二次确认（已有，保留）

## 健壮性

- [x] PostgreSQL / Oracle / DM 驱动增加语句超时（`statement_timeout` / `callTimeout`），与 MySQL 20s、SQL Server 60s 对齐
- [ ] `redis_command` 风格的黑名单/白名单审计（本插件无此工具，仅记录）

## 工程质量

- [x] 包名从 `@dsh-local/db-browser` 改为 `@xiangyaoan/dsh-db-browser`，同步 `cordis.patch.yml`，本地目录改名为 `dsh-db-browser`，profile 链接与 bundle 列表已更新
- [ ] 驱动层单元测试（优先 MySQL wire protocol）
- [x] GitHub Actions：`node --check` + `isReadOnlySql` 守卫测试（`.github/workflows/ci.yml`，需 token 带 `workflow` scope 才能推送）
- [x] README 安装步骤改为 `git clone` 后 Add plugin

## 功能

- [ ] 连接池（当前每次操作新建连接）
- [ ] 页面增加「查询结果预览」标签页
- [ ] PostgreSQL / SQL Server 的 CREATE TABLE 语句（当前显示占位说明）
