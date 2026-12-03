// SciToday_admin 运营者控制台（原生 JS 单页）。
// 页面：总览 / 内容 / RSS 源 / 租户 / 设置 / 监控。所有交互通过 data-action 委托处理。

const state = {
  view: "dashboard",
  token: localStorage.getItem("rssaiToken") || "",
  principal: null,
  // /api/auth/me 失败时的 HTTP 状态；403 说明运营者 token 不是本机直连（经域名/反向代理）。
  authStatus: 0,
  currentDigest: null,
  contentTab: "rss",
  queueStatus: "",
  monitorTab: "perf",
  eventLevel: "all",
  events: [],
  logLines: "500",
  logs: [],
  logQuery: "",
  logProblemsOnly: false,
  feedRows: [],
  feedFilter: "all",
  feedQuery: "",
  editingFeed: null,
  addingFeed: false,
  trayVisible: false,
  tenantDialog: null,
};

const VIEWS = {
  dashboard: {title: "总览", subtitle: "服务状态、任务和最近事件"},
  content: {title: "内容", subtitle: "RSS 摘要、投递队列和 PDF 总结"},
  feeds: {title: "RSS 源", subtitle: "订阅源和抓取健康状况", operator: true},
  tenants: {title: "租户", subtitle: "租户和访问 Token", operator: true},
  settings: {title: "设置", subtitle: "调度、抓取、推荐、AI 和部署", operator: true},
  monitor: {title: "监控", subtitle: "性能、事件和日志", operator: true},
};
const TABS = {content: ["rss", "queue", "pdf"], monitor: ["perf", "events", "logs"]};
const TAB_KEYS = {content: "contentTab", monitor: "monitorTab"};
// 旧链接 ?view=messages 等继续可用。
const LEGACY_VIEWS = {messages: ["content", "rss"], reading: ["content", "pdf"], logs: ["monitor", "logs"]};
const KIND_LABEL = {operator: "运营者", tenant: "租户", developer: "开发模式"};
const PROXY_REJECTED_HINT = "后端拒绝了当前 token：运营者 token 只能在服务器本机直连使用，经域名或反向代理访问会被拒绝。";

const TASKS = [
  ["shared_ingest", "抓取与 AI 消化"],
  ["rss_deliver", "投递到租户"],
  ["pdf", "PDF 扫描与总结"],
  ["interest_profile", "兴趣画像"],
];
// 旧流程的任务只在运行时显示。
const LEGACY_TASKS = [["rss", "RSS（旧流程）"], ["rss_discovery", "RSS 发现（旧流程）"], ["rss_publish", "RSS 发布（旧流程）"]];
const TRIGGER_LABEL = {scheduler: "定时", manual_api: "手动", manual: "手动", heartbeat: "App 心跳", feed_change: "订阅变更"};
const RUN_ENDPOINTS = {
  all: "/api/run/rss",
  ingest: "/api/admin/run/rss-discovery",
  deliver: "/api/admin/run/rss-publish",
  pdf: "/api/run/pdf",
};
const QUEUE_STATUS = {pending: ["warn", "待投递"], published: ["good", "已投递"], error: ["bad", "失败"]};
const FEED_STATUS = {
  ok: ["good", "正常"],
  error: ["bad", "异常"],
  blocked: ["warn", "冷却中"],
  disabled: ["idle", "已停用"],
  pending: ["idle", "未抓取"],
  unknown: ["idle", "未知"],
};
const FEED_PROBLEMS = new Set(["error", "blocked", "disabled"]);
const TENANT_STATUS = {active: ["good", "启用"], provisioning: ["busy", "初始化中"], suspended: ["warn", "已停用"], deleted: ["bad", "已删除"]};
const PATH_LABEL = {
  base_dir: "数据目录", config: "配置文件", rss_db: "RSS 库", pending_db: "待匹配库", pdf_db: "PDF 库",
  digest_db: "摘要库", admin_db: "管理库", inbox: "摘要目录", uploaded_pdfs: "上传目录",
};

const RSS_FETCH_FIELDS = [
  ["rss_min_interval_minutes", "最小抓取间隔（分）", 15, 1],
  ["rss_default_interval_minutes", "默认抓取间隔（分）", 60, 1],
  ["rss_unchanged_max_interval_minutes", "无更新最大间隔（分）", 360, 1],
  ["rss_max_interval_minutes", "最大抓取间隔（分）", 1440, 1],
  ["rss_feed_lease_minutes", "抓取租约（分）", 60, 1],
  ["rss_probe_cooldown_minutes", "单源探测冷却（分）", 60, 0],
  ["rss_host_workers", "Host 并发组数", 4, 1],
  ["rss_host_gap_min_seconds", "同 Host 间隔下限（秒）", 5, 0],
  ["rss_host_gap_max_seconds", "同 Host 间隔上限（秒）", 15, 0],
  ["rss_access_denied_cooldown_minutes", "403 冷却基准（分）", 60, 1],
  ["rss_access_denied_max_cooldown_minutes", "403 冷却上限（分）", 1440, 1],
  ["rss_rate_limited_base_cooldown_minutes", "429 冷却基准（分）", 360, 1],
  ["rss_rate_limited_max_cooldown_minutes", "429 冷却上限（分）", 10080, 1],
  ["rss_not_found_base_cooldown_minutes", "404 冷却基准（分）", 1440, 1],
  ["rss_not_found_max_cooldown_minutes", "404 冷却上限（分）", 10080, 1],
  ["rss_not_found_disable_failures", "404 停用失败次数", 3, 1],
  ["rss_client_error_base_cooldown_minutes", "4xx 冷却基准（分）", 1440, 1],
  ["rss_client_error_max_cooldown_minutes", "4xx 冷却上限（分）", 10080, 1],
  ["rss_client_error_disable_failures", "4xx 停用失败次数", 3, 1],
  ["rss_gone_cooldown_minutes", "410 停用冷却（分）", 10080, 1],
  ["rss_unsafe_tls_cooldown_minutes", "TLS/不安全 URL 冷却（分）", 10080, 1],
  ["rss_invalid_feed_base_cooldown_minutes", "无效 Feed 冷却基准（分）", 360, 1],
  ["rss_invalid_feed_max_cooldown_minutes", "无效 Feed 冷却上限（分）", 1440, 1],
  ["rss_transient_base_cooldown_minutes", "临时错误冷却基准（分）", 15, 1],
  ["rss_transient_max_cooldown_minutes", "临时错误冷却上限（分）", 360, 1],
  ["rss_wiley_403_min_cooldown_minutes", "Wiley 403 冷却基准（分）", 1440, 1],
  ["rss_wiley_403_max_cooldown_minutes", "Wiley 403 冷却上限（分）", 10080, 1],
].map(([key, label, defaultValue, min]) => ({key, label, defaultValue, min}));

// ── 通用工具 ─────────────────────────────────────────────

const $ = id => document.getElementById(id);

function h(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function fmtNum(value) {
  return Number(value || 0).toLocaleString("zh-CN");
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${units[i]}`;
}

function formatUptime(seconds) {
  const s = Number(seconds || 0);
  const d = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const min = Math.floor((s % 3600) / 60);
  if (d) return `${d} 天 ${hrs} 小时`;
  if (hrs) return `${hrs} 小时 ${min} 分`;
  return `${min} 分`;
}

// "2026-12-03 11:36:31" → 今年显示 "12-03 11:36"，否则带年份。
function shortTime(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return value || "";
  const md = `${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
  return m[1] === String(new Date().getFullYear()) ? md : `${m[1]}-${md}`;
}

// 摘要时间戳 "20261203_062411" → shortTime 格式。
function stampTime(stamp) {
  const m = String(stamp || "").match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/);
  return m ? shortTime(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`) : (stamp || "");
}

function epochTime(seconds) {
  if (!seconds) return "";
  const d = new Date(Number(seconds) * 1000);
  const pad = n => String(n).padStart(2, "0");
  return shortTime(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`);
}

function dot(kind) {
  return `<span class="dot ${kind || ""}" aria-hidden="true"></span>`;
}

// 状态一律“圆点 + 文字”，不只靠颜色。
function pill(kind, label) {
  return `<span class="pill">${dot(kind)}${h(label)}</span>`;
}

function seg(name, options, current) {
  return `<div class="seg" role="tablist">${options.map(([value, label]) =>
    `<button type="button" role="tab" data-action="seg" data-name="${h(name)}" data-value="${h(value)}" class="${String(value) === String(current) ? "active" : ""}">${h(label)}</button>`
  ).join("")}</div>`;
}

function empty(text) {
  return `<div class="empty">${h(text)}</div>`;
}

function severity(pct) {
  return pct > 90 ? "bad" : pct > 75 ? "warn" : "";
}

function meter(pct, kind = "") {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<div class="meter ${kind}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p)}"><span style="width:${p}%"></span></div>`;
}

function tile(label, value, sub = "", subKind = "") {
  return `<div class="card tile">
    <div class="tileLabel">${h(label)}</div>
    <div class="tileValue">${h(value)}</div>
    ${sub ? `<div class="tileSub ${subKind}">${h(sub)}</div>` : ""}
  </div>`;
}

let toastTimer = null;
function toast(message, kind = "info", ms = 3200) {
  const box = $("toast");
  box.textContent = message;
  box.className = `toast ${kind === "error" ? "error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add("hidden"), ms);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function copyText(value, button) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
  } catch (_) {
    // 非安全上下文（http + 非 localhost）下 clipboard API 不可用，退回旧方法。
    const area = document.createElement("textarea");
    area.value = value;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  if (button) {
    const old = button.textContent;
    button.textContent = "已复制";
    setTimeout(() => { button.textContent = old; }, 1200);
  }
}

// ── 身份与请求 ───────────────────────────────────────────

const initialParams = new URLSearchParams(location.search);
if (initialParams.get("token")) {
  state.token = initialParams.get("token").trim();
  localStorage.setItem("rssaiToken", state.token);
  initialParams.delete("token");
  const clean = `${location.pathname}${initialParams.toString() ? "?" + initialParams.toString() : ""}${location.hash}`;
  history.replaceState(null, "", clean);
}

function canOperate() {
  const kind = state.principal && state.principal.kind;
  return kind === "operator" || kind === "developer";
}

function hasScope(scope) {
  return canOperate() || Boolean(state.principal && (state.principal.scopes || []).includes(scope));
}

function operatorViewsLocked() {
  if (state.principal) return !canOperate();
  return state.authStatus === 403;
}

function isLoopbackPage() {
  return ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
}

function forbiddenHint() {
  const p = state.principal;
  if (!p) return PROXY_REJECTED_HINT;
  if (p.kind !== "tenant") return "当前身份无权执行此操作。";
  if (!state.token) return "管理台不能沿用用户端网页的登录状态，请输入运营者 token。";
  return `当前是租户「${p.tenant_id}」的 token，只能使用总览和内容；这个功能需要运营者 token。`;
}

function showLogin(hint) {
  $("loginHint").textContent = hint || "";
  $("loginPanel").classList.remove("hidden");
}

function hideLogin() {
  $("loginPanel").classList.add("hidden");
}

function openTokenSwitcher() {
  showLogin("运营者 token 可以使用全部页面；租户 token 只能使用总览和内容。");
  $("tokenInput").focus();
}

function applyPrincipal() {
  const locked = operatorViewsLocked();
  document.querySelectorAll(".nav").forEach(b => {
    const lock = locked && Boolean((VIEWS[b.dataset.view] || {}).operator);
    b.classList.toggle("locked", lock);
    b.title = lock ? "需要运营者 token，并且要本机直连访问" : "";
  });
  const p = state.principal;
  $("authBadge").innerHTML = p
    ? `<b>${h(KIND_LABEL[p.kind] || p.kind)}</b><span>${h(p.tenant_id)}</span>`
    : `<b>${state.authStatus === 403 ? "token 被拒绝" : "未登录"}</b>`;
  if (p && p.kind === "tenant" && !state.token) showLogin(forbiddenHint());
}

function apiError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const r = await fetch(path, Object.assign({}, options, {headers, credentials: "same-origin"}));
  if (r.status === 401) {
    showLogin(state.token ? "Token 无效或已被撤销，请重新输入。" : "请输入访问 token。");
    throw apiError(401, "unauthorized", "未登录或 token 无效");
  }
  if (!r.ok) {
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { /* 非 JSON 错误体，原样显示 */ }
    const code = (data && typeof data.error === "string") ? data.error : "";
    if (r.status === 403 && code === "forbidden") {
      // 带 required_scope 的是租户权限不足；不带的是“需要运营者 token / 本机直连”。
      if (data.required_scope) throw apiError(403, code, `当前 token 缺少 ${data.required_scope} 权限。`);
      const hint = forbiddenHint();
      showLogin(hint);
      throw apiError(403, code, hint);
    }
    throw apiError(r.status, code, (data && (data.message || code)) || text || r.statusText);
  }
  return options.text ? r.text() : r.json();
}

async function loadPrincipal() {
  state.authStatus = 0;
  try {
    state.principal = await api("/api/auth/me");
  } catch (e) {
    state.principal = null;
    state.authStatus = e.status || 0;
  }
  applyPrincipal();
  return state.principal;
}

async function saveToken() {
  const input = $("tokenInput");
  const value = input.value.trim();
  if (!value) {
    showLogin("请输入 token。");
    return;
  }
  state.token = value;
  localStorage.setItem("rssaiToken", value);
  input.value = "";
  state.principal = null;
  // 旧身份渲染的内容不能留着，否则新身份加载失败时会被误认为仍然可用。
  document.querySelectorAll(".view").forEach(v => { v.innerHTML = ""; });
  hideLogin();
  await loadPrincipal();
  refresh();
}

function renderOperatorRequired(view) {
  const p = state.principal;
  const title = VIEWS[view].title;
  let reason = PROXY_REJECTED_HINT;
  if (p && !state.token) reason = "管理台不能沿用用户端网页的登录状态，需要输入运营者 token。";
  else if (p) reason = `当前登录的是租户「${p.tenant_id}」的 token。「${title}」只对运营者开放，租户 token 只能使用总览和内容。`;
  const steps = [];
  if (!p || !isLoopbackPage()) {
    steps.push("在本机建立 SSH 隧道：<code>ssh -L 5201:127.0.0.1:5201 用户@服务器</code>，然后打开 <code>http://127.0.0.1:5201/admin/</code>。经域名访问时运营者 token 会被拒绝。");
  }
  steps.push("点击「切换 Token」，输入运营者 token。它在服务器的 <code>RSSAI_OPERATOR_TOKEN</code> 环境变量或数据目录下的 <code>control/operator_token</code> 文件里；还没有的话在服务器上运行 <code>python manage.py operator create</code> 生成。");
  return `<div class="card notice">
    <h2>「${h(title)}」需要运营者 token</h2>
    <p class="muted" style="margin-top:6px">${h(reason)}</p>
    <ol>${steps.map(s => `<li>${s}</li>`).join("")}</ol>
    <button class="btn primary" data-action="switchToken">切换 Token</button>
  </div>`;
}

// ── 路由与刷新 ───────────────────────────────────────────

// 渲染函数接收 stale()：请求返回后若它为真，说明这个页面已经开始了更新的渲染，不能再写入。
const RENDERERS = {
  dashboard: renderDashboard,
  content: renderContent,
  feeds: renderFeeds,
  tenants: renderTenants,
  settings: renderSettings,
  monitor: renderMonitor,
};

// 每个页面的渲染序号。切换分页签、改筛选、自动刷新和操作后的重新加载都会发起新渲染，
// 较早发出的请求即使更晚返回，也不会用旧内容覆盖新内容。
const renderSeq = {};

function setView(view, tab) {
  if (!VIEWS[view]) view = "dashboard";
  state.view = view;
  const tabKey = TAB_KEYS[view];
  if (tabKey && TABS[view].includes(tab)) state[tabKey] = tab;
  document.querySelectorAll(".nav").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("hidden", v.id !== view));
  $("pageTitle").textContent = VIEWS[view].title;
  $("subtitle").textContent = VIEWS[view].subtitle;
  syncUrl();
  refresh();
}

function syncUrl() {
  const params = new URLSearchParams();
  if (state.view !== "dashboard") params.set("view", state.view);
  const tabKey = TAB_KEYS[state.view];
  if (tabKey) params.set("tab", state[tabKey]);
  const qs = params.toString();
  history.replaceState(null, "", `${location.pathname}${qs ? "?" + qs : ""}`);
}

async function refresh() {
  const view = state.view;
  const container = $(view);
  const seq = renderSeq[view] = (renderSeq[view] || 0) + 1;
  const stale = () => renderSeq[view] !== seq;
  if (VIEWS[view].operator && operatorViewsLocked()) {
    // 不再请求注定 403 的接口，直接说明原因和解决办法。
    container.innerHTML = renderOperatorRequired(view);
    return;
  }
  try {
    await RENDERERS[view](stale);
    if (stale()) return;
    const now = new Date();
    $("lastUpdated").textContent = `更新于 ${now.toLocaleTimeString("zh-CN", {hour12: false})}`;
  } catch (e) {
    if (e.status === 401 || stale()) return;
    console.error(e);
    if (!container.innerHTML.trim()) {
      container.innerHTML = `<div class="callout bad">页面加载失败：${h(e.message)}</div>`;
    } else {
      toast(`刷新失败：${e.message}`, "error", 5000);
    }
  }
}

// 操作完成后重新加载发起操作的页面。用户已经切到别的页面时跳过：那里可能有未保存的输入，
// 回到原页面时 setView 会重新加载。
async function reloadView(view) {
  if (state.view === view) await refresh();
}

// ── 总览 ────────────────────────────────────────────────

function statusItem(label, kind, value, detail = "") {
  return `<div class="statusItem">
    <div class="statusLabel">${h(label)}</div>
    <div class="statusValue">${dot(kind)}<span>${h(value)}</span></div>
    ${detail ? `<div class="statusDetail">${detail}</div>` : ""}
  </div>`;
}

function publicUrlItem(tunnel) {
  const url = tunnel.current_url || "";
  const quick = tunnel.quick || {};
  if (!url) {
    const action = canOperate() ? `<button class="btn small" data-action="goto" data-view="settings">去设置</button>` : "";
    return statusItem("公开地址", "idle", "未设置", action || "App 无法从外网连接");
  }
  let host = url;
  try { host = new URL(url).host; } catch (_) { /* 保留原文 */ }
  const usingQuick = !tunnel.configured_url && quick.url;
  const note = usingQuick ? `Quick Tunnel · ${h(quick.status || "")}` : "App 用这个地址连接";
  return statusItem("公开地址", "good", host,
    `${note}<br><button class="btn small" data-action="copy" data-value="${h(url)}">复制地址</button>`);
}

function renderTasks(progress = {}, running = {}) {
  const legacy = LEGACY_TASKS.filter(([key]) => (progress[key] || {}).active || running[key]);
  return TASKS.concat(legacy).map(([key, label]) => {
    const p = progress[key] || {};
    const active = Boolean(p.active || running[key]);
    const total = Number(p.total || 0);
    const current = Number(p.current || 0);
    const message = p.message || (active ? "运行中" : "暂无记录");
    const trigger = p.trigger_source ? ` · ${TRIGGER_LABEL[p.trigger_source] || p.trigger_source}` : "";
    return `<div class="taskRow">
      <div class="taskMain">
        <div class="taskName">${h(label)}</div>
        <div class="muted small">${h(message)}${h(trigger)}${active && total ? ` · ${current}/${total}` : ""}</div>
        ${active && total ? meter(current / total * 100) : ""}
      </div>
      ${pill(active ? "busy" : "idle", active ? "运行中" : "空闲")}
    </div>`;
  }).join("");
}

function renderEventList(events, {withDetails = false} = {}) {
  if (!events.length) return empty("暂无事件");
  return `<ul class="eventList">${events.map(e => {
    const level = e.level === "error" ? ["bad", "错误"] : e.level === "warning" ? ["warn", "警告"] : ["idle", ""];
    const details = withDetails && e.details && Object.keys(e.details).length
      ? `<details class="mini"><summary>详情</summary><pre class="code">${h(JSON.stringify(e.details, null, 2))}</pre></details>`
      : "";
    return `<li class="event">
      ${dot(level[0])}
      <div class="eventBody">
        <div class="eventMsg">${level[1] ? `<span class="tag ${level[0]}">${level[1]}</span> ` : ""}${h(e.message)}</div>
        <div class="meta">${h(shortTime(e.time))} · ${h(e.type)}</div>
        ${details}
      </div>
    </li>`;
  }).join("")}</ul>`;
}

async function renderDashboard(stale) {
  const o = await api("/api/admin/overview");
  if (stale()) return;
  const s = o.status || {};
  const app = o.app || {};
  const server = o.server || {};
  const queue = s.rss_queue || o.rss_queue || {};
  const schedule = `每 ${s.rss_discovery_interval || "-"} 分抓取 · ${s.rss_interval || "-"} 分投递 · ${s.pdf_interval || "-"} 分扫 PDF`;
  // 例行的“任务开始/完成”每几分钟一条，总览里只留值得看的事件，完整列表在监控页。
  const notable = (o.recent_events || []).filter(e => !(e.type === "task" && e.level === "info")).slice(0, 6);
  $("dashboard").innerHTML = `
    <div class="card">
      <div class="statusGrid">
        ${statusItem("后端服务", server.listening ? "good" : "bad", server.listening ? "运行中" : "未监听", h(server.local_url || ""))}
        ${statusItem("自动调度", s.enabled ? "good" : "idle", s.enabled ? "已启用" : "已停用", h(schedule))}
        ${statusItem("App 心跳", app.online ? "good" : "idle", app.online ? "在线" : "离线", h(app.last_seen ? `最近 ${shortTime(app.last_seen)}` : "还没有收到心跳"))}
        ${publicUrlItem(o.tunnel || {})}
      </div>
    </div>
    <div class="tiles">
      ${tile("RSS 源", fmtNum(s.feeds_count), "当前租户订阅")}
      ${tile("摘要", fmtNum(s.inbox_summaries), "RSS 与 PDF")}
      ${tile("待投递", fmtNum(queue.pending), queue.error ? `失败 ${fmtNum(queue.error)}` : `已投递 ${fmtNum(queue.published)}`, queue.error ? "bad" : "")}
      ${tile("待匹配论文", fmtNum(s.pending_papers), "等待 PDF 匹配")}
    </div>
    <div class="cols">
      <section class="card">
        <div class="cardHead"><h2>任务</h2></div>
        ${renderTasks(o.progress, o.running)}
        <div class="actionsRow">
          <button class="btn primary" data-action="run" data-task="all">抓取并投递</button>
          <button class="btn" data-action="run" data-task="ingest">只抓取</button>
          <button class="btn" data-action="run" data-task="deliver">只投递</button>
          <button class="btn" data-action="run" data-task="pdf">扫描 PDF</button>
        </div>
      </section>
      <section class="card">
        <div class="cardHead">
          <h2>最近事件</h2>
          ${canOperate() ? `<button class="btn ghost small" data-action="goto" data-view="monitor" data-tab="events">全部事件</button>` : ""}
        </div>
        ${notable.length ? renderEventList(notable) : empty("最近没有需要关注的事件")}
      </section>
    </div>`;
}

async function runTask(el) {
  const label = el.textContent.trim();
  el.disabled = true;
  try {
    await api(RUN_ENDPOINTS[el.dataset.task], {method: "POST", body: "{}"});
    toast(`已提交：${label}`);
    await sleep(600);
    await reloadView("dashboard");
  } finally {
    el.disabled = false;
  }
}

// ── 内容 ────────────────────────────────────────────────

function digestList(list, {pdf = false} = {}) {
  if (!list.length) return empty(pdf ? "暂无 PDF 总结" : "暂无摘要");
  return `<ul class="rows">${list.map(d => {
    const title = d.cn_title || d.title || d.filename;
    const meta = [d.journal, stampTime(d.timestamp), d.keywords].filter(Boolean).map(h).join(" · ");
    const score = d.final_score !== null && d.final_score !== undefined ? `<span class="tag" title="推荐分">${h(d.final_score)} 分</span>` : "";
    return `<li class="rowItem">
      <div class="rowMain">
        <button class="linkBtn" data-action="openDigest" data-file="${h(d.filename)}" data-title="${h(title)}">${h(title)}</button>
        ${d.cn_title && d.title ? `<div class="sub">${h(d.title)}</div>` : ""}
        <div class="meta">${meta}</div>
      </div>
      <div class="rowSide">
        ${score}
        ${pdf ? `<button class="btn small" data-action="openPdf" data-file="${h(d.filename)}">PDF 原文</button>` : ""}
      </div>
    </li>`;
  }).join("")}</ul>`;
}

async function renderRssDigests() {
  const list = await api("/api/digests?limit=100&source=rss");
  return `<div class="card flush">${digestList(list)}</div>`;
}

async function renderRssQueue() {
  const status = state.queueStatus;
  const q = await api(`/api/admin/rss-queue?limit=100${status ? `&status=${encodeURIComponent(status)}` : ""}`);
  const st = q.stats || {};
  const filters = seg("queueStatus", [
    ["", `全部 ${fmtNum(st.total)}`],
    ["pending", `待投递 ${fmtNum(st.pending)}`],
    ["published", `已投递 ${fmtNum(st.published)}`],
    ["error", `失败 ${fmtNum(st.error)}`],
  ], status);
  const items = (q.items || []).map(item => {
    const digest = item.digest || {};
    const [kind, label] = QUEUE_STATUS[item.status] || ["idle", item.status || "未知"];
    const aiTitle = digest.cn_title || "";
    const meta = [item.feed, item.created && `入队 ${shortTime(item.created)}`, item.published && `投递 ${shortTime(item.published)}`, item.doi && `DOI ${item.doi}`]
      .filter(Boolean).map(h).join(" · ");
    return `<li class="rowItem">
      <div class="rowMain">
        <div class="rowTitle">${pill(kind, label)}<b>${h(item.title || "无标题")}</b></div>
        <div class="meta">${meta}</div>
        ${aiTitle ? `<div class="sub">AI：${h(aiTitle)}</div>` : ""}
        ${item.error ? `<div class="errText">${h(item.error)}</div>` : ""}
        <details class="mini"><summary>对照 RSS 原文和 AI 结果</summary>
          <div class="compare">
            <div><h4>RSS 原文</h4><p>${h(item.summary || "RSS 没有提供摘要。")}</p></div>
            <div><h4>AI 结果</h4><p>${h(digest.preview || (item.status === "published" ? "已投递，但没有在摘要索引里找到中文内容。" : "投递后才会生成。"))}</p></div>
          </div>
        </details>
      </div>
      <div class="rowSide">
        ${item.link ? `<a class="btn small ghost" href="${h(item.link)}" target="_blank" rel="noopener noreferrer">原文</a>` : ""}
        ${digest.filename ? `<button class="btn small" data-action="openDigest" data-file="${h(digest.filename)}" data-title="${h(aiTitle || item.title || "")}">摘要</button>` : ""}
      </div>
    </li>`;
  }).join("");
  return `<div class="card flush">
    <div class="cardHead">${filters}</div>
    ${items ? `<ul class="rows">${items}</ul>` : empty("队列里没有记录")}
  </div>`;
}

async function renderPdfContent() {
  const [list, q] = await Promise.all([
    api("/api/digests?limit=100&source=pdf"),
    api("/api/admin/pdf-queue?limit=100"),
  ]);
  const st = q.stats || {};
  const seen = st.pdf_seen || {};
  const pending = q.pending || [];
  const recent = q.recent || [];
  const dirs = q.download_dirs || [];
  const pendingRows = pending.map(p => `<tr>
    <td><b>${h(p.title || "无标题")}</b><div class="meta">${[p.feed, p.doi && `DOI ${p.doi}`].filter(Boolean).map(h).join(" · ")}</div></td>
    <td>${h(p.first_author || "")}</td>
    <td class="num">${h(shortTime(p.created))}</td>
    <td class="actions">${p.link ? `<a class="btn small ghost" href="${h(p.link)}" target="_blank" rel="noopener noreferrer">原文</a>` : ""}</td>
  </tr>`).join("");
  const recentRows = recent.map(p => {
    const kind = p.status === "processed" ? "good" : p.status === "error" ? "bad" : "warn";
    return `<tr>
      <td><b>${h(p.filename || p.path)}</b><div class="meta">${h(p.matched_title || "")}</div></td>
      <td>${pill(kind, p.status || "未知")}</td>
      <td class="num">${h(shortTime(p.time))}</td>
    </tr>`;
  }).join("");
  return `
    <div class="card">
      <div class="inlineStats">
        <span><b>${fmtNum(st.pending_total)}</b>待匹配论文</span>
        <span><b>${fmtNum(st.pdf_files)}</b>个 PDF 文件</span>
        <span><b>${fmtNum(seen.processed)}</b>已处理</span>
        ${seen.error ? `<span><b>${fmtNum(seen.error)}</b>处理失败</span>` : ""}
      </div>
      ${dirs.length ? `<div class="meta" style="margin-top:8px">扫描目录：${dirs.map(d => `${h(d.path)}（${d.exists ? `${fmtNum(d.pdf_count)} 个` : "不存在"}）`).join("；")}</div>` : ""}
      <details class="disclosure"><summary>待匹配论文（${fmtNum(pending.length)}）</summary>
        ${pendingRows ? `<div class="tableWrap"><table><thead><tr><th>论文</th><th>一作</th><th>入库</th><th></th></tr></thead><tbody>${pendingRows}</tbody></table></div>` : empty("没有待匹配论文")}
      </details>
      <details class="disclosure"><summary>最近处理（${fmtNum(recent.length)}）</summary>
        ${recentRows ? `<div class="tableWrap"><table><thead><tr><th>PDF</th><th>状态</th><th>时间</th></tr></thead><tbody>${recentRows}</tbody></table></div>` : empty("还没有处理记录")}
      </details>
    </div>
    <div class="card flush">
      <div class="cardHead"><h2>PDF 总结</h2></div>
      ${digestList(list, {pdf: true})}
    </div>`;
}

async function renderContent(stale) {
  const tab = state.contentTab;
  const body = tab === "queue" ? await renderRssQueue()
    : tab === "pdf" ? await renderPdfContent()
    : await renderRssDigests();
  if (stale()) return;
  const cleanup = hasScope("tenant_admin")
    ? `<button class="btn ghost danger" data-action="cleanup" data-source="${tab === "pdf" ? "pdf" : "rss"}">${tab === "pdf" ? "清理 PDF 阅读…" : "清理 RSS…"}</button>`
    : "";
  $("content").innerHTML = `
    <div class="toolbar">
      ${seg("contentTab", [["rss", "RSS 摘要"], ["queue", "投递队列"], ["pdf", "PDF"]], tab)}
      <div class="spacer"></div>
      ${cleanup}
    </div>
    ${body}`;
}

async function cleanupSource(source) {
  const isRss = source === "rss";
  const label = isRss ? "RSS 消息" : "PDF 阅读";
  const resetText = isRss
    ? "同时清理最近 RSS 事件，并重置 RSS 去重节点和发布队列；下一次刷新会重新抓取当前条目。"
    : "同时清理 PDF 扫描节点和全部待匹配论文。";
  const keepText = isRss ? "订阅源配置不会删除。" : "原始 PDF 文件不会删除。";
  if (!window.confirm(`确定清理${label}吗？\n\n${resetText}\n${keepText}`)) return;
  const result = await api(`/api/admin/cleanup/${source}`, {method: "POST", body: "{}"});
  const freedMb = (Number(result.bytes_freed || 0) / 1024 / 1024).toFixed(2);
  const extra = isRss
    ? `，${result.events_deleted || 0} 条 RSS 事件`
    : `，${result.pending_papers_deleted || 0} 条待匹配论文`;
  toast(`${label}已清理：${result.digests_deleted || 0} 条消息${extra}，释放 ${freedMb} MB。`, "info", 6000);
  await reloadView("content");
}

function frameMessage(text) {
  return `<p style="font:14px system-ui,sans-serif;color:#5f6672;padding:16px">${h(text)}</p>`;
}

async function openDigest(filename, title) {
  state.currentDigest = filename;
  $("detailTitle").textContent = title || filename;
  $("chatInput").value = "";
  $("chatOutput").textContent = "";
  $("chatOutput").classList.add("hidden");
  const frame = $("digestFrame");
  frame.srcdoc = frameMessage("加载中…");
  $("detailDialog").showModal();
  // 后端对 /inbox 页面发 frame-ancestors 'none'，不能直接用 iframe src 打开；
  // 取回 HTML 放进无脚本的沙箱 iframe，链接统一在新标签页打开。
  try {
    const html = await api(`/inbox/${encodeURIComponent(filename)}`, {text: true});
    if (state.currentDigest !== filename) return;
    const base = '<base target="_blank">';
    frame.srcdoc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + base) : base + html;
  } catch (err) {
    if (state.currentDigest === filename) frame.srcdoc = frameMessage(`加载失败：${err.message}`);
  }
}

async function openPdf(filename) {
  // /api/pdf 需要 Authorization 头，不能直接用链接打开；先取回再交给浏览器的 PDF 查看器。
  const win = window.open("", "_blank");
  try {
    const r = await fetch(`/api/pdf?filename=${encodeURIComponent(filename)}`, {
      headers: state.token ? {Authorization: `Bearer ${state.token}`} : {},
      credentials: "same-origin",
    });
    if (!r.ok) {
      let message = `HTTP ${r.status}`;
      try { message = (await r.json()).error || message; } catch (_) { /* 保留状态码 */ }
      throw new Error(message);
    }
    const url = URL.createObjectURL(await r.blob());
    if (win) win.location.href = url;
    else if (!window.open(url, "_blank")) toast("浏览器拦截了新窗口，请允许本站弹出窗口后重试", "error", 6000);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    if (win) win.close();
    throw new Error(`打开 PDF 失败：${err.message}`);
  }
}

async function sendChat() {
  const text = $("chatInput").value.trim();
  if (!text || !state.currentDigest) return;
  const out = $("chatOutput");
  out.classList.remove("hidden");
  out.textContent = "思考中…";
  try {
    const r = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({filename: state.currentDigest, message: text, history: []}),
    });
    out.textContent = r.reply || r.error || "（没有回复）";
  } catch (err) {
    out.textContent = `提问失败：${err.message}`;
  }
}

// ── RSS 源 ──────────────────────────────────────────────

function feedStatusKey(row) {
  if (!row.health) return "pending";
  return FEED_STATUS[row.health.status] ? row.health.status : "unknown";
}

async function renderFeeds(stale) {
  const [feeds, health] = await Promise.all([api("/api/feeds"), api("/api/admin/feed-health")]);
  if (stale()) return;
  const byUrl = new Map((health || []).map(f => [f.url, f]));
  const own = new Set((feeds || []).map(f => f.url));
  // 当前租户 OPML 里的源可编辑；只出现在共享抓取状态里的源属于其他租户，只能探测。
  state.feedRows = (feeds || [])
    .map(f => ({title: f.title || f.url, url: f.url, own: true, health: byUrl.get(f.url) || null}))
    .concat((health || []).filter(f => !own.has(f.url))
      .map(f => ({title: f.title || f.url, url: f.url, own: false, health: f})));
  drawFeeds();
}

function drawFeeds() {
  const rows = state.feedRows;
  const problems = rows.filter(r => FEED_PROBLEMS.has(feedStatusKey(r))).length;
  const ok = rows.filter(r => feedStatusKey(r) === "ok").length;
  const addForm = state.addingFeed ? `
    <div class="card">
      <div class="cardHead"><h2>添加订阅源</h2></div>
      <div class="formGrid">
        <label class="field">名称（可选）<input id="newFeedTitle" autocomplete="off"></label>
        <label class="field">RSS 地址<input id="newFeedUrl" type="url" placeholder="https://" autocomplete="off"></label>
      </div>
      <div class="actionsRow">
        <button class="btn primary" data-action="addFeed">添加</button>
        <button class="btn ghost" data-action="toggleAddFeed">取消</button>
      </div>
    </div>` : "";
  $("feeds").innerHTML = `
    <div class="toolbar">
      ${seg("feedFilter", [["all", `全部 ${rows.length}`], ["problem", `异常 ${problems}`], ["ok", `正常 ${ok}`]], state.feedFilter)}
      <input id="feedSearch" class="search" type="search" placeholder="搜索名称或地址" value="${h(state.feedQuery)}">
      <div class="spacer"></div>
      <input id="opmlFile" type="file" accept=".opml,.xml,text/xml" hidden>
      <button class="btn" data-action="importOpml">导入 OPML</button>
      <button class="btn primary" data-action="toggleAddFeed">添加源</button>
    </div>
    ${addForm}
    <div class="card flush"><div class="tableWrap" id="feedTable"></div></div>`;
  drawFeedTable();
  if (state.addingFeed) $("newFeedUrl").focus();
}

function feedRowHtml(row) {
  const f = row.health || {};
  const key = feedStatusKey(row);
  const [kind, label] = FEED_STATUS[key];
  const url = h(row.url);
  if (state.editingFeed === row.url) {
    return `<tr>
      <td colspan="4">
        <div class="formGrid">
          <label class="field">名称<input id="editFeedTitle" value="${h(row.title)}"></label>
          <label class="field">RSS 地址<input id="editFeedUrl" type="url" value="${url}"></label>
        </div>
      </td>
      <td class="actions">
        <button class="btn small primary" data-action="saveFeed" data-url="${url}">保存</button>
        <button class="btn small ghost" data-action="cancelEditFeed">取消</button>
      </td>
    </tr>`;
  }
  const problem = FEED_PROBLEMS.has(key)
    ? [
      f.error_category,
      f.http_status ? `HTTP ${f.http_status}` : "",
      f.disabled_reason || f.error,
      f.consecutive_failures ? `连续失败 ${f.consecutive_failures} 次` : "",
    ].filter(Boolean).join(" · ")
    : "";
  const next = key === "blocked" ? `冷却至 ${shortTime(f.blocked_until)}` : (shortTime(f.next_fetch) || "—");
  const probeWait = f.probe_allowed === false ? `disabled title="同域名一小时内只能探测一次，${h(epochTime(f.probe_allowed_at))} 后可再探测"` : "";
  return `<tr>
    <td>
      <div class="rowTitle"><b>${h(row.title)}</b>${row.own ? "" : `<span class="tag">其他租户</span>`}</div>
      <div class="meta mono">${url}</div>
      ${problem ? `<div class="errText">${h(problem)}</div>` : ""}
    </td>
    <td>${pill(kind, label)}</td>
    <td class="num">${h(shortTime(f.last_ok) || "—")}</td>
    <td class="num">${h(next)}</td>
    <td class="actions"><div class="rowActions">
      ${row.own ? `<button class="btn small ghost a1" data-action="editFeed" data-url="${url}">编辑</button>` : ""}
      ${row.health ? `<button class="btn small ghost a2" data-action="probeFeed" data-url="${url}" ${probeWait}>探测</button>` : ""}
      ${row.own ? `<button class="btn small ghost danger a3" data-action="deleteFeed" data-url="${url}">删除</button>` : ""}
    </div></td>
  </tr>`;
}

function drawFeedTable() {
  const target = $("feedTable");
  if (!target) return;
  if (!state.feedRows.length) {
    target.innerHTML = empty("还没有订阅源。点「添加源」或导入 OPML。");
    return;
  }
  const q = state.feedQuery.trim().toLowerCase();
  const list = state.feedRows.filter(r => {
    const key = feedStatusKey(r);
    if (state.feedFilter === "ok" && key !== "ok") return false;
    if (state.feedFilter === "problem" && !FEED_PROBLEMS.has(key)) return false;
    return !q || r.title.toLowerCase().includes(q) || r.url.toLowerCase().includes(q);
  });
  target.innerHTML = list.length
    ? `<table><thead><tr><th>订阅源</th><th>状态</th><th>最近成功</th><th>下次抓取</th><th></th></tr></thead><tbody>${list.map(feedRowHtml).join("")}</tbody></table>`
    : empty("没有符合条件的订阅源");
}

async function addFeed() {
  const title = $("newFeedTitle").value.trim();
  const url = $("newFeedUrl").value.trim();
  if (!url) {
    toast("请填写 RSS 地址", "error");
    return;
  }
  await api("/api/feeds", {method: "POST", body: JSON.stringify({title, url})});
  state.addingFeed = false;
  toast("已添加订阅源");
  await reloadView("feeds");
}

async function saveFeed(oldUrl) {
  await api("/api/feeds", {
    method: "PATCH",
    body: JSON.stringify({old_url: oldUrl, title: $("editFeedTitle").value.trim(), url: $("editFeedUrl").value.trim()}),
  });
  state.editingFeed = null;
  toast("已保存");
  await reloadView("feeds");
}

async function deleteFeed(url) {
  const row = state.feedRows.find(r => r.url === url);
  if (!window.confirm(`删除订阅源「${row ? row.title : url}」？`)) return;
  await api(`/api/feeds?url=${encodeURIComponent(url)}`, {method: "DELETE"});
  toast("已删除");
  await reloadView("feeds");
}

async function probeFeed(button) {
  const url = button.dataset.url;
  if (!window.confirm(`对这个源立即请求一次，并跳过当前的抓取冷却？同域名一小时内只能探测一次。\n\n${url}`)) return;
  button.disabled = true;
  const result = await api("/api/admin/rss-probe", {
    method: "POST",
    body: JSON.stringify({url, override_cooldown: true}),
  });
  toast(result.ok
    ? `探测成功：HTTP ${result.upstream_status || "-"}，新增 ${result.new_items || 0} 篇`
    : `探测完成：${result.category || result.error || "未知错误"}，HTTP ${result.upstream_status || "-"}`, result.ok ? "info" : "error", 6000);
  await reloadView("feeds");
}

async function importOpmlFile(file) {
  if (!file) return;
  const count = state.feedRows.filter(r => r.own).length;
  if (!window.confirm(`导入「${file.name}」会替换当前的订阅源列表（现有 ${count} 个源）。继续？`)) {
    $("opmlFile").value = "";
    return;
  }
  const form = new FormData();
  form.append("file", file);
  const result = await api("/api/feeds/import", {method: "POST", body: form});
  toast(`已导入，共 ${result.count ?? "?"} 个源`);
  await reloadView("feeds");
}

// ── 租户 ────────────────────────────────────────────────

async function renderTenants(stale) {
  const data = await api("/api/admin/tenants");
  if (stale()) return;
  const tenants = data.tenants || [];
  const rows = tenants.map(t => {
    const [kind, label] = TENANT_STATUS[t.status] || ["idle", t.status];
    const tokens = t.token_count === null ? "—" : `${t.active_token_count} / ${t.token_count}`;
    const id = h(t.id);
    const name = h(t.display_name);
    let actions = `<span class="faint small">系统租户</span>`;
    if (!t.is_owner && t.status === "deleted") {
      actions = `<button class="btn small ghost danger" data-action="purgeTenant" data-id="${id}" data-name="${name}">备份并彻底删除</button>`;
    } else if (!t.is_owner) {
      actions = `<button class="btn small ghost" data-action="addToken" data-id="${id}" data-name="${name}">新增 Token</button>
        <button class="btn small ghost danger" data-action="deleteTenant" data-id="${id}" data-name="${name}">删除</button>`;
    }
    return `<tr>
      <td><b>${name}</b><div class="meta mono">${id}</div></td>
      <td>${pill(kind, label)}</td>
      <td class="num">${h(shortTime(t.created_at))}</td>
      <td class="num">${h(tokens)}</td>
      <td class="actions">${actions}</td>
    </tr>`;
  }).join("");
  $("tenants").innerHTML = `
    <div class="card flush">
      <div class="cardHead">
        <div><h2>${tenants.length} 个租户</h2><p class="muted small">删除租户会立即吊销它的全部 Token 并停止调度，数据目录保留。</p></div>
        <button class="btn primary" data-action="newTenant">新建租户</button>
      </div>
      <div class="tableWrap"><table>
        <thead><tr><th>租户</th><th>状态</th><th>创建时间</th><th>Token（启用 / 全部）</th><th></th></tr></thead>
        <tbody>${rows || `<tr><td colspan="5">${empty("暂无租户")}</td></tr>`}</tbody>
      </table></div>
    </div>`;
}

function openTenantDialog(mode) {
  state.tenantDialog = mode;
  const creating = mode.type === "create";
  $("tenantDialogTitle").textContent = creating ? "新建租户" : `为「${mode.name}」新增 Token`;
  $("tenantNameField").classList.toggle("hidden", !creating);
  $("tenantName").value = "";
  document.querySelectorAll(".tenantScope").forEach(box => { box.checked = box.value === "app"; });
  $("tenantSubmit").textContent = creating ? "创建并生成 Token" : "生成 Token";
  $("tenantDialog").showModal();
  if (creating) $("tenantName").focus();
}

async function submitTenantDialog() {
  const mode = state.tenantDialog || {};
  const scopes = Array.from(document.querySelectorAll(".tenantScope:checked")).map(el => el.value);
  if (!scopes.length) {
    toast("请至少选择一项权限", "error");
    return;
  }
  let result;
  let title;
  if (mode.type === "create") {
    const name = $("tenantName").value.trim();
    if (!name) {
      toast("请输入显示名称", "error");
      return;
    }
    result = await api("/api/admin/tenants", {method: "POST", body: JSON.stringify({display_name: name, scopes})});
    title = `租户「${result.tenant.display_name}」的 Token`;
  } else {
    result = await api(`/api/admin/tenants/${encodeURIComponent(mode.id)}/tokens`, {method: "POST", body: JSON.stringify({scopes})});
    title = `「${mode.name}」的新 Token`;
  }
  $("tenantDialog").close();
  showTokenDialog(title, result.token, result.token_meta || {});
  await reloadView("tenants");
}

function showTokenDialog(title, token, meta) {
  $("tokenDialogTitle").textContent = title;
  const scopes = (meta.scopes || []).map(s => `<span class="tag">${h(s)}</span>`).join(" ") || "无";
  $("tokenDialogBody").innerHTML = `
    <label class="field">Token
      <div class="copyRow"><input readonly class="mono" value="${h(token)}"><button class="btn" data-action="copy" data-value="${h(token)}">复制</button></div>
    </label>
    <dl class="kv" style="margin-top:14px"><dt>Token ID</dt><dd class="mono">${h(meta.id || "")}</dd><dt>权限</dt><dd>${scopes}</dd></dl>`;
  $("tokenDialog").showModal();
}

async function deleteTenant(id, name) {
  if (!window.confirm(`删除租户「${name}」？\n\n会立即吊销它的全部 Token 并停止调度；数据目录保留，之后可以彻底删除或人工恢复。`)) return;
  await api(`/api/admin/tenants/${encodeURIComponent(id)}/delete`, {method: "POST", body: "{}"});
  toast(`已删除租户「${name}」`);
  await reloadView("tenants");
}

async function purgeTenant(id, name) {
  if (!window.confirm(`彻底删除租户「${name}」？\n\n此操作不可撤销：先把该租户数据备份成 zip 放到 control/backups，然后永久删除它的数据目录和记录。`)) return;
  const result = await api(`/api/admin/tenants/${encodeURIComponent(id)}/purge`, {method: "POST", body: "{}"});
  window.alert(`已彻底删除。备份文件：\n${result.backup_path}`);
  await reloadView("tenants");
}

// ── 设置 ────────────────────────────────────────────────

function numberField(id, label, value, attrs = "") {
  return `<label class="field">${h(label)}<input id="${id}" type="number" value="${h(value)}" ${attrs}></label>`;
}

function textField(id, label, value, attrs = "") {
  return `<label class="field">${h(label)}<input id="${id}" value="${h(value)}" ${attrs}></label>`;
}

function switchField(id, label, checked) {
  return `<label class="switch"><input id="${id}" type="checkbox" ${checked ? "checked" : ""}><span>${h(label)}</span></label>`;
}

function settingsSection(title, description, body) {
  return `<section class="card settingsSection">
    <div class="cardHead"><div><h2>${h(title)}</h2>${description ? `<p class="muted">${h(description)}</p>` : ""}</div></div>
    ${body}
  </section>`;
}

function fetchWindowText(rss) {
  const since = rss.fetch_since_at ? `当前从 ${shortTime(rss.fetch_since_at)} 起抓取` : "";
  const reset = rss.last_reset_at ? `上次重置 ${shortTime(rss.last_reset_at)}` : "尚未手动重置";
  return [since, reset].filter(Boolean).join(" · ");
}

function renderDeploySection(cfg, local) {
  const pc = cfg.pc || {};
  const server = cfg.server || {};
  const quick = pc.quick_tunnel || {};
  const tray = (local && local.tray) || {};
  const startup = (local && local.startup) || {};
  state.trayVisible = Boolean(local && (local.process_running || local.tray_config_exists));
  const quickVisible = Boolean(quick.exists || quick.url);
  const quickHtml = quickVisible ? `
    <div class="subsection">
      <h3>Quick Tunnel</h3>
      <dl class="kv">
        <dt>状态</dt><dd>${h(quick.status || "未知")}${quick.message ? ` · ${h(quick.message)}` : ""}</dd>
        <dt>地址</dt><dd class="mono">${h(quick.url || "尚未生成")}</dd>
      </dl>
      <div class="inlineAction">
        <button class="btn" data-action="refreshTunnel">刷新 Quick Tunnel 地址</button>
        <span id="tunnelRefreshStatus" class="muted small"></span>
      </div>
    </div>` : "";
  const trayHtml = state.trayVisible ? `
    <div class="subsection">
      <h3>Windows 托盘（${h(local.program_name || "SciToday_admin")}）</h3>
      <p class="muted small" style="margin-bottom:10px">${local.process_running ? "托盘程序运行中。" : "没有检测到托盘程序。"}以下设置保存后需要重启后台才完全生效。</p>
      <div class="formGrid">
        ${textField("serverHost", "监听地址", tray.host || server.effective_host || "127.0.0.1")}
        ${numberField("serverPort", "端口", tray.port || server.effective_port || 5200, 'min="1" max="65535"')}
        <label class="field full">数据目录<input id="localDataDir" class="mono" value="${h(tray.data_dir || pc.data_dir || "")}"></label>
        <label class="field full">服务器数据根<input id="serverDataDir" class="mono" value="${h(local.server_data_dir || "")}"></label>
        <label class="field full">PDF 下载/扫描目录（每行一个）<textarea id="localDownloadDirs" rows="3">${h((tray.download_dirs || []).join("\n"))}</textarea></label>
      </div>
      ${switchField("startupEnabled", "开机自启", startup.enabled)}
      ${switchField("tunnelEnabled", "由托盘管理 Tunnel", tray.tunnel_enabled !== false)}
      <div class="inlineAction">
        <button id="restartAdminBtn" class="btn" data-action="restartBackend" ${local.process_running ? "" : "disabled"}>重启后台服务</button>
        <span id="adminRuntimeStatus" class="muted small">${local.process_running ? "命令由系统托盘中的 SciToday_admin 执行" : "请先启动 SciToday_admin.exe"}</span>
      </div>
    </div>` : "";
  return settingsSection("部署", "App 连接用的公开地址，以及后端运行信息。", `
    <div class="formGrid">
      <label class="field wide">公开地址（App 连接用）<input id="serverPublicUrl" type="url" placeholder="https://your-server.example.com" value="${h(pc.cloudflare_tunnel_url || "")}"></label>
    </div>
    <dl class="kv" style="margin-top:14px">
      <dt>本机监听</dt><dd class="mono">${h(server.effective_local_url || "")}</dd>
      <dt>数据根目录</dt><dd class="mono">${h((local && local.server_data_dir) || "—")}</dd>
      <dt>当前租户数据</dt><dd class="mono">${h(pc.data_dir || "")}</dd>
      <dt>配置文件</dt><dd class="mono">${h(pc.config_path || "")}</dd>
    </dl>
    ${quickHtml}
    ${trayHtml}`);
}

async function renderSettings(stale) {
  const [cfg, local] = await Promise.all([
    api("/api/admin/settings"),
    api("/api/admin/local-settings").catch(() => null),
  ]);
  if (stale()) return;
  const schedule = cfg.schedule || {};
  const rss = cfg.rss || {};
  const ai = cfg.ai || {};
  const w = rss.preference_weights || {};
  $("settings").innerHTML = `
    ${settingsSection("调度", "按固定间隔自动抓取、投递和扫描 PDF。", `
      ${switchField("scheduleEnabled", "启用自动调度", schedule.enabled ?? true)}
      <div class="formGrid" style="margin-top:8px">
        ${numberField("rssDiscoveryInterval", "抓取间隔（分）", schedule.rss_discovery_interval_minutes || 60, 'min="15"')}
        ${numberField("rssInterval", "投递间隔（分）", schedule.rss_interval_minutes || 30, 'min="1"')}
        ${numberField("pdfInterval", "PDF 扫描间隔（分）", schedule.pdf_interval_minutes || 5, 'min="1"')}
      </div>`)}
    ${settingsSection("RSS 抓取", "", `
      <div class="formGrid">
        ${numberField("rssLookbackDays", "只抓最近几天", rss.lookback_days || 7, 'min="1" max="365"')}
        ${numberField("perFeedLimit", "每个源每次最多", rss.per_feed_limit || 3, 'min="1"')}
        ${numberField("maxPushItems", "每轮最多投递", rss.max_push_items || 20, 'min="1"')}
        ${textField("rssOpmlPath", "OPML 路径", rss.opml_path || "", 'class="mono"')}
      </div>
      <div class="inlineAction">
        <button class="btn" data-action="resetRssTime">按天数重置抓取起点</button>
        <span id="fetchWindow" class="muted small">${h(fetchWindowText(rss))}</span>
      </div>
      <div style="margin-top:8px">
        ${switchField("fetchOriginalAbstract", "抓取原文摘要", rss.fetch_original_abstract ?? true)}
        ${switchField("glmReader", "抓取失败时用智谱 Reader 兜底", rss.glm_reader_enabled ?? true)}
      </div>
      <details class="disclosure"><summary>高级：抓取频率与冷却策略（${RSS_FETCH_FIELDS.length} 项）</summary>
        <div class="formGrid dense">
          ${RSS_FETCH_FIELDS.map(f => numberField(f.key, f.label, rss[f.key] ?? f.defaultValue, `min="${f.min}" step="1"`)).join("")}
        </div>
      </details>`)}
    ${settingsSection("推荐权重", "需满足 PDF 匹配 ≥ 感兴趣 ≥ 已读 ≥ 0 ≥ 不喜欢。保存后会重算偏好并更新兴趣画像。", `
      <div class="formGrid">
        ${numberField("pdfMatchedWeight", "PDF 匹配", w.pdf_matched ?? 100, 'min="0" max="100"')}
        ${numberField("interestedWeight", "感兴趣", w.interested ?? 40, 'min="0" max="100"')}
        ${numberField("readWeight", "已读", w.is_read ?? 10, 'min="0" max="100"')}
        ${numberField("dislikedWeight", "不喜欢", w.disliked ?? -70, 'min="-100" max="0"')}
      </div>`)}
    ${settingsSection("AI", "支持 OpenAI 兼容的 /chat/completions 和 Anthropic 的 /v1/messages。", `
      <div class="formGrid">
        ${textField("aiBaseUrl", "Base URL", ai.base_url || "", 'type="url"')}
        ${textField("aiModel", "模型", ai.model || "")}
        <label class="field">API Key<input id="aiKey" type="password" autocomplete="off" value="${h(ai.api_key || "")}"></label>
      </div>
      <div class="inlineAction">
        <button class="btn" data-action="testAi">测试连接</button>
        <span id="aiTestStatus" class="muted small"></span>
      </div>
      <details class="disclosure"><summary>提示词</summary>
        <div class="formGrid">
          <label class="field full">System Prompt<textarea id="systemPrompt" rows="3">${h(ai.system_prompt || "")}</textarea></label>
          <label class="field full">RSS Prompt<textarea id="rssPrompt" rows="6">${h(ai.rss_prompt || "")}</textarea></label>
          <label class="field full">PDF Prompt<textarea id="pdfPrompt" rows="6">${h(ai.pdf_prompt || "")}</textarea></label>
        </div>
      </details>`)}
    ${renderDeploySection(cfg, local)}
    <div class="saveBar">
      <span id="saveStatus" class="muted small"></span>
      <button id="saveSettingsBtn" class="btn primary" data-action="saveSettings">保存设置</button>
    </div>`;
}

function readAiSettings() {
  return {
    api_key: $("aiKey").value,
    base_url: $("aiBaseUrl").value.trim(),
    model: $("aiModel").value.trim(),
  };
}

function readPreferenceWeights() {
  const weights = {
    pdf_matched: Number($("pdfMatchedWeight").value),
    interested: Number($("interestedWeight").value),
    is_read: Number($("readWeight").value),
    disliked: Number($("dislikedWeight").value),
  };
  const positive = [weights.pdf_matched, weights.interested, weights.is_read];
  if (positive.some(v => !Number.isFinite(v) || v < 0 || v > 100)
    || !Number.isFinite(weights.disliked) || weights.disliked < -100 || weights.disliked > 0) {
    throw new Error("正向权重要在 0 到 100 之间，不喜欢要在 -100 到 0 之间");
  }
  if (!(weights.pdf_matched >= weights.interested && weights.interested >= weights.is_read)) {
    throw new Error("权重要满足：PDF 匹配 ≥ 感兴趣 ≥ 已读 ≥ 0 ≥ 不喜欢");
  }
  return weights;
}

function splitDirs(value) {
  return String(value || "").split(/[\n;]/).map(v => v.trim()).filter(Boolean);
}

async function saveSettings(button) {
  let weights;
  try {
    weights = readPreferenceWeights();
  } catch (err) {
    toast(err.message, "error", 5000);
    return;
  }
  const fetchSettings = {};
  RSS_FETCH_FIELDS.forEach(f => { fetchSettings[f.key] = Number($(f.key).value || f.defaultValue); });
  const body = {
    schedule: {
      enabled: $("scheduleEnabled").checked,
      rss_discovery_interval_minutes: Number($("rssDiscoveryInterval").value || 60),
      rss_interval_minutes: Number($("rssInterval").value || 30),
      pdf_interval_minutes: Number($("pdfInterval").value || 5),
    },
    rss: {
      opml_path: $("rssOpmlPath").value.trim(),
      per_feed_limit: Number($("perFeedLimit").value || 3),
      max_push_items: Number($("maxPushItems").value || 20),
      lookback_days: Number($("rssLookbackDays").value || 7),
      fetch_original_abstract: $("fetchOriginalAbstract").checked,
      glm_reader_enabled: $("glmReader").checked,
      preference_weights: weights,
      ...fetchSettings,
    },
    ai: {
      ...readAiSettings(),
      system_prompt: $("systemPrompt").value,
      rss_prompt: $("rssPrompt").value,
      pdf_prompt: $("pdfPrompt").value,
    },
    pc: {cloudflare_tunnel_url: $("serverPublicUrl").value.trim()},
  };
  button.disabled = true;
  $("saveStatus").textContent = "保存中…";
  try {
    await api("/api/admin/settings", {method: "POST", body: JSON.stringify(body)});
    // 托盘设置只在 Windows 托盘部署下出现；Linux/systemd 部署不写托盘配置文件。
    if (state.trayVisible) {
      try {
        await api("/api/admin/local-settings", {method: "POST", body: JSON.stringify({local: {
          startup_enabled: $("startupEnabled").checked,
          host: $("serverHost").value.trim(),
          port: Number($("serverPort").value || 5200),
          data_dir: $("localDataDir").value.trim(),
          server_data_dir: $("serverDataDir").value.trim(),
          download_dirs: splitDirs($("localDownloadDirs").value),
          tunnel_mode: "Quick",
          tunnel_enabled: $("tunnelEnabled").checked,
          tunnel_url: body.pc.cloudflare_tunnel_url,
        }})});
      } catch (err) {
        toast(`设置已保存，但托盘设置保存失败：${err.message}`, "error", 8000);
        await reloadView("settings");
        return;
      }
    }
    toast("设置已保存");
    await reloadView("settings");
  } catch (err) {
    $("saveStatus").textContent = "";
    throw new Error(`保存失败：${err.message}`);
  } finally {
    button.disabled = false;
  }
}

async function testAi(button) {
  const status = $("aiTestStatus");
  button.disabled = true;
  status.textContent = "正在测试…";
  try {
    const result = await api("/api/ai-config/test", {method: "POST", body: JSON.stringify(readAiSettings())});
    status.textContent = `${result.ok ? "✓" : "✗"} ${result.message || (result.ok ? "连接成功" : "连接失败")}`;
  } catch (err) {
    status.textContent = `✗ ${err.message}`;
  } finally {
    button.disabled = false;
  }
}

async function resetRssTime() {
  const days = Number($("rssLookbackDays").value || 7);
  const result = await api("/api/admin/rss-reset-time", {method: "POST", body: JSON.stringify({lookback_days: days})});
  $("fetchWindow").textContent = fetchWindowText(result);
  toast(`抓取起点已重置为最近 ${days} 天`);
}

async function refreshTunnel(button) {
  const status = $("tunnelRefreshStatus");
  button.disabled = true;
  status.textContent = "正在请求刷新…";
  const before = await api("/api/admin/overview");
  const previousUrl = ((before.tunnel || {}).current_url) || "";
  await api("/api/admin/tunnel/refresh", {method: "POST", body: "{}"});
  for (let i = 0; i < 40; i += 1) {
    await sleep(1500);
    const tunnel = (await api("/api/admin/overview")).tunnel || {};
    const url = tunnel.current_url || ((tunnel.quick || {}).url) || "";
    const tunnelStatus = (tunnel.quick || {}).status || "";
    if (status.isConnected) status.textContent = tunnelStatus || "刷新中…";
    if (url && (url !== previousUrl || tunnelStatus === "connected")) {
      toast("Quick Tunnel 地址已更新");
      await reloadView("settings");
      return;
    }
  }
  status.textContent = "仍在等待 Quick Tunnel 生成地址";
  button.disabled = false;
}

async function restartBackend(button) {
  if (!window.confirm("重启 SciToday_admin 后台服务？正在运行的任务可能被中断。")) return;
  const status = $("adminRuntimeStatus");
  button.disabled = true;
  status.textContent = "重启命令已发送，等待服务恢复…";
  await api("/api/admin/runtime/restart_backend", {method: "POST", body: "{}"});
  let sawOffline = false;
  for (let i = 0; i < 40; i += 1) {
    await sleep(500);
    try {
      const response = await fetch("/healthz", {cache: "no-store"});
      if (!response.ok) {
        sawOffline = true;
        continue;
      }
      if (sawOffline || i >= 5) {
        toast("后台服务已恢复");
        await reloadView("settings");
        return;
      }
    } catch (_) {
      sawOffline = true;
    }
  }
  status.textContent = "还没确认服务恢复，请检查系统托盘图标";
  button.disabled = false;
}

// ── 监控 ────────────────────────────────────────────────

function renderPerf(m, overview) {
  const storage = m.storage || {};
  const coord = m.coordinator || {};
  const sys = m.system || {};
  const proc = m.process || {};
  const disk = m.disk || {};
  const handles = proc.num_handles ?? proc.num_fds ?? "-";
  const cpu = Number(proc.cpu_percent || 0);
  const tiles = m.available ? `<div class="tiles">
      ${tile("进程内存", formatBytes(proc.memory_rss_bytes), `PID ${proc.pid ?? "-"}`)}
      ${tile("进程 CPU", `${cpu.toFixed(1)}%`, `系统 ${sys.cpu_percent ?? 0}% · ${sys.cpu_count || "-"} 核`)}
      ${tile("运行时长", formatUptime(proc.uptime_seconds), `启动于 ${shortTime(proc.started_at) || "-"}`)}
      ${tile("线程", fmtNum(proc.num_threads), `句柄 / FD ${handles}`)}
    </div>` : `<div class="callout warn">性能指标不可用：${h(m.message || "服务器没有安装 psutil")}</div>`;
  const usage = (label, pct, used, total) => {
    const p = Number(pct || 0);
    return `<div class="meterRow"><span class="muted">${h(label)}</span>${meter(p, severity(p))}<span class="num small">${Math.round(p)}% · ${formatBytes(used)} / ${formatBytes(total)}</span></div>`;
  };
  const resources = m.available ? `<section class="card">
      <div class="cardHead"><h2>资源占用</h2></div>
      ${usage("系统内存", sys.memory_percent, sys.memory_used_bytes, sys.memory_total_bytes)}
      ${usage("数据盘", disk.percent, disk.used_bytes, disk.total_bytes)}
    </section>` : "";
  const paths = Object.entries((overview && overview.paths) || {});
  const badPaths = paths.filter(([, v]) => !v.exists || !v.writable);
  const pathRows = list => list.map(([k, v]) => `<tr>
    <td>${h(PATH_LABEL[k] || k)}</td>
    <td class="mono">${h(v.path)}</td>
    <td>${v.exists ? (v.writable ? pill("good", "可写") : pill("bad", "不可写")) : pill("warn", "不存在")}</td>
  </tr>`).join("");
  const pathTable = list => `<div class="tableWrap"><table><thead><tr><th>项目</th><th>路径</th><th>状态</th></tr></thead><tbody>${pathRows(list)}</tbody></table></div>`;
  return `
    ${tiles}
    <div class="cols">
      ${resources}
      <section class="card">
        <div class="cardHead"><h2>数据规模</h2></div>
        <dl class="kv">
          <dt>控制库</dt><dd class="num">${formatBytes(storage.control_db_bytes)}</dd>
          <dt>共享内容库</dt><dd class="num">${formatBytes(storage.shared_content_db_bytes)}</dd>
          <dt>租户数据</dt><dd class="num">${formatBytes(storage.tenants_bytes)}</dd>
          <dt>合计</dt><dd class="num"><b>${formatBytes(storage.data_root_bytes)}</b></dd>
          <dt>租户数</dt><dd class="num">${h(m.tenant_count ?? "-")}</dd>
          ${coord.max_workers !== undefined ? `<dt>任务并发 / 队列</dt><dd class="num">${h(coord.max_workers)} / ${h(coord.max_pending)}</dd>` : ""}
        </dl>
      </section>
    </div>
    <section class="card">
      <div class="cardHead"><h2>路径检查</h2></div>
      ${badPaths.length
        ? `<p class="callout bad">${badPaths.length} 项路径异常</p>${pathTable(badPaths)}`
        : `<div class="statusValue">${dot("good")}<span>全部 ${paths.length} 项路径存在且可写</span></div>`}
      <details class="disclosure"><summary>查看全部路径</summary>${pathTable(paths)}</details>
    </section>`;
}

function drawEvents() {
  const all = state.events || [];
  const warnings = all.filter(e => e.level === "warning" || e.level === "error");
  const errors = all.filter(e => e.level === "error");
  const list = state.eventLevel === "error" ? errors : state.eventLevel === "warning" ? warnings : all;
  $("monitor").innerHTML = `
    <div class="toolbar">
      ${seg("monitorTab", [["perf", "性能"], ["events", "事件"], ["logs", "日志"]], "events")}
      <div class="spacer"></div>
      ${seg("eventLevel", [["all", `全部 ${all.length}`], ["warning", `警告和错误 ${warnings.length}`], ["error", `错误 ${errors.length}`]], state.eventLevel)}
    </div>
    <div class="card">${renderEventList(list, {withDetails: true})}</div>`;
}

function logLineClass(line) {
  if (/\[(ERROR|CRITICAL)\]|Traceback|Exception/.test(line)) return "err";
  if (/\[WARNING\]/.test(line)) return "warn";
  return "";
}

function drawLogs() {
  const box = $("logBox");
  if (!box) return;
  const q = state.logQuery.trim().toLowerCase();
  const lines = (state.logs || []).filter(line => {
    if (state.logProblemsOnly && !logLineClass(line)) return false;
    return !q || line.toLowerCase().includes(q);
  });
  box.innerHTML = lines.length
    ? lines.map(line => {
      const cls = logLineClass(line);
      return cls ? `<span class="${cls}">${h(line)}</span>` : h(line);
    }).join("\n")
    : "没有符合条件的日志";
  $("logCount").textContent = `${lines.length} / ${(state.logs || []).length} 行`;
  box.scrollTop = box.scrollHeight;
}

async function renderMonitor(stale) {
  const tab = state.monitorTab;
  const tabs = seg("monitorTab", [["perf", "性能"], ["events", "事件"], ["logs", "日志"]], tab);
  if (tab === "events") {
    const events = await api("/api/admin/events?limit=200");
    if (stale()) return;
    state.events = events;
    drawEvents();
    return;
  }
  if (tab === "logs") {
    const logs = await api(`/api/logs?lines=${encodeURIComponent(state.logLines)}`);
    if (stale()) return;
    state.logs = logs;
    $("monitor").innerHTML = `
      <div class="toolbar">
        ${tabs}
        <div class="spacer"></div>
        <input id="logSearch" class="search" type="search" placeholder="筛选日志" value="${h(state.logQuery)}">
        <label class="check small"><input id="logProblems" type="checkbox" ${state.logProblemsOnly ? "checked" : ""}>只看警告和错误</label>
        ${seg("logLines", [["200", "200 行"], ["500", "500 行"], ["1000", "1000 行"]], state.logLines)}
      </div>
      <div class="muted small" id="logCount"></div>
      <pre class="log" id="logBox"></pre>`;
    drawLogs();
    return;
  }
  const [metrics, overview] = await Promise.all([
    api("/api/admin/metrics").catch(err => ({available: false, message: err.message})),
    api("/api/admin/overview"),
  ]);
  if (stale()) return;
  $("monitor").innerHTML = `<div class="toolbar">${tabs}</div>${renderPerf(metrics, overview)}`;
}

// ── 事件委托 ─────────────────────────────────────────────

function onSeg(name, value) {
  state[name] = value;
  if (name === "contentTab" || name === "monitorTab") {
    syncUrl();
    refresh();
  } else if (name === "feedFilter") {
    drawFeedTable();
  } else if (name === "eventLevel") {
    drawEvents();
  } else {
    // queueStatus / logLines 需要重新请求
    refresh();
  }
}

const ACTIONS = {
  refresh: () => refresh(),
  switchToken: () => openTokenSwitcher(),
  saveToken: () => saveToken(),
  cancelLogin: () => hideLogin(),
  goto: el => setView(el.dataset.view, el.dataset.tab),
  seg: el => {
    el.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === el));
    onSeg(el.dataset.name, el.dataset.value);
  },
  copy: el => copyText(el.dataset.value, el),
  closeDialog: el => el.closest("dialog").close(),
  run: el => runTask(el),
  cleanup: el => cleanupSource(el.dataset.source),
  openDigest: el => openDigest(el.dataset.file, el.dataset.title),
  openPdf: el => openPdf(el.dataset.file),
  sendChat: () => sendChat(),
  toggleAddFeed: () => { state.addingFeed = !state.addingFeed; drawFeeds(); },
  addFeed: () => addFeed(),
  editFeed: el => { state.editingFeed = el.dataset.url; drawFeedTable(); $("editFeedTitle").focus(); },
  cancelEditFeed: () => { state.editingFeed = null; drawFeedTable(); },
  saveFeed: el => saveFeed(el.dataset.url),
  deleteFeed: el => deleteFeed(el.dataset.url),
  probeFeed: el => probeFeed(el),
  importOpml: () => $("opmlFile").click(),
  newTenant: () => openTenantDialog({type: "create"}),
  addToken: el => openTenantDialog({type: "token", id: el.dataset.id, name: el.dataset.name}),
  deleteTenant: el => deleteTenant(el.dataset.id, el.dataset.name),
  purgeTenant: el => purgeTenant(el.dataset.id, el.dataset.name),
  testAi: el => testAi(el),
  resetRssTime: () => resetRssTime(),
  saveSettings: el => saveSettings(el),
  refreshTunnel: el => refreshTunnel(el),
  restartBackend: el => restartBackend(el),
};

async function runAction(fn, ...args) {
  try {
    await fn(...args);
  } catch (err) {
    if (err.status === 401) return;
    console.error(err);
    toast(err.message, "error", 6000);
  }
}

document.addEventListener("click", e => {
  const nav = e.target.closest(".nav");
  if (nav) {
    setView(nav.dataset.view);
    return;
  }
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const handler = ACTIONS[el.dataset.action];
  if (handler) runAction(handler, el, e);
});

document.addEventListener("input", e => {
  if (e.target.id === "feedSearch") {
    state.feedQuery = e.target.value;
    drawFeedTable();
  } else if (e.target.id === "logSearch") {
    state.logQuery = e.target.value;
    drawLogs();
  }
});

document.addEventListener("change", e => {
  if (e.target.id === "logProblems") {
    state.logProblemsOnly = e.target.checked;
    drawLogs();
  } else if (e.target.id === "opmlFile") {
    runAction(importOpmlFile, e.target.files[0]);
  }
});

document.addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const id = e.target.id;
  if (id === "tokenInput") runAction(saveToken);
  else if (id === "newFeedUrl" || id === "newFeedTitle") runAction(addFeed);
  else if (id === "editFeedUrl" || id === "editFeedTitle") runAction(saveFeed, state.editingFeed);
  else if (id === "chatInput" && (e.ctrlKey || e.metaKey)) runAction(sendChat);
});

$("tenantForm").addEventListener("submit", e => {
  e.preventDefault();
  runAction(submitTenantDialog);
});

// 总览和性能页定时刷新；列表页不自动刷新，免得打断阅读。
setInterval(() => {
  if (document.hidden || document.querySelector("dialog[open]")) return;
  if (state.view === "dashboard" || (state.view === "monitor" && state.monitorTab === "perf")) refresh();
}, 15000);

async function bootstrap() {
  await loadPrincipal();
  const params = new URLSearchParams(location.search);
  let view = params.get("view") || "dashboard";
  let tab = params.get("tab") || "";
  if (LEGACY_VIEWS[view]) [view, tab] = LEGACY_VIEWS[view];
  setView(view, tab);
}
bootstrap();
