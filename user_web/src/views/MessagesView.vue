<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import DigestCard from "../components/DigestCard.vue";
import LoadMore from "../components/LoadMore.vue";
import PageState from "../components/PageState.vue";
import { useDigestFeed, type FeedFilter } from "../composables/useDigestFeed";
import { useDigestSearch } from "../composables/useDigestSearch";
import { t, type MessageKey } from "../i18n";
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

const filters: Array<{ value: FeedFilter; label: MessageKey }> = [
  { value: "all", label: "messages.filterAll" },
  { value: "interested", label: "messages.filterInterested" },
  { value: "favorite", label: "messages.filterFavorite" },
  { value: "disliked", label: "messages.filterDisliked" },
];
const emptyTexts: Record<FeedFilter, [MessageKey, MessageKey]> = {
  all: ["messages.emptyAll", "messages.emptyAllHint"],
  interested: ["messages.emptyInterested", "messages.emptyInterestedHint"],
  favorite: ["messages.emptyFavorite", "messages.emptyFavoriteHint"],
  disliked: ["messages.emptyDisliked", "messages.emptyDislikedHint"],
};
const empty = computed(() => emptyTexts[filter.value].map((key) => t(key)));
/** "全部"按期刊分组时用服务端 journal-stats（真实篇数，展开时分页加载）；其它筛选在已加载条目里分组。 */
const serverGroups = computed(() => grouped.value && filter.value === "all");

const subtitle = computed(() => {
  const label = filters.find((item) => item.value === filter.value)?.label;
  const mode = filter.value === "all"
    ? t(grouped.value ? "messages.modeGrouped" : "messages.modeTimeline")
    : label ? t(label) : "";
  const total = feed.total.value;
  if (total == null) return t("messages.loaded", { mode, n: feed.timeline.value.length });
  const unread = feed.unread.value ? t("messages.unreadSuffix", { n: feed.unread.value }) : "";
  return t("messages.total", { mode, n: total }) + unread;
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
    // 后端对没有期刊名的分组返回固定中文标题，这里换成当前语言的文案。
    const title = !stat.key || stat.title === "未标注期刊" ? t("common.unknownJournal") : stat.title;
    result.push({ key: stat.key, title, total, unread: Math.max(0, stat.total - stat.read), items });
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
  if (search.loading.value) return t("messages.searching");
  const count = search.items.value.length;
  if (search.aiRanked.value) return t("messages.aiRanked", { n: count, c: search.candidateCount.value });
  return count ? t("messages.keywordHits", { n: count }) : "";
});

async function removeSearchResult(digest: Digest) {
  try {
    const undo = await search.remove(digest);
    feed.showToast({
      message: t("common.deleted"),
      actionLabel: t("common.undo"),
      action: () => {
        feed.showToast({ message: t("common.restoring") });
        undo().then(
          () => feed.flash(t("common.undoneDelete")),
          (failure: unknown) => {
            feed.error.value = failure instanceof Error ? failure.message : t("common.undoFailed");
          },
        );
      },
    });
  } catch (failure) {
    feed.error.value = failure instanceof Error ? failure.message : t("common.deleteFailed");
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
      <div><h1>{{ t("messages.title") }}</h1><p>{{ activeQuery ? t("messages.searchActive", { q: activeQuery }) : subtitle }}</p></div>
      <div class="header-actions">
        <button type="button" @click="feed.refresh">{{ t("common.refresh") }}</button>
        <button class="primary" type="button" @click="feed.trigger">{{ t("messages.fetch") }}</button>
        <details ref="menu" class="menu">
          <summary :aria-label="t('messages.more')" :title="t('messages.more')">•••</summary>
          <div>
            <button type="button" @click="runMenu(toggleGrouping)">{{ grouped ? t("messages.ungroup") : t("messages.group") }}</button>
            <button v-if="grouped" type="button" @click="runMenu(() => setAllCollapsed(true))">{{ t("messages.collapseAll") }}</button>
            <button v-if="grouped" type="button" @click="runMenu(() => setAllCollapsed(false))">{{ t("messages.expandAll") }}</button>
            <button type="button" @click="runMenu(feed.markAllRead)">{{ t("messages.markAllRead") }}</button>
          </div>
        </details>
      </div>
    </header>

    <form class="search-bar" role="search" @submit.prevent="submitSearch">
      <input
        v-model="searchInput"
        type="search"
        enterkeyhint="search"
        :placeholder="`${t('messages.searchPlaceholder')}  /`"
        :aria-label="t('messages.searchAria')"
      />
      <button class="primary" type="submit" :disabled="!searchInput.trim()">{{ t("messages.search") }}</button>
      <button v-if="activeQuery" type="button" @click="clearSearch">{{ t("messages.backToList") }}</button>
    </form>

    <PageState
      :error="activeQuery ? search.error.value || feed.error.value : feed.error.value"
      :toast="feed.toast.value"
      :progress="feed.progress.value"
      :pending-count="activeQuery ? 0 : feed.pending.value.length"
      :progress-label="t('feed.rssProgress')"
      @apply-pending="feed.revealPending"
    />

    <section v-if="activeQuery" class="search-results" :aria-label="t('messages.resultsAria')">
      <div class="search-summary">
        <span>{{ searchSummary }}</span>
        <button
          v-if="search.items.value.length && !search.aiRanked.value"
          type="button"
          :disabled="search.ranking.value || search.loading.value"
          :title="t('messages.aiRankHint')"
          @click="search.aiRank"
        >{{ search.ranking.value ? t("messages.aiRanking") : t("messages.aiRank") }}</button>
      </div>
      <div v-if="search.loading.value" class="skeleton-list"><div v-for="i in 3" :key="i" class="skeleton-card"></div></div>
      <div v-else-if="!search.items.value.length && !search.error.value" class="empty-state">
        <strong>{{ t("messages.noResults") }}</strong>
        <span>{{ t("messages.noResultsHint") }}</span>
      </div>
      <div v-else class="digest-list">
        <DigestCard
          v-for="digest in search.items.value"
          :key="digest.filename"
          :digest="digest"
          @open="(digest) => feed.open(digest, search.items.value)"
          @flags="search.updateFlags"
          @remove="removeSearchResult"
        />
      </div>
    </section>

    <template v-else>
      <div class="segmented" role="group" :aria-label="t('messages.filterAria')">
        <button
          v-for="item in filters"
          :key="item.value"
          :class="{ active: filter === item.value }"
          :aria-pressed="filter === item.value"
          type="button"
          @click="filter = item.value"
        >{{ t(item.label) }}</button>
      </div>
      <div v-if="feed.loading.value" class="skeleton-list"><div v-for="i in 5" :key="i" class="skeleton-card"></div></div>
      <div v-else-if="!feed.timeline.value.length && !groups.length" class="empty-state"><strong>{{ empty[0] }}</strong><span>{{ empty[1] }}</span></div>
      <div v-else-if="grouped" class="group-list">
        <section v-for="group in groups" :key="group.key" class="digest-group">
          <button class="group-header" type="button" :aria-expanded="isOpen(group)" @click="toggleGroup(group)">
            <span>{{ group.title }}</span>
            <small>{{ group.unread ? t("messages.groupUnread", { n: group.unread }) : "" }}{{ t("common.articles", { n: group.total }) }}</small>
            <span>{{ feed.groupLoading.value.has(group.key) ? "…" : isOpen(group) ? "▾" : "▸" }}</span>
          </button>
          <div v-if="isOpen(group)" class="digest-list">
            <DigestCard
              v-for="digest in group.items"
              :key="digest.filename"
              :digest="digest"
              @open="(item) => feed.open(item, group.items)"
              @flags="feed.updateFlags"
              @remove="feed.remove"
            />
            <button
              v-if="serverGroups && group.items.length < group.total"
              class="group-more"
              type="button"
              :disabled="feed.groupLoading.value.has(group.key)"
              @click="feed.loadGroup(group.key)"
            >{{ feed.groupLoading.value.has(group.key) ? t("more.loading") : t("messages.groupMore", { n: group.total - group.items.length }) }}</button>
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
