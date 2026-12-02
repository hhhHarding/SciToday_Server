<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import DigestCard from "../components/DigestCard.vue";
import InterestProfileCard from "../components/InterestProfileCard.vue";
import LoadMore from "../components/LoadMore.vue";
import PageState from "../components/PageState.vue";
import { useDigestFeed, type FeedFilter } from "../composables/useDigestFeed";
import { useSessionStore } from "../stores/session";
import { preferenceKey } from "../utils";

type Filter = "all" | "ai" | "explore";
const session = useSessionStore();
// 推荐页同样隐藏"不喜欢"的文章；找回入口在订阅页的"不喜欢"筛选。
const feed = useDigestFeed("rss", { recommendation: "any", filter: ref<FeedFilter>("all") });
const tenant = session.principal?.tenant_id || "unknown";
const saved = localStorage.getItem(preferenceKey(tenant, "recommendation-filter"));
const filter = ref<Filter>(saved === "ai" || saved === "explore" ? saved : "all");
const visible = computed(() =>
  filter.value === "all"
    ? feed.timeline.value
    : feed.timeline.value.filter((item) => item.recommendation_type === filter.value),
);
const hints: Record<Filter, string> = {
  all: "按兴趣画像打分后挑出的文章",
  ai: "与你的兴趣画像高度相关",
  explore: "与已有兴趣相邻的新方向，帮你拓宽视野",
};
function setFilter(value: Filter) {
  filter.value = value;
  localStorage.setItem(preferenceKey(tenant, "recommendation-filter"), value);
}
onMounted(feed.start);
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div><h1>推荐</h1><p>{{ hints[filter] }} · {{ visible.length }} 篇</p></div>
      <button type="button" @click="feed.refresh">刷新</button>
    </header>
    <InterestProfileCard :storage-key="preferenceKey(tenant, 'profile-card')" />
    <div class="segmented" role="group" aria-label="推荐筛选">
      <button :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" type="button" @click="setFilter('all')">全部</button>
      <button :class="{ active: filter === 'ai' }" :aria-pressed="filter === 'ai'" type="button" @click="setFilter('ai')">AI推荐</button>
      <button :class="{ active: filter === 'explore' }" :aria-pressed="filter === 'explore'" type="button" @click="setFilter('explore')">AI探索</button>
    </div>
    <PageState
      :error="feed.error.value"
      :toast="feed.toast.value"
      :progress="feed.progress.value"
      :pending-count="feed.pending.value.length"
      progress-label="RSS 抓取中"
      @apply-pending="feed.revealPending"
    />
    <div v-if="feed.loading.value" class="skeleton-list"><div v-for="i in 5" :key="i" class="skeleton-card"></div></div>
    <div v-else-if="!visible.length && !feed.hasMore.value" class="empty-state">
      <strong>{{ filter === "all" ? "推荐尚未生成" : "暂无该类推荐" }}</strong>
      <span>积累新的感兴趣文章后，系统会逐步生成个性化推荐</span>
    </div>
    <template v-else>
      <div class="digest-list">
        <DigestCard
          v-for="digest in visible"
          :key="digest.filename"
          :digest="digest"
          show-scores
          @open="feed.open"
          @flags="feed.updateFlags"
          @remove="feed.remove"
        />
      </div>
      <LoadMore
        :loading="feed.loadingMore.value"
        :has-more="feed.hasMore.value"
        :shown="feed.timeline.value.length"
        @more="feed.loadMore"
      />
    </template>
  </section>
</template>
