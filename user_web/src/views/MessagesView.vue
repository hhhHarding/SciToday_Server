<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import DigestCard from "../components/DigestCard.vue";
import LoadMore from "../components/LoadMore.vue";
import PageState from "../components/PageState.vue";
import { useDigestFeed, type FeedFilter } from "../composables/useDigestFeed";
import { useDigestSearch } from "../composables/useDigestSearch";
import { useSessionStore } from "../stores/session";
import type { Digest } from "../types";
import { journalName, preferenceKey } from "../utils";

interface GroupView {
  key: string;
  title: string;
  total: number;
  unread: number;
  items: Digest[];
}

const session = useSessionStore();
const route = useRoute();
const router = useRouter();
const tenant = session.principal?.tenant_id || "unknown";
const filter = ref<FeedFilter>("all");
const grouped = ref(localStorage.getItem(preferenceKey(tenant, "group-journal")) !== "false");
const feed = useDigestFeed("rss", { filter, grouped });
const search = useDigestSearch();
const collapsed = ref<Set<string>>(
  new Set(JSON.parse(localStorage.getItem(preferenceKey(tenant, "collapsed-journal-keys")) || "[]")),
);
const menu = ref<HTMLDetailsElement | null>(null);
const searchInput = ref("");
/** 当前生效的搜索词（来自地址栏 ?q=），只在本页处于前台时更新，缓存期间保持不变。 */
const activeQuery = ref("");

const filters: Array<{ value: FeedFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "interested", label: "★ 感兴趣" },
  { value: "favorite", label: "⚑ 收藏" },
  { value: "disliked", label: "⊘ 不喜欢" },
];
const emptyTexts: Record<FeedFilter, [string, string]> = {
  all: ["暂无订阅文章", "点击“获取最新”开始抓取订阅内容"],
  interested: ["还没有感兴趣的文章", "在文章卡片上点“★ 感兴趣”即可收进这里"],
  favorite: ["还没有收藏", "在文章卡片上点“⚐ 收藏”，之后可以在这里找到（含 PDF 总结）"],
  disliked: ["没有标为不喜欢的文章", "标为不喜欢的文章会从订阅列表隐藏，可以在这里找回"],
};
const empty = computed(() => emptyTexts[filter.value]);
/** "全部"按期刊分组时用服务端 journal-stats（真实篇数，展开时分页加载）；其它筛选在已加载条目里分组。 */
const serverGroups = computed(() => grouped.value && filter.value === "all");

const subtitle = computed(() => {
  const mode = filter.value === "all" ? (grouped.value ? "按期刊分组" : "按时间排序") : filters.find((item) => item.value === filter.value)?.label;
  const total = feed.total.value;
  if (total == null) return `${mode} · 已加载 ${feed.timeline.value.length} 篇`;
  const unread = feed.unread.value ? ` · ${feed.unread.value} 篇未读` : "";
  return `${mode} · 共 ${total} 篇${unread}`;
});

function groupKey(digest: Digest): string {
  return digest.journal_group_key || journalName(digest);
}

function unreadCount(items: Digest[]): number {
  return items.filter((item) => !item.is_read).length;
}

const groups = computed<GroupView[]>(() => {
  const source = serverGroups.value ? feed.digests.value : feed.timeline.value;
  const byKey = new Map<string, Digest[]>();
  for (const digest of source) {
    const key = groupKey(digest);
    const items = byKey.get(key);
    if (items) items.push(digest);
    else byKey.set(key, [digest]);
  }
  if (!serverGroups.value || !feed.journals.value.length) {
    return Array.from(byKey, ([key, items]) => ({
      key,
      title: journalName(items[0]),
      total: items.length,
      unread: unreadCount(items),
      items,
    }));
  }
  const result: GroupView[] = [];
  // 统计刷新前新到的期刊：放在最前面（它们最新）。
  for (const [key, items] of byKey) {
    if (!feed.journals.value.some((stat) => stat.key === key)) {
      result.push({ key, title: journalName(items[0]), total: items.length, unread: unreadCount(items), items });
    }
  }
  for (const stat of feed.journals.value) {
    const items = byKey.get(stat.key) || [];
    const total = Math.max(stat.total, items.length);
    result.push({ key: stat.key, title: stat.title, total, unread: Math.max(0, stat.total - stat.read), items });
  }
  return result;
});

function isOpen(group: GroupView): boolean {
  return !collapsed.value.has(group.key) && group.items.length > 0;
}

function saveCollapsed() {
  localStorage.setItem(
    preferenceKey(tenant, "collapsed-journal-keys"),
    JSON.stringify(Array.from(collapsed.value)),
  );
}
function toggleGrouping() {
  grouped.value = !grouped.value;
  localStorage.setItem(preferenceKey(tenant, "group-journal"), String(grouped.value));
}
function toggleGroup(group: GroupView) {
  const next = new Set(collapsed.value);
  if (isOpen(group)) {
    next.add(group.key);
  } else {
    next.delete(group.key);
    // 还没有加载过的分组：展开时拉第一页。
    if (!group.items.length && serverGroups.value) void feed.loadGroup(group.key);
  }
  collapsed.value = next;
  saveCollapsed();
}
function setAllCollapsed(collapse: boolean) {
  collapsed.value = collapse ? new Set(groups.value.map((group) => group.key)) : new Set();
  saveCollapsed();
}
function runMenu(action: () => unknown) {
  if (menu.value) menu.value.open = false;
  void action();
}
function closeMenuOnOutside(event: PointerEvent) {
  if (menu.value?.open && !menu.value.contains(event.target as Node)) menu.value.open = false;
}


// ---- 搜索：搜索词放在地址栏 ?q=，从文章返回或刷新页面后结果仍在。
watch(
  () => (route.name === "messages" ? String(route.query.q || "") : null),
  (q) => {
    if (q === null || q === activeQuery.value) return;
    activeQuery.value = q;
    searchInput.value = q;
    if (q) void search.run(q);
    else search.clear();
  },
  { immediate: true },
);

function submitSearch() {
  const q = searchInput.value.trim();
  if (q === activeQuery.value) {
    if (q) void search.run(q);
    return;
  }
  void router.replace({ name: "messages", query: q ? { q } : {} });
}

function clearSearch() {
  searchInput.value = "";
  void router.replace({ name: "messages", query: {} });
}

const searchSummary = computed(() => {
  if (search.loading.value) return "正在搜索…";
  const count = search.items.value.length;
  if (search.aiRanked.value) return `AI 精排后保留 ${count} 篇（候选 ${search.candidateCount.value} 篇）`;
  return count ? `关键词匹配 ${count} 篇` : "";
});

async function removeSearchResult(digest: Digest) {
  try {
    const undo = await search.remove(digest);
    feed.showToast({
      message: "已删除",
      actionLabel: "撤销",
      action: () => {
        feed.showToast({ message: "正在恢复…" });
        undo().then(
          () => feed.flash("已撤销删除"),
          (failure: unknown) => {
            feed.error.value = failure instanceof Error ? failure.message : "撤销失败";
          },
        );
      },
    });
  } catch (failure) {
    feed.error.value = failure instanceof Error ? failure.message : "删除失败";
  }
}

onMounted(() => {
  feed.start();
  document.addEventListener("pointerdown", closeMenuOnOutside);
});
onBeforeUnmount(() => document.removeEventListener("pointerdown", closeMenuOnOutside));
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div><h1>订阅</h1><p>{{ activeQuery ? `搜索：${activeQuery}` : subtitle }}</p></div>
      <div class="header-actions">
        <button type="button" @click="feed.refresh">刷新</button>
        <button class="primary" type="button" @click="feed.trigger">获取最新</button>
        <details ref="menu" class="menu">
          <summary aria-label="更多操作">•••</summary>
          <div>
            <button type="button" @click="runMenu(toggleGrouping)">{{ grouped ? "取消期刊分组" : "按期刊分组" }}</button>
            <button v-if="grouped" type="button" @click="runMenu(() => setAllCollapsed(true))">折叠全部分组</button>
            <button v-if="grouped" type="button" @click="runMenu(() => setAllCollapsed(false))">展开全部分组</button>
            <button type="button" @click="runMenu(feed.markAllRead)">已加载的全部标为已读</button>
          </div>
        </details>
      </div>
    </header>

    <form class="search-bar" role="search" @submit.prevent="submitSearch">
      <input
        v-model="searchInput"
        type="search"
        enterkeyhint="search"
        placeholder="搜索标题、关键词、摘要"
        aria-label="搜索订阅文章"
      />
      <button class="primary" type="submit" :disabled="!searchInput.trim()">搜索</button>
      <button v-if="activeQuery" type="button" @click="clearSearch">返回列表</button>
    </form>

    <PageState
      :error="activeQuery ? search.error.value || feed.error.value : feed.error.value"
      :toast="feed.toast.value"
      :progress="feed.progress.value"
      :pending-count="activeQuery ? 0 : feed.pending.value.length"
      progress-label="RSS 抓取中"
      @apply-pending="feed.revealPending"
    />

    <section v-if="activeQuery" class="search-results" aria-label="搜索结果">
      <div class="search-summary">
        <span>{{ searchSummary }}</span>
        <button
          v-if="search.items.value.length && !search.aiRanked.value"
          type="button"
          :disabled="search.ranking.value || search.loading.value"
          title="用 AI 按与搜索词的相关度重新排序，并去掉不相关的结果"
          @click="search.aiRank"
        >{{ search.ranking.value ? "AI 精排中…" : "AI 精排" }}</button>
      </div>
      <div v-if="search.loading.value" class="skeleton-list"><div v-for="i in 3" :key="i" class="skeleton-card"></div></div>
      <div v-else-if="!search.items.value.length && !search.error.value" class="empty-state">
        <strong>没有找到相关文章</strong>
        <span>换个关键词试试；搜索范围是订阅文章（不含已标为不喜欢的）</span>
      </div>
      <div v-else class="digest-list">
        <DigestCard
          v-for="digest in search.items.value"
          :key="digest.filename"
          :digest="digest"
          @open="feed.open"
          @flags="search.updateFlags"
          @remove="removeSearchResult"
        />
      </div>
    </section>

    <template v-else>
      <div class="segmented" role="group" aria-label="订阅筛选">
        <button
          v-for="item in filters"
          :key="item.value"
          :class="{ active: filter === item.value }"
          :aria-pressed="filter === item.value"
          type="button"
          @click="filter = item.value"
        >{{ item.label }}</button>
      </div>
      <div v-if="feed.loading.value" class="skeleton-list"><div v-for="i in 5" :key="i" class="skeleton-card"></div></div>
      <div v-else-if="!feed.timeline.value.length && !groups.length" class="empty-state"><strong>{{ empty[0] }}</strong><span>{{ empty[1] }}</span></div>
      <div v-else-if="grouped" class="group-list">
        <section v-for="group in groups" :key="group.key" class="digest-group">
          <button class="group-header" type="button" :aria-expanded="isOpen(group)" @click="toggleGroup(group)">
            <span>{{ group.title }}</span>
            <small>{{ group.unread ? `${group.unread} 未读 · ` : "" }}{{ group.total }} 篇</small>
            <span>{{ feed.groupLoading.value.has(group.key) ? "…" : isOpen(group) ? "▾" : "▸" }}</span>
          </button>
          <div v-if="isOpen(group)" class="digest-list">
            <DigestCard
              v-for="digest in group.items"
              :key="digest.filename"
              :digest="digest"
              @open="feed.open"
              @flags="feed.updateFlags"
              @remove="feed.remove"
            />
            <button
              v-if="serverGroups && group.items.length < group.total"
              class="group-more"
              type="button"
              :disabled="feed.groupLoading.value.has(group.key)"
              @click="feed.loadGroup(group.key)"
            >{{ feed.groupLoading.value.has(group.key) ? "加载中…" : `再加载一些（还有 ${group.total - group.items.length} 篇）` }}</button>
          </div>
        </section>
        <LoadMore
          v-if="!serverGroups"
          :loading="feed.loadingMore.value"
          :has-more="feed.hasMore.value"
          :shown="feed.timeline.value.length"
          :total="feed.total.value"
          @more="feed.loadMore"
        />
      </div>
      <template v-else>
        <div class="digest-list">
          <DigestCard
            v-for="digest in feed.timeline.value"
            :key="digest.filename"
            :digest="digest"
            @open="feed.open"
            @flags="feed.updateFlags"
            @remove="feed.remove"
          />
        </div>
        <LoadMore
          :loading="feed.loadingMore.value"
          :has-more="feed.hasMore.value"
          :shown="feed.timeline.value.length"
          :total="feed.total.value"
          @more="feed.loadMore"
        />
      </template>
    </template>
  </section>
</template>
