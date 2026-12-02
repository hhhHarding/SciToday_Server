import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../api";
import { onDigestSync } from "../digestSync";
import type { DigestStats } from "../types";
import { visibleInterval } from "../visibility";

/** 导航栏未读数：订阅（不含"不喜欢"）与 PDF。null 表示还没取到。 */
export const unreadCounts = ref<{ rss: number | null; pdf: number | null }>({ rss: null, pdf: null });

const REFRESH_MS = 60_000;
const SYNC_DELAY_MS = 1500;

function unreadOf(stats: DigestStats | null): number | null {
  return stats && typeof stats.total === "number" ? Math.max(0, stats.total - (stats.read || 0)) : null;
}

export async function refreshUnreadCounts(): Promise<void> {
  const [rss, pdf] = await Promise.all([
    api<DigestStats>("/api/digests/stats?source=rss&exclude_disliked=1").catch(() => null),
    api<DigestStats>("/api/digests/stats?source=pdf").catch(() => null),
  ]);
  unreadCounts.value = {
    rss: unreadOf(rss) ?? unreadCounts.value.rss,
    pdf: unreadOf(pdf) ?? unreadCounts.value.pdf,
  };
}

/** 在外框组件里调用：挂载时取一次，之后每分钟（仅页面可见时）和标记变化后刷新。 */
export function useUnreadCounts() {
  let syncTimer = 0;
  let stop: (() => void) | null = null;
  const scheduleRefresh = () => {
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(() => void refreshUnreadCounts(), SYNC_DELAY_MS);
  };
  const unsubscribe = onDigestSync(scheduleRefresh);
  onMounted(() => {
    void refreshUnreadCounts();
    stop = visibleInterval(() => void refreshUnreadCounts(), REFRESH_MS);
  });
  onBeforeUnmount(() => {
    stop?.();
    unsubscribe();
    window.clearTimeout(syncTimer);
  });
  return { unreadCounts, scheduleRefresh };
}

export function badgeText(count: number | null): string {
  if (!count) return "";
  return count > 99 ? "99+" : String(count);
}
