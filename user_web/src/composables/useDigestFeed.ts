import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, watch, type Ref } from "vue";
import { useRouter } from "vue-router";
import { api } from "../api";
import {
  exclusiveFlags,
  onDigestSync,
  pickFlags,
  publishDigestSync,
  saveFlags,
} from "../digestSync";
import type {
  Digest,
  DigestFlags,
  DigestStats,
  DigestUpdates,
  JournalGroupStat,
  JournalStats,
  ProgressResponse,
  TaskProgress,
} from "../types";
import { t } from "../i18n";
import { setReadingQueue } from "../readingQueue";
import { runPool } from "../utils";
import { visibleInterval } from "../visibility";

/** 列表筛选：all 隐藏"不喜欢"；其余只看对应标记（收藏跨 RSS 与 PDF）。 */
export type FeedFilter = "all" | "interested" | "disliked" | "favorite";
type FlagPatch = Partial<DigestFlags>;

export interface FeedToast {
  message: string;
  actionLabel?: string;
  action?: () => void;
}

export interface FeedOptions {
  recommendation?: "any";
  /** 不传时不过滤（PDF 页）；传入后由服务端过滤，切换时自动重新加载。 */
  filter?: Ref<FeedFilter>;
  /** 订阅页按期刊分组时为 true，此时额外拉取 journal-stats 作为分组和真实计数。 */
  grouped?: Ref<boolean>;
}

export const TOAST_MS = 3000;
export const UNDO_MS = 8000;
export const PAGE_SIZE = 40;
export const GROUP_PAGE_SIZE = 20;
const BULK_CONCURRENCY = 4;
const POLL_MS = 3000;
/** 每 40 次进度轮询（约 2 分钟）检查一次新文章；抓取任务结束时也会立即检查。 */
const UPDATE_EVERY_POLLS = 40;
const UPDATE_PAGE = 200;
/** 滚动位置离顶部不超过这个值时直接插入新文章，否则显示"N 篇新文章"提示，避免内容跳动。 */
const AUTO_APPLY_SCROLL_Y = 80;

export function matchesFilter(digest: Digest, filter?: FeedFilter): boolean {
  if (filter === "all") return !digest.disliked;
  if (filter === "interested") return digest.interested;
  if (filter === "disliked") return digest.disliked;
  if (filter === "favorite") return Boolean(digest.favorite);
  return true;
}

export function filterParams(filter?: FeedFilter): Record<string, string> {
  if (filter === "all") return { exclude_disliked: "1" };
  if (filter === "interested") return { interested_only: "1" };
  if (filter === "disliked") return { disliked_only: "1" };
  if (filter === "favorite") return { favorite_only: "1" };
  return {};
}

/** 服务端按 created_ts 倒序；timestamp（YYYYMMDD_HHMMSS）与它同序。稳定排序，同秒条目保持原顺序。 */
export function newestFirst(a: Digest, b: Digest): number {
  if (a.timestamp === b.timestamp) return 0;
  return a.timestamp < b.timestamp ? 1 : -1;
}

function reason(value: unknown, fallback: string): string {
  return value instanceof Error ? value.message : fallback;
}

function changedLabel(patch: FlagPatch): string {
  if (patch.disliked === true) return t("feed.dislikedHidden");
  if (patch.favorite === false) return t("feed.unfavorited");
  if (patch.interested === false) return t("feed.uninterested");
  if (patch.disliked === false) return t("feed.undisliked");
  return t("feed.movedOut");
}

export function useDigestFeed(source: "rss" | "pdf", options: FeedOptions = {}) {
  const router = useRouter();
  /** 已加载的全部卡片（时间倒序）：时间线分页 + 期刊分组单独加载的条目。 */
  const digests = ref<Digest[]>([]);
  /**
   * 只由期刊分组加载、还不在时间线前缀里的条目。时间线视图排除它们，
   * 这样"已显示条数"始终等于服务端列表的前缀长度，可以直接当 offset 用。
   */
  const groupOnly = ref(new Set<string>());
  const groupLoading = ref(new Set<string>());
  const loading = ref(true);
  const refreshing = ref(false);
  const loadingMore = ref(false);
  const exhausted = ref(false);
  /** 当前筛选在服务端的真实总数；推荐页等无法统计时为 null。 */
  const total = ref<number | null>(null);
  const unread = ref<number | null>(null);
  const journals = ref<JournalGroupStat[]>([]);
  /** 增量检查到、尚未插入列表的新文章（最新在前）。 */
  const pending = ref<Digest[]>([]);
  const error = ref("");
  const toast = ref<FeedToast | null>(null);
  const progress = ref<TaskProgress | null>(null);
  let stopPolling: (() => void) | null = null;
  let toastTimer = 0;
  let countsTimer = 0;
  let loadSeq = 0;
  let cursor = 0;
  let polls = 0;
  let started = false;
  let active = false;
  // 撤销窗口内连续删除的条目（按删除顺序），撤销时一次性全部恢复。
  let deletedBatch: Array<{ digest: Digest; index: number }> = [];

  const timeline = computed(() =>
    groupOnly.value.size
      ? digests.value.filter((item) => !groupOnly.value.has(item.filename))
      : digests.value,
  );
  const hasMore = computed(
    () => !exhausted.value && (total.value == null || timeline.value.length < total.value),
  );

  const currentFilter = () => options.filter?.value;
  /** 收藏夹跨来源（RSS + PDF），其它情况只看本页来源。 */
  const sourceParam = () => (currentFilter() === "favorite" ? undefined : source);

  function belongs(digest: Digest): boolean {
    if (!matchesFilter(digest, currentFilter())) return false;
    const src = sourceParam();
    if (src && digest.source !== src) return false;
    if (options.recommendation === "any" && !["ai", "explore"].includes(digest.recommendation_type)) {
      return false;
    }
    return true;
  }

  function listParams(extra: Record<string, string>): URLSearchParams {
    const params = new URLSearchParams({ ...filterParams(currentFilter()), ...extra });
    const src = sourceParam();
    if (src) params.set("source", src);
    if (options.recommendation) params.set("recommendation", options.recommendation);
    return params;
  }

  function fetchPage(offset: number, extra: Record<string, string> = {}, limit = PAGE_SIZE) {
    return api<Digest[]>(
      `/api/digests?${listParams({ ...extra, limit: String(limit), offset: String(offset) })}`,
    );
  }

  function merge(items: Digest[]) {
    const known = new Set(digests.value.map((item) => item.filename));
    const added = items.filter((item) => !known.has(item.filename));
    if (added.length) digests.value = [...digests.value, ...added].sort(newestFirst);
  }

  function dropFromGroupOnly(names: Set<string>) {
    if (!groupOnly.value.size) return;
    groupOnly.value = new Set([...groupOnly.value].filter((name) => !names.has(name)));
  }

  function wantsJournalStats(): boolean {
    const filter = currentFilter();
    return (
      source === "rss" &&
      (filter === "interested" || filter === "disliked" || Boolean(options.grouped?.value))
    );
  }

  /** 计数只作展示，失败时保留旧值。captureCursor 只在整表加载前使用。 */
  async function refreshCounts(captureCursor = false) {
    const filter = currentFilter();
    const statsParams = new URLSearchParams();
    const src = sourceParam();
    if (src) statsParams.set("source", src);
    if (filter === "all") statsParams.set("exclude_disliked", "1");
    if (filter === "favorite") statsParams.set("favorite_only", "1");
    const [stats, journalStats] = await Promise.all([
      api<DigestStats>(`/api/digests/stats?${statsParams}`).catch(() => null),
      wantsJournalStats()
        ? api<JournalStats>(`/api/digests/journal-stats?source=${source}`).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (captureCursor && typeof stats?.cursor === "number") cursor = stats.cursor;
    let counted: { total: number; read: number } | null = null;
    if (options.recommendation) counted = null; // stats 不支持按推荐类型统计
    else if (filter === "interested" || filter === "disliked") counted = journalStats?.[filter] ?? null;
    else if (typeof stats?.total === "number") counted = stats;
    if (counted && typeof counted.total === "number") {
      total.value = counted.total;
      unread.value = Math.max(0, counted.total - (counted.read || 0));
    } else if (captureCursor) {
      total.value = null;
      unread.value = null;
    }
    if (journalStats && Array.isArray(journalStats.journals)) journals.value = journalStats.journals;
  }

  function scheduleCounts() {
    window.clearTimeout(countsTimer);
    countsTimer = window.setTimeout(() => void refreshCounts(), 600);
  }

  async function load(showLoading = false) {
    const seq = ++loadSeq;
    if (showLoading) loading.value = true;
    loadingMore.value = false;
    try {
      // 先取 cursor 再取列表：两次请求之间入库的文章会同时出现在列表和增量结果里，靠去重处理，不会漏掉。
      await refreshCounts(true);
      if (seq !== loadSeq) return;
      const items = await fetchPage(0);
      if (seq !== loadSeq) return;
      digests.value = items;
      groupOnly.value = new Set();
      pending.value = [];
      exhausted.value = items.length < PAGE_SIZE;
      error.value = "";
    } catch (failure) {
      if (seq === loadSeq) error.value = reason(failure, t("common.loadFailed"));
    } finally {
      if (seq === loadSeq) {
        loading.value = false;
        refreshing.value = false;
      }
    }
  }

  async function refresh() {
    refreshing.value = true;
    await load();
  }

  /** 时间线下一页；offset 等于已显示条数（与服务端同一筛选下的前缀长度一致）。 */
  async function loadMore() {
    if (loading.value || loadingMore.value || !hasMore.value) return;
    const seq = loadSeq;
    loadingMore.value = true;
    try {
      const items = await fetchPage(timeline.value.length);
      if (seq !== loadSeq) return;
      dropFromGroupOnly(new Set(items.map((item) => item.filename)));
      merge(items);
      exhausted.value = items.length < PAGE_SIZE;
    } catch (failure) {
      error.value = reason(failure, t("common.loadFailed"));
    } finally {
      if (seq === loadSeq) loadingMore.value = false;
    }
  }

  /** 期刊分组的下一页；已加载的该组条目（时间线前缀 ∩ 该组 + 之前的分组页）恰好是该组的前缀。 */
  async function loadGroup(key: string) {
    if (groupLoading.value.has(key)) return;
    const seq = loadSeq;
    groupLoading.value.add(key);
    try {
      const loaded = digests.value.filter((item) => item.journal_group_key === key).length;
      const items = await fetchPage(loaded, { journal_group_key: key }, GROUP_PAGE_SIZE);
      if (seq !== loadSeq) return;
      const inTimeline = new Set(timeline.value.map((item) => item.filename));
      const extra = items.filter((item) => !inTimeline.has(item.filename));
      if (extra.length) {
        groupOnly.value = new Set([...groupOnly.value, ...extra.map((item) => item.filename)]);
      }
      merge(items);
    } catch (failure) {
      error.value = reason(failure, t("common.loadFailed"));
    } finally {
      groupLoading.value.delete(key);
    }
  }

  /** 拉取 cursor 之后入库的文章；用户在顶部时直接插入，否则先放进 pending 等用户点提示。 */
  async function checkUpdates() {
    if (!cursor) return;
    const seq = loadSeq;
    try {
      let after = cursor;
      const found: Digest[] = [];
      for (let page = 0; page < 5; page += 1) {
        const params = new URLSearchParams({ after: String(after), limit: String(UPDATE_PAGE) });
        const src = sourceParam();
        if (src) params.set("source", src);
        const result = await api<DigestUpdates>(`/api/digests/updates?${params}`);
        if (seq !== loadSeq) return;
        found.push(...result.items);
        after = Math.max(after, result.cursor || after);
        if (result.items.length < UPDATE_PAGE) break;
      }
      cursor = after;
      const shown = new Set(timeline.value.map((item) => item.filename));
      const queued = new Set(pending.value.map((item) => item.filename));
      // updates 按 id 升序返回，反转后最新在前。
      const fresh = found
        .filter((item) => belongs(item) && !shown.has(item.filename) && !queued.has(item.filename))
        .reverse();
      if (!fresh.length) return;
      pending.value = [...fresh, ...pending.value];
      scheduleCounts();
      if (window.scrollY <= AUTO_APPLY_SCROLL_Y) applyPending();
    } catch {
      // 增量检查失败不影响已加载的内容，下次轮询再试。
    }
  }

  function applyPending() {
    const items = pending.value;
    if (!items.length) return;
    pending.value = [];
    dropFromGroupOnly(new Set(items.map((item) => item.filename)));
    merge(items);
  }

  /** 用户点"N 篇新文章"：插入后回到顶部。要等 DOM 更新后再滚动，否则浏览器的滚动锚定会抵消这次滚动。 */
  async function revealPending() {
    applyPending();
    await nextTick();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function clearToast() {
    window.clearTimeout(toastTimer);
    toast.value = null;
    deletedBatch = [];
  }

  /** duration 为 0 时不自动消失（用于进行中的批量操作）。 */
  function showToast(next: FeedToast, duration = next.action ? UNDO_MS : TOAST_MS) {
    window.clearTimeout(toastTimer);
    toast.value = next;
    if (duration > 0) toastTimer = window.setTimeout(clearToast, duration);
  }

  /** 新提示会顶掉上一条，删除撤销也随之失效。 */
  function replaceToast(next: FeedToast, duration?: number) {
    deletedBatch = [];
    showToast(next, duration);
  }

  function flash(message: string) {
    replaceToast({ message });
  }

  function reinsert(digest: Digest, index: number) {
    if (digests.value.some((item) => item.filename === digest.filename)) return;
    digests.value.splice(Math.min(index, digests.value.length), 0, digest);
    // 撤销期间可能插入过新文章，位置下标不再可靠；按时间重新排一次（稳定排序不影响同秒条目）。
    digests.value.sort(newestFirst);
  }

  /** 其它页面恢复的文章只在落在已加载范围内时插入，否则会打乱分页 offset。 */
  function withinLoadedRange(digest: Digest): boolean {
    const shown = timeline.value;
    return exhausted.value || !shown.length || digest.timestamp >= shown[shown.length - 1].timestamp;
  }

  const unsubscribe = onDigestSync((event) => {
    if (event.type === "restored") {
      const exists = digests.value.some((item) => item.filename === event.digest.filename);
      if (!exists && belongs(event.digest) && withinLoadedRange(event.digest)) {
        merge([{ ...event.digest }]);
        scheduleCounts();
      }
      return;
    }
    const index = digests.value.findIndex((item) => item.filename === event.filename);
    if (index < 0) return;
    if (event.type === "removed") {
      digests.value.splice(index, 1);
    } else {
      const item = digests.value[index];
      Object.assign(item, event.patch);
      if (!belongs(item)) digests.value.splice(index, 1);
    }
    scheduleCounts();
  });

  async function trigger() {
    try {
      await api(source === "rss" ? "/api/run/rss" : "/api/run/pdf", {
        method: "POST",
      });
      flash(source === "rss" ? t("feed.rssStarted") : t("feed.pdfStarted"));
      await poll();
    } catch (failure) {
      error.value = reason(failure, t("feed.startFailed"));
    }
  }

  async function poll() {
    try {
      const state = await api<ProgressResponse>("/api/progress");
      const current = state[source];
      const wasActive = Boolean(progress.value?.active);
      progress.value = current.active ? current : null;
      polls += 1;
      if ((wasActive && !current.active) || polls % UPDATE_EVERY_POLLS === 0) await checkUpdates();
    } catch {
      // A transient progress failure should not replace already loaded content.
    }
  }

  async function updateFlags(digest: Digest, patch: FlagPatch) {
    const previous = pickFlags(digest);
    const next = exclusiveFlags(patch);
    Object.assign(digest, next);
    // 不再属于当前列表（如在"全部"里标为不喜欢、在"收藏"里取消收藏）就立即移出。
    let removedAt = -1;
    if (!belongs(digest)) {
      removedAt = digests.value.findIndex((item) => item.filename === digest.filename);
      if (removedAt >= 0) digests.value.splice(removedAt, 1);
    }
    try {
      Object.assign(digest, await saveFlags(digest.filename, next));
    } catch (failure) {
      Object.assign(digest, previous);
      if (removedAt >= 0) reinsert(digest, removedAt);
      error.value = reason(failure, t("common.updateFailed"));
      return;
    }
    scheduleCounts();
    if (removedAt >= 0) {
      const keys = Object.keys(next) as Array<keyof DigestFlags>;
      const restore: FlagPatch = {};
      for (const key of keys) {
        if (key !== "is_read" && typeof previous[key] === "boolean") restore[key] = previous[key];
      }
      replaceToast({
        message: changedLabel(next),
        actionLabel: t("common.undo"),
        action: () => void undoFlags(digest, removedAt, restore),
      });
    }
  }

  async function undoFlags(digest: Digest, index: number, restore: FlagPatch) {
    clearToast();
    Object.assign(digest, restore);
    if (belongs(digest)) reinsert(digest, index);
    try {
      Object.assign(digest, await saveFlags(digest.filename, restore));
      scheduleCounts();
    } catch (failure) {
      error.value = reason(failure, t("common.undoFailed"));
      await load();
    }
  }

  /**
   * 打开文章。queue 是用户当时看到的列表（分组/筛选后的顺序），详情页据此提供上一篇/下一篇；
   * 不传时用时间线。
   */
  function open(digest: Digest, queue?: readonly Digest[]) {
    const origin = router.currentRoute?.value?.fullPath || "";
    setReadingQueue(origin, queue ?? timeline.value);
    // 已读状态在后台更新，不阻塞跳转。
    if (!digest.is_read) void updateFlags(digest, { is_read: true });
    void router.push(`/digest/${encodeURIComponent(digest.filename)}`);
  }

  async function remove(digest: Digest) {
    const index = digests.value.findIndex((item) => item.filename === digest.filename);
    if (index < 0) return;
    digests.value.splice(index, 1);
    try {
      await api(`/api/digests/${encodeURIComponent(digest.filename)}`, {
        method: "DELETE",
      });
    } catch (failure) {
      reinsert(digest, index);
      error.value = reason(failure, t("common.deleteFailed"));
      return;
    }
    publishDigestSync({ type: "removed", filename: digest.filename });
    scheduleCounts();
    deletedBatch.push({ digest, index });
    const count = deletedBatch.length;
    showToast({
      message: count > 1 ? t("common.deletedMany", { n: count }) : t("common.deleted"),
      actionLabel: t("common.undo"),
      action: () => void undoDelete(),
    });
  }

  async function undoDelete() {
    const batch = deletedBatch;
    clearToast();
    // 倒序插回：每条记录的位置都是相对它被删时的列表，倒序可还原原始顺序。
    for (const { digest, index } of [...batch].reverse()) reinsert(digest, index);
    const results = await Promise.allSettled(
      batch.map(({ digest }) =>
        api(`/api/digests/${encodeURIComponent(digest.filename)}/restore`, {
          method: "POST",
        }),
      ),
    );
    batch.forEach(({ digest }, i) => {
      if (results[i].status === "fulfilled") publishDigestSync({ type: "restored", digest });
    });
    scheduleCounts();
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) {
      error.value = t("feed.undoPartialFailed", { n: failed });
      await load();
      return;
    }
    flash(batch.length > 1 ? t("common.restoredMany", { n: batch.length }) : t("common.undoneDelete"));
  }

  async function setRead(targets: Digest[], value: boolean): Promise<Digest[]> {
    for (const digest of targets) digest.is_read = value;
    const failed = new Set<Digest>();
    let finished = 0;
    await runPool(targets, BULK_CONCURRENCY, async (digest) => {
      try {
        await saveFlags(digest.filename, { is_read: value });
      } catch {
        digest.is_read = !value;
        failed.add(digest);
      }
      finished += 1;
      // 只覆盖进度提示，不顶掉期间出现的撤销提示（如删除）。
      if (targets.length > BULK_CONCURRENCY && !toast.value?.action) {
        toast.value = { message: t("feed.updating", { done: finished, total: targets.length }) };
      }
    });
    if (failed.size) error.value = t("feed.updatePartialFailed", { n: failed.size });
    scheduleCounts();
    return targets.filter((digest) => !failed.has(digest));
  }

  async function markAllRead() {
    const targets = digests.value.filter((digest) => !digest.is_read);
    if (!targets.length) {
      flash(t("feed.allRead"));
      return;
    }
    replaceToast({ message: t("feed.markingRead", { n: targets.length }) }, 0);
    const done = await setRead(targets, true);
    if (!done.length) {
      clearToast();
      return;
    }
    replaceToast({
      message: t("feed.markedRead", { n: done.length }),
      actionLabel: t("common.undo"),
      action: () => void undoMarkAllRead(done),
    });
  }

  async function undoMarkAllRead(targets: Digest[]) {
    clearToast();
    const done = await setRead(targets, false);
    if (done.length) flash(t("feed.restoredUnread", { n: done.length }));
    else clearToast();
  }

  if (options.filter) watch(options.filter, () => void load(true));
  if (options.grouped) {
    watch(options.grouped, (grouped) => {
      if (grouped && started) void refreshCounts();
    });
  }

  function resume() {
    if (active) return;
    active = true;
    void poll();
    // 标签页在后台时暂停轮询，回到前台立即补一次。
    stopPolling = visibleInterval(() => void poll(), POLL_MS);
  }

  function pause() {
    active = false;
    stopPolling?.();
    stopPolling = null;
  }

  function start() {
    started = true;
    void load(true);
    resume();
  }

  // 列表页被 KeepAlive 缓存：离开时暂停轮询，回来时不重新加载（保留滚动位置），
  // 只刷新计数并增量检查新文章。等滚动位置恢复后再检查，避免把新文章插到用户当前位置上方。
  onActivated(() => {
    if (!started || active) return;
    resume();
    scheduleCounts();
    window.setTimeout(() => void checkUpdates(), 400);
  });
  onDeactivated(pause);
  onBeforeUnmount(() => {
    pause();
    window.clearTimeout(toastTimer);
    window.clearTimeout(countsTimer);
    unsubscribe();
  });

  return {
    digests,
    timeline,
    journals,
    total,
    unread,
    hasMore,
    pending,
    loading,
    loadingMore,
    groupLoading,
    refreshing,
    error,
    toast,
    progress,
    load,
    loadMore,
    loadGroup,
    applyPending,
    revealPending,
    checkUpdates,
    refresh,
    trigger,
    open,
    updateFlags,
    remove,
    markAllRead,
    flash,
    showToast,
    start,
  };
}
