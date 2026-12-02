# SciToday 服务器端（网页版前后端）

SciToday 是一个文献 RSS 抓取、AI 处理和推送的工具。本仓库是云端服务器版，也是后端唯一权威源
（远端 github.com/hhhHarding/SciToday_Server，分支 main）。当前工作重点：优化网页版前后端，并长期维护。

## 目录
- `app.py`：Flask 入口，约 70 个路由（`/api/*`、`/api/admin/*`），同时托管 `/admin/` 和 `/user/` 静态页面。
- `tasks.py`（约 350 KB）：几乎全部业务逻辑，包括 RSS 抓取、摘要提取、AI 翻译和推荐、PDF、数据库、配置。
- `serve.py`：waitress 生产启动器；`manage.py`：管理命令行（init / tenant / token / operator）。
- `auth.py`、`ratelimit.py`、`job_coordinator.py`、`embed_store.py`、`server_config.py`、`push.py`。
- `tenancy/`：多租户（registry、paths、models、context）。
- `admin_web/`：管理员控制台，原生 JS 单页（`admin.js` 约 58 KB）。
- `user_web/`：用户端，Vue 3 + TypeScript + Pinia + vue-router + Vite，base 为 `/user/`。
  页面在 `src/views/`（Login、Messages、Recommendation、Reading、DigestDetail、Settings），
  接口封装在 `src/api.ts`。
- `tests/`：32 个 unittest 测试文件。
- `deploy/`：Linux systemd 部署（`scitoday.service`、`scitoday.env`、`README_DEPLOY.md`）；`frp/nginx/`：反向代理配置。
- 设计文档：`PC_MULTI_TENANT_SERVER_IMPLEMENTATION_PLAN.md` 等 `*.md`。

## 常用命令
- 后端测试：`python -m unittest discover -s tests -t .`
- 前端（在 `user_web/` 下）：`npm run dev`、`npm run typecheck`、`npm test`（vitest）、`npm run build`
- 前端发布构建：`user_web\build.ps1`（依次 npm ci、typecheck、test、build）。后端直接托管 `user_web/dist/`，线上不需要 Node.js。

## 约定
- 不要提交 `config.json`、数据库、日志、OPML、PDF、inbox、`deploy/scitoday.env`、`frp/ssh/`（见 `.gitignore`）。
- 运行路径和配置都可以用 `RSSAI_*` 环境变量覆盖。
- 前端生产环境和 `/api` 必须同源（HTTPS）。
- 改动后端逻辑时同步补充或更新 `tests/` 里的测试；改动前端后至少跑 typecheck 和 vitest。

## 范围之外
- 上级目录 `D:\SciToday` 里的 `SciToday_App/`（Android）、`SciToday_release_stage/`、`SciToday_release_assets/` 和几个 zip 备份不在当前工作范围内。
  `SciToday_release_stage/pc_backend` 是很早分出去的旧单机版后端，不需要跟着同步。
- README.md 中提到的 `installer/`、`start_server_pc.ps1` 不在本仓库里（在 release_stage 的旧版本中），README 有些过时。

## 交接时的状态（2026-12-02）
- 最近一次提交是 2026-07-14 的“优化URL抓取能力”。工作区有未提交改动：11 个文件，+1036/−287，
  主要在 `tasks.py` 的摘要抓取部分、相关测试和 `user_web/src/views/DigestDetailView.vue`；另有未跟踪的 `diagnose_abstract_fetch.py`。
  开始新的优化前，先和用户确认是否提交这些改动。
- 已知的优化方向：`tasks.py` 过大，可考虑拆分；管理台（原生 JS）和用户端（Vue）技术栈不一致，可考虑统一。
