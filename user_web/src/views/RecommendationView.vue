<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import DigestCard from "../components/DigestCard.vue";
import InterestProfileCard from "../components/InterestProfileCard.vue";
import LoadMore from "../components/LoadMore.vue";
import PageState from "../components/PageState.vue";
import { useDigestFeed, type FeedFilter } from "../composables/useDigestFeed";
import { t, type MessageKey } from "../i18n";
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
const hints: Record<Filter, MessageKey> = {
  all: "recommend.hintAll",
  ai: "recommend.hintAi",
  explore: "recommend.hintExplore",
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
      <div><h1>{{ t("recommend.title") }}</h1><p>{{ t("recommend.subtitle", { hint: t(hints[filter]), n: visible.length }) }}</p></div>
      <button type="button" @click="feed.refresh">{{ t("common.refresh") }}</button>
    </header>
    <InterestProfileCard :storage-key="preferenceKey(tenant, 'profile-card')" />
    <div class="segmented" role="group" :aria-label="t('recommend.filterAria')">
      <button :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" type="button" @click="setFilter('all')">{{ t("recommend.filterAll") }}</button>
      <button :class="{ active: filter === 'ai' }" :aria-pressed="filter === 'ai'" type="button" @click="setFilter('ai')">{{ t("recommend.filterAi") }}</button>
      <button :class="{ active: filter === 'explore' }" :aria-pressed="filter === 'explore'" type="button" @click="setFilter('explore')">{{ t("recommend.filterExplore") }}</button>
    </div>
    <PageState
      :error="feed.error.value"
      :toast="feed.toast.value"
      :progress="feed.progress.value"
      :pending-count="feed.pending.value.length"
      :progress-label="t('feed.rssProgress')"
      @apply-pending="feed.revealPending"
    />
    <div v-if="feed.loading.value" class="skeleton-list"><div v-for="i in 5" :key="i" class="skeleton-card"></div></div>
    <div v-else-if="!visible.length && !feed.hasMore.value" class="empty-state">
      <strong>{{ filter === "all" ? t("recommend.emptyAll") : t("recommend.emptyType") }}</strong>
      <span>{{ t("recommend.emptyHint") }}</span>
    </div>
    <template v-else>
      <div class="digest-list">
        <DigestCard
          v-for="digest in visible"
          :key="digest.filename"
          :digest="digest"
          show-scores
          @open="(item) => feed.open(item, visible)"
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
