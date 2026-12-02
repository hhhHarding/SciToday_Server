<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { t, type MessageKey } from "../i18n";
import { moveCardFocus, openFocusedCard, shortcutHelpOpen, shortcutKey, triggerCardAction } from "../shortcuts";
import { badgeText, useUnreadCounts } from "../composables/useUnreadCounts";
import { useSessionStore } from "../stores/session";
import PreferenceToggles from "./PreferenceToggles.vue";
import ShortcutHelp from "./ShortcutHelp.vue";

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const { unreadCounts } = useUnreadCounts();

const items: Array<{ to: string; label: MessageKey; icon: string; unread?: "rss" | "pdf" }> = [
  { to: "/messages", label: "nav.messages", icon: "✉", unread: "rss" },
  { to: "/recommendation", label: "nav.recommendation", icon: "★" },
  { to: "/reading", label: "nav.pdf", icon: "▤", unread: "pdf" },
  { to: "/settings", label: "nav.settings", icon: "⚙" },
];
const detail = computed(() => route.name === "digest");

function badge(item: (typeof items)[number]): string {
  return item.unread ? badgeText(unreadCounts.value[item.unread]) : "";
}

const LIST_ACTIONS: Record<string, string> = { i: "interested", f: "favorite", d: "disliked", m: "read" };

function onKeydown(event: KeyboardEvent) {
  const key = shortcutKey(event);
  if (!key || shortcutHelpOpen.value) return;
  if (key === "?") {
    shortcutHelpOpen.value = true;
    event.preventDefault();
    return;
  }
  if (/^[1-4]$/.test(key)) {
    void router.push(items[Number(key) - 1].to);
    event.preventDefault();
    return;
  }
  // 文章页的快捷键由 DigestDetailView 自己处理。
  if (detail.value) return;
  if (key === "j" || key === "k") {
    moveCardFocus(key === "j" ? 1 : -1);
    event.preventDefault();
  } else if (key === "o") {
    if (openFocusedCard()) event.preventDefault();
  } else if (LIST_ACTIONS[key]) {
    if (triggerCardAction(LIST_ACTIONS[key])) event.preventDefault();
  } else if (key === "/") {
    const search = document.querySelector<HTMLInputElement>(".search-bar input");
    if (search) {
      search.focus();
      search.select();
      event.preventDefault();
    }
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="app-frame">
    <aside v-if="!detail" class="desktop-rail">
      <div class="brand"><strong>Sci</strong><span>Today</span></div>
      <div class="tenant-name">{{ session.principal?.display_name }}</div>
      <nav :aria-label="t('nav.main')">
        <RouterLink v-for="item in items" :key="item.to" :to="item.to">
          <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
          <span class="nav-label">{{ t(item.label) }}</span>
          <span
            v-if="badge(item)"
            class="nav-badge"
            :title="t('nav.unread', { n: unreadCounts[item.unread!] ?? 0 })"
          >{{ badge(item) }}</span>
        </RouterLink>
      </nav>
      <div class="rail-footer">
        <PreferenceToggles compact />
        <button type="button" class="rail-shortcuts" :title="t('nav.shortcuts')" @click="shortcutHelpOpen = true">
          <kbd>?</kbd><span>{{ t("nav.shortcuts") }}</span>
        </button>
      </div>
    </aside>
    <main class="app-content" :class="{ 'detail-content': detail }">
      <!-- 列表页保持存活：从文章返回时不重新加载，滚动位置由 scrollMemory 还原。 -->
      <RouterView v-slot="{ Component, route: current }">
        <KeepAlive :max="4">
          <component :is="Component" v-if="current.meta.keepAlive" :key="String(current.name)" />
        </KeepAlive>
        <component :is="Component" v-if="!current.meta.keepAlive" :key="current.fullPath" />
      </RouterView>
    </main>
    <nav v-if="!detail" class="mobile-nav" :aria-label="t('nav.main')">
      <RouterLink v-for="item in items" :key="item.to" :to="item.to">
        <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
        <span>{{ t(item.label) }}</span>
        <span v-if="badge(item)" class="nav-badge">{{ badge(item) }}</span>
      </RouterLink>
    </nav>
    <ShortcutHelp />
  </div>
</template>
