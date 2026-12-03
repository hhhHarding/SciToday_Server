# SciToday PC/Termux Backend

本目录同时支持 Windows PC 和 Termux，不维护平台专用的 `tasks.py` 副本。

- `app.py`：Flask API、调度器和 Web 控制台入口。
- `tasks.py`：RSS、PDF、数据库、配置和管理任务的唯一实现。
- `push.py`：按运行环境选择通知通道。
- `pdf_watch_summarize.py`：已弃用的兼容 CLI 壳。
- `admin_web/`：Web 管理台。
- `user_web/`：Vue 公网用户端源码；构建后的 `user_web/dist/` 由 `/user/` 提供。
- `installer/`：Windows 托盘和 ZIP 安装包构建脚本。

从 `config.example.json` 创建本地 `config.json`。不要提交真实配置、数据库、
日志、OPML、PDF 或 inbox 内容。

RSS discovery 默认按 60 分钟回退间隔运行，实际下次抓取会结合 HTTP
`Cache-Control`/`Expires`、RSS `ttl`、连续无更新次数及错误退避动态计算，配置下限为
15 分钟。为通过部分出版社（ACS、Wiley 等）Cloudflare/Atypon 对脚本 UA 的
拦截，请求默认使用真实浏览器 User-Agent；运营者可通过
`RSSAI_RSS_USER_AGENT` 覆盖为包含版本和联系信息的透明客户端标识（如旧默认
`SciTodayRSS/1.0`）。普通 403 采用 1 小时起步的指数退避（上限 24 小时）；
Wiley 任一 RSS 出现 403 时启用出版社级熔断，所有 Wiley RSS 至少暂停 24 小时，
随后指数退避，最长 7 天。

Springer 旧的 `https://link.springer.com/search.rss?...&facet-journal-id=<id>` 订阅地址
现在对脚本返回 "Client Challenge"，抓不到条目。运营者在环境变量
`RSSAI_SPRINGER_API_KEY` 中配置免费的 Springer Nature Meta API key（在
dev.springernature.com 注册）后，这类订阅源自动改用 Meta API
（`journalid:<id> onlinedatefrom:<抓取起点>`），按上线日期取最新文章，摘要直接作为原文摘要，
不再调用智谱 Reader。免费套餐每天 500 次、单页最多 25 条；每个期刊每次抓取只发 1 个请求，
且至少间隔 2 小时。时间窗口内没有新文章时 API 返回 404，按"无新内容"处理。未配置 key 时仍按原
RSS 地址抓取，失败信息会提示配置该变量。key 只从环境变量读取，日志和数据库中都会打码或不写入。

RSS 新条目会先从 description/summary 中剥离发布日期、来源、作者、DOI 和卷期等
书目信息，只把剩余论文正文作为 `rss_abstract`。如果 AI 使用官方智谱通用 API
（`https://open.bigmodel.cn/api/paas/v4`）和 GLM 模型，且
`rss.fetch_original_abstract=true`、`rss.glm_reader_enabled=true`，共享消化阶段会对 RSS
原文链接调用一次智谱 Reader。Reader 结果只有在排除 Cloudflare/ATN-20 等挑战页，
并从明确的 Abstract、Summary 或“摘要”区块提取到 40–6000 字符正文后才算成功；
完整网页不会发送给摘要 AI。Reader 未取得摘要时，后端只忠实翻译清理后的 RSS
摘要并同时保留原文；RSS 也没有摘要时确定性显示“未获取到摘要内容”。翻译 API
失败则保留 RSS 原文，不进行自由总结。`fetch_original_abstract()` 仅保留给诊断工具，
不再属于自动投递链路。

部署前运行 `user_web\build.ps1`，确保发布包包含
`user_web\dist\index.html`；线上运行不需要 Node.js。
