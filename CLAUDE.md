# SciToday 服务器端（网页版前后端）

SciToday 是一个文献 RSS 抓取、AI 处理和推送的工具。本仓库是云端服务器版，也是后端唯一权威源
（远端 github.com/hhhHarding/SciToday_Server，分支 main）。

**当前工作重点：用户端网页 `user_web/` 的操作逻辑与使用体验。** 改前端时先用 `user-web-dev` skill
（`.claude/skills/user-web-dev/SKILL.md`）起本地环境并在浏览器里验证。

## 目录
- `app.py`：Flask 入口，70 个路由（`/api/*`、`/api/admin/*`），同时托管 `/admin/` 和 `/user/` 静态页面。
- `tasks.py`（约 340 KB）：几乎全部业务逻辑，包括 RSS 抓取、摘要提取、AI 翻译和推荐、PDF、数据库、配置。
- `serve.py`：waitress 生产启动器（默认 127.0.0.1:5201）；`manage.py`：管理命令行（init / tenant / token / operator）。
- `auth.py`、`ratelimit.py`、`job_coordinator.py`、`embed_store.py`、`server_config.py`、`push.py`。
- `tenancy/`：多租户（registry、paths、models、context）。租户数据在 `<数据目录>/tenants/<id>/`。
- `admin_web/`：运营者管理台，原生 JS 单页（`admin.js` 约 58 KB），走 `/api/admin/*`。
- `user_web/`：租户用户端，Vue 3 + TypeScript + Pinia + vue-router + Vite，base 为 `/user/`。
- `tools/dev_backend.py`：本地开发后端（独立数据目录 `.dev-data/` + 示例数据 + dev token）。
- `tests/`：32 个 unittest 测试文件。
- `deploy/`：Linux systemd 部署；`frp/nginx/`：反向代理配置。
- 设计文档：`PC_MULTI_TENANT_SERVER_IMPLEMENTATION_PLAN.md` 等 `*.md`。

## user_web 结构
- `src/main.ts`：挂载 Pinia/路由；路由守卫先 `session.restore()`；监听 `scitoday:unauthorized` 跳登录。
- `src/api.ts`：唯一的请求封装 `api<T>()`（同源 Cookie 会话 + `X-CSRF-Token`，错误转 `ApiError`）。
- `src/stores/session.ts`：登录态与权限（`app` / `ai_config_write` / `tenant_admin` scope）。
- `src/composables/useDigestFeed.ts`：列表页公共逻辑。分页（每页 40，`offset` = 已加载的时间线长度）+ 服务端筛选
  （全部/感兴趣/收藏/不喜欢），`stats`/`journal-stats` 给出准确总数和期刊分组计数，`loadGroup(key)` 按
  `journal_group_key` 补齐单个分组；3 秒轮询 `/api/progress`，约每 2 分钟用 stats 的 `cursor` 查 `/api/digests/updates`，
  在顶部时直接插入、否则显示"↑ N 篇新文章"；乐观更新 flags、删除/不喜欢/取消收藏/全部已读的 8 秒撤销 `toast`。
- `src/composables/useDigestSearch.ts`：`POST /api/digests/ai-search`，先关键词检索，再可选"AI 精排"。
- `src/digestSync.ts`：跨视图同步总线（flags 变更、删除、恢复），详情页/搜索结果改动会同步到缓存中的列表；
  flags 一律通过 `saveFlags()` 保存。
- 返回列表不重载：`router.ts` 给订阅/推荐/PDF 设 `meta.keepAlive`，`AppShell` 用 `<KeepAlive>` 缓存它们；
  `scrollMemory.ts` 负责滚动位置（前进/后退用浏览器 `savedPosition`，点击导航用按 `fullPath` 记录的位置）；
  整页重新加载过（文章页刷新、手机回收后台标签页）时，等列表内容撑开再滚，期间靠近底部会触发 LoadMore，
  用户一动滚轮/手指或发生新导航就放弃还原。
  缓存的页面在 `onActivated` 恢复轮询、刷新计数并检查新文章，`onDeactivated` 暂停。
- `src/views/`：`LoginView`、`MessagesView`（导航"订阅"：RSS，按期刊分组/按时间 + 全部/感兴趣/收藏/不喜欢筛选 + 搜索，
  搜索词在 URL `?q=`）、`RecommendationView`（AI推荐/探索 + 兴趣画像 + 相关度/新颖度）、`ReadingView`（导航"PDF"：上传与总结）、
  `DigestDetailView`（正文 / PDF 原文 / AI 追问；`digestContent.ts` 把"中文题目：/DOI：/【原文链接】"等行提取成标题区和侧栏信息，
  正文和 AI 回复用 `RichText` 渲染；`readingQueue.ts` 在 sessionStorage 记下打开时的列表顺序，提供上一篇/下一篇，
  直接打开链接时返回按钮回到来源列表）、`SettingsView`（外观与语言、定时、推荐阈值、AI、提示词、RSS 源（可筛选、编辑）、数据）。
- `src/components/`：`AppShell`（桌面侧栏 + 手机底栏，断点 760px，列表页 KeepAlive，未读数徽标，全局快捷键）、
  `DigestCard`（双语标题、收藏、可选评分徽标；操作按钮带 `data-action`，快捷键靠它触发）、
  `PreferenceToggles`（白天/夜晚/跟随系统 + 中文/English）、`ShortcutHelp`（`?` 打开）、`RichText`（安全的 Markdown 子集）、
  `PageState`（错误横幅、进度卡、底部 toast、"N 篇新文章"按钮）、`LoadMore`（滚动到底自动加载 + 按钮）、
  `InterestProfileCard`（`/api/interest-profile`，默认折叠）。
- `src/i18n/`：界面中英文。`t(key, params)` 是响应式的，`zh.ts` 为基准，`en.ts` 类型上必须覆盖同样的键
  （测试还会检查占位符一致）。只翻译界面；抓取和 AI 生成的内容不翻译，主标题随语言在 `cn_title`/`title` 间切换
  （`utils.ts` 的 `displayTitle`/`secondaryTitle`）。语言存 `localStorage["scitoday:locale"]`，默认中文。
- `src/theme.ts`：白天/夜晚/跟随系统，存 `localStorage["scitoday:theme"]`。手动选择时 `<html data-theme="light|dark">`，
  跟随系统时不设属性，由 CSS 媒体查询决定（CSP 禁止内联脚本，这样首屏也不会闪）。
- `src/styles.css`：全部样式，只用 CSS 变量。夜晚配色是中性灰（只有强调色为蓝），在 `:root[data-theme="dark"]` 和
  `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` 两处定义，改配色要两处同步。
  详情页 ≥1120px 为"正文 + 280px 侧栏"两栏，以下变为单栏（操作在正文上方、文章信息在下方）。
- `src/shortcuts.ts`：单键快捷键（输入框内、带 Ctrl/⌘/Alt 时不响应）；列表 j/k/o/i/f/d/m、`/` 搜索、1–4 切换页面；
  详情页 j/k/←/→/o/Esc 在 `DigestDetailView` 里处理。`visibility.ts` 的 `visibleInterval()` 在标签页隐藏时暂停轮询，
  所有定时请求（进度、状态、未读数 `composables/useUnreadCounts.ts`）都用它。
- 聊天记录存 IndexedDB（`chatDb.ts`），界面偏好存 localStorage（键用 `preferenceKey(tenant, name)`）。

## 常用命令
- 后端测试：`python -m unittest discover -s tests -t .`
- 前端（在 `user_web/` 下）：`npm ci`、`npm run dev`、`npm run typecheck`、`npm test`（vitest）、`npm run build`
- 本地联调：`python tools/dev_backend.py`（5299）+ `npm run dev`（5173，`/api` 代理到 5299，可用 `SCITODAY_API_TARGET` 改）。
  浏览器面板里直接 `preview_start` `scitoday-dev-api` 和 `user-web`（`.claude/launch.json`）；
  端口被其他 worktree 占用时用 `scitoday-dev-api-alt`（5298）+ `user-web-alt`（`http://127.0.0.1:5174`）。
- 前端发布构建：`user_web\build.ps1`（npm ci → typecheck → test → build）。后端直接托管 `user_web/dist/`，线上不需要 Node.js。

## 约定
- 不要提交 `config.json`、数据库、日志、OPML、PDF、inbox、`deploy/scitoday.env`、`frp/ssh/`、`.dev-data/`（见 `.gitignore`）。
- 不要在对话或提交里出现任何 token（包括 `.dev-data/dev_token.txt` 里的开发 token）。
- 运行路径和配置都可以用 `RSSAI_*` 环境变量覆盖；本地开发一律用 `.dev-data/`，不要动 `~/RssAiPushServerData`。
- 前端生产环境和 `/api` 必须同源（HTTPS）。
- 改动后端逻辑时同步补充或更新 `tests/`；改动前端后至少跑 typecheck 和 vitest，并按 skill 的清单在桌面/手机/深色模式下看一遍。
- 前端新功能优先复用后端已有接口（skill 第 6 节列出了后端已有但前端未用的接口），确需新接口时同时改 `app.py`、`tasks.py` 和测试。
- 界面文案一律走 `t()`，同时在 `i18n/zh.ts` 和 `i18n/en.ts` 加键；不要在模板里写死中文。

## 推荐使用的 skill
- `user-web-dev`（项目内）：起环境、登录、验证清单、接口速查。`run` skill 会优先使用它。
- `code-review` / `simplify`：改动完成后做正确性和简化检查。
- `security-review`：涉及登录、Cookie、CSRF、上传、`/api/pdf`、外链时。
- `dataviz`：做统计/阅读进度等图表时先读。

## 范围之外
- 上级目录 `D:\SciToday` 里的 `SciToday_App/`（Android）、`SciToday_release_stage/`、`SciToday_release_assets/` 和几个 zip 备份不在当前工作范围内。
  `SciToday_release_stage/pc_backend` 是很早分出去的旧单机版后端，不需要跟着同步。
- README.md 中提到的 `installer/`、`start_server_pc.ps1` 不在本仓库里（在 release_stage 的旧版本中），README 有些过时。

## 状态（2026-12-02）
- `main` 已包含：9ec70b1（摘要抓取优化、详情页 `ai_filter_status` / `ai_filter_warning` 提示横幅、
  `diagnose_abstract_fetch.py`），以及用户端第一、二批体验优化（导航文案、toast/撤销、筛选、收藏、搜索、
  分页与准确计数、增量更新、兴趣画像、RSS 源编辑、返回列表保留滚动位置）。
  第二批的后端改动：`/api/digests` 支持 `offset`，条目带 `journal_group_key`，stats 带 `cursor`，
  journal-stats 带 `latest_ts` 并按最新时间排序（测试 `tests/test_digest_list_paging.py`）。
  新前端依赖这些后端改动，部署时前后端必须一起更新。
- 后端全量测试在 `main` 上有 4 个既有失败（test_linux_deploy 反代、test_multi_token_auth 3 处），与前端改动无关。
- 第三批（仅网页端，分支 `claude/jovial-bardeen-b56516`，未提交时以工作区为准）：结构化详情页 + 上一篇/下一篇、
  快捷键与未读数、后台标签页暂停轮询、AI 追问 Markdown/Ctrl+Enter/复制、白天/夜晚模式、中英文界面。纯前端，不需要改后端。
  原计划的手机卡片滑动操作（第 14 项）属于 APP 方向，暂不做。
- 已知的长期优化方向：`tasks.py` 过大，可考虑拆分；管理台（原生 JS）和用户端（Vue）技术栈不一致，可考虑统一。
