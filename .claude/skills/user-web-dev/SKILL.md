---
name: user-web-dev
description: 启动、联调并在浏览器里验证 SciToday 用户端网页（user_web，Vue 3）。凡是修改 user_web/ 下的页面、组件、样式、交互，或需要截图/确认网页端改动效果、复现前端 bug 时使用。包含本地开发后端（独立数据目录 + 示例数据）、登录方式、检查清单和后端接口速查。
---

# SciToday 用户端网页联调

## 1. 启动（两个服务）

优先用浏览器面板的 `preview_start`（配置在 `.claude/launch.json`）：

1. `preview_start` name=`scitoday-dev-api` —— 运行 `python tools/dev_backend.py`，
   端口 5299，数据目录 `<repo>/.dev-data`（gitignore，**不会碰** `~/RssAiPushServerData` 里的真实数据）。
   首次运行自动：初始化 control.db → 给 owner 租户签发全权限 token → 写入 67 条示例摘要
   （64 RSS / 3 PDF，含 AI推荐/AI探索、已读、感兴趣、不喜欢、收藏等状态，超过一页 40 条，能测分页）
   和一份兴趣画像。
2. `preview_start` name=`user-web` —— `npm --prefix user_web run dev`，端口 5173，
   Vite 把 `/api` 代理到 `SCITODAY_API_TARGET`（默认 `http://127.0.0.1:5299`）。
3. 打开 `http://localhost:5173/user/`。

手动命令（PowerShell，仓库根目录）：`python tools/dev_backend.py`；另开窗口 `cd user_web; npm run dev`。
首次需要 `cd user_web; npm ci`。

端口被别的 worktree 占用时（5173/5299 已在监听）：`preview_start` `scitoday-dev-api-alt`（后端 5298）
和 `user-web-alt`（Vite 5174，代理到 5298），打开 `http://127.0.0.1:5174/user/`。
**Cookie 按主机名共享、不区分端口**：两个后端都挂在 `localhost` 下会互相覆盖会话 Cookie，表现为中途 401。
所以 alt 配置用 `127.0.0.1`，主配置用 `localhost`，两边会话互不干扰。

## 2. 登录

- token 在 `.dev-data/dev_token.txt`。读文件后用 `form_input` 填到登录页的密码框再点"登录"。
- **不要在对话里回显 token**，也不要把它写进任何会提交的文件。
- 会话 Cookie 为 HttpOnly + SameSite=Strict，http 本地开发下不带 Secure，所以代理方式可正常登录。

## 3. 重置/补数据

- 先停掉 `scitoday-dev-api`（`preview_stop`，服务持有实例锁），再运行
  `python tools/dev_backend.py --reset --seed-only`，然后重新 `preview_start`。
- 想要更多/不同的示例数据：改 `tools/dev_backend.py` 里的 `TOPICS`/`_seed()`。
- 开发租户没有 AI Key：`/api/chat`、`/api/digests/ai-search`、AI 测试会报错，属预期；
  验证这类 UI 时检查错误态是否友好即可。开发租户也没有 RSS 源，"获取最新"不会产生新内容。

## 4. 验证清单（每次 UI 改动）

1. 桌面宽度截图 + `resize_window` preset=`mobile`（375×812）截图；断点在 `styles.css` 的 `max-width: 760px`。
   测完 `resize_window` preset=`desktop` 复位。
2. 配色与语言：用侧栏底部的切换（或设置页"外观与语言"）把白天/夜晚各看一次，再切到"跟随系统"配合
   `resize_window` colorScheme=`dark`/`light` 确认媒体查询生效；中文/English 各看一次，英文文案更长，重点看手机宽度下
   按钮、筛选、卡片操作是否换行。偏好存在 localStorage，测完切回中文 + 跟随系统。
   快捷键用 `computer` key 发送（`?` 直接发 `?`，不要发 `shift+slash`），焦点不能在输入框里。
3. 涉及的交互真实点一遍（乐观更新、撤销、错误提示、加载/空状态）。撤销窗口只有 8 秒，
   用 `javascript_tool` 在一次调用里完成"操作 → 等待 → 点撤销 → 读状态"，分多次工具调用会超时。
   浏览器面板隐藏时 rAF 被节流，Vue `<Transition>` 会停在 enter/leave 中间态；看静态效果时临时注入
   `transition:none` 样式。面板里 `scrollTo({behavior:"smooth"})` 不会产生滚动，验证滚动逻辑时看调用时机即可。
   列表页改动要额外验证"打开文章 → 返回"：滚动位置不变、没有骨架屏、网络里没有重新拉第一页
   （只应有 `updates` 和计数请求）。
4. `read_console_messages` onlyErrors=true，确认没有新报错。
5. 在 `user_web/` 下：`npm run typecheck`、`npm test`；发布前 `npm run build`
   （或 `user_web\build.ps1`：npm ci → typecheck → test → build）。
6. 新增纯逻辑（utils、composable、api 封装）要补 vitest；组件交互用 `@vue/test-utils`。
   改动语言相关的测试用 `setLocale("en")`，并在 `afterEach` 里 `setLocale("zh")` 复位（其他测试按中文断言）。

## 5. 代码约定

- 所有请求走 `src/api.ts` 的 `api<T>()`：自动带 `credentials`、对非 GET 带 `X-CSRF-Token`，
  401 时派发 `scitoday:unauthorized` 事件跳登录页。不要直接 `fetch`。
- 接口类型放 `src/types.ts`，与 `tasks.py` 的 `_digest_row_to_dict` 等返回结构保持一致。
- 列表页复用 `composables/useDigestFeed.ts`：分页（`timeline` 是服务端前缀，长度即下一页 `offset`；
  `loadGroup` 补齐的条目记在 `groupOnly`，不计入 `timeline`）、`filter` 走服务端过滤（默认隐藏不喜欢）、
  `total`/`unread`/`journals` 来自 stats 接口、3 秒进度轮询、增量更新（`pending` + `revealPending`）、
  乐观 flags、`open()` 不等已读请求直接跳转、8 秒撤销、并发受限的批量更新（`runPool`）。
  提示统一用 `feed.toast` + `PageState` 底部浮层，不要再加顶部 notice 横幅。
- 列表页是 KeepAlive 缓存的（`meta.keepAlive`），不会因返回而重新挂载：初始化放 `onMounted`，
  回到页面时要做的事放 `onActivated`。改 flags 一律用 `digestSync.ts` 的 `saveFlags()`，
  删除/恢复用 `publishDigestSync()` 广播，否则其他缓存页面会显示旧状态。
- 本地偏好存 `localStorage`，键名必须用 `preferenceKey(tenant, name)` 按租户隔离；
  聊天记录在 IndexedDB（`chatDb.ts`），键为 `tenant:filename`。
- 界面文案一律用 `i18n` 的 `t(key, params)`，`zh.ts`/`en.ts` 同时加键（`en` 的类型强制键一致，测试检查占位符一致）；
  只翻译界面，抓取/AI 内容保持原样，标题用 `displayTitle`/`secondaryTitle`（随语言切换中英文标题）。
  在事件回调里生成的 toast 文案按当时语言固定，模板和 computed 里的会随切换更新。
- 颜色只用 CSS 变量，不要写死色值。夜晚配色在 `styles.css` 顶部两处（`[data-theme="dark"]` 和媒体查询）定义，需同步修改。
- 渲染 AI/抓取文本用 `RichText` 组件（`richText.ts` 解析，渲染函数生成节点，只允许 http/https 链接），不要用 `v-html`。
- 轮询一律用 `visibility.ts` 的 `visibleInterval()`，标签页隐藏时自动暂停。
- 新的列表卡片操作按钮要带 `data-action`，否则键盘快捷键找不到它。
- 生产由后端在 `/user/` 托管 `user_web/dist`，与 `/api` 同源；Vite `base` 为 `/user/`，路由用 `createWebHistory("/user/")`。

## 6. 后端接口速查（user_web 可用）

已接入：`/api/web/session`（GET/POST/DELETE）、
`/api/digests?source&limit&offset&recommendation&favorite_only&interested_only&disliked_only&exclude_disliked&journal_group_key`
（条目带 `journal_group_key`）、`/api/digests/<f>/content|flags|restore`（flags 含 `favorite`，DB 列名 `read_later`）、
`DELETE /api/digests/<f>`、`/api/digests/deleted`、`/api/digests/stats`（含 `cursor` = 当前最大 id）、
`/api/digests/journal-stats`（含 `latest_ts`，按最新时间排序）、`/api/digests/updates?after&limit&source`、
`POST /api/digests/ai-search` `{query, ai_rank, candidate_filenames}`、`GET /api/interest-profile`、
`/api/run/rss|pdf`、`/api/progress`、`/api/status`、`/api/config`、`/api/settings/schedule|recommendation`、
`/api/ai-config(/test)`、`/api/feeds`（GET/POST/PATCH/DELETE、`/import`）、`/api/pdf/upload(-chunk)`、`/api/pdf`、
`/api/chat`、`/api/reset`。

**后端已有、前端尚未使用**（做新功能前先看 `app.py` 对应路由和 `tasks.py` 实现）：

| 接口 | 用途 |
| --- | --- |
| `PUT /api/interest-profile` | 手动编辑兴趣画像 |
| `DELETE /api/digests?source` | 批量清空某来源 |

`/api/admin/*` 属于管理台（`admin_web/`，需 operator 权限），用户端不要调用。
