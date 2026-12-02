<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { useSessionStore } from "../stores/session";

const route = useRoute();
const session = useSessionStore();
const items = [
  { to: "/messages", label: "订阅", icon: "✉" },
  { to: "/recommendation", label: "推荐", icon: "★" },
  { to: "/reading", label: "PDF", icon: "▤" },
  { to: "/settings", label: "设置", icon: "⚙" },
];
const detail = computed(() => route.name === "digest");
</script>

<template>
  <div class="app-frame">
    <aside v-if="!detail" class="desktop-rail">
      <div class="brand"><strong>Sci</strong><span>Today</span></div>
      <div class="tenant-name">{{ session.principal?.display_name }}</div>
      <nav aria-label="主导航">
        <RouterLink v-for="item in items" :key="item.to" :to="item.to">
          <span class="nav-icon">{{ item.icon }}</span><span>{{ item.label }}</span>
        </RouterLink>
      </nav>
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
    <nav v-if="!detail" class="mobile-nav" aria-label="主导航">
      <RouterLink v-for="item in items" :key="item.to" :to="item.to">
        <span class="nav-icon">{{ item.icon }}</span><span>{{ item.label }}</span>
      </RouterLink>
    </nav>
  </div>
</template>
