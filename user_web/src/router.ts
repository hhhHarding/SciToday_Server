import { createRouter, createWebHistory } from "vue-router";
import AppShell from "./components/AppShell.vue";
import LoginView from "./views/LoginView.vue";
import MessagesView from "./views/MessagesView.vue";
import RecommendationView from "./views/RecommendationView.vue";
import ReadingView from "./views/ReadingView.vue";
import DigestDetailView from "./views/DigestDetailView.vue";
import SettingsView from "./views/SettingsView.vue";
import { rememberScroll, scrollBehavior } from "./scrollMemory";
import { locale, t, type MessageKey } from "./i18n";
import { watch } from "vue";

declare module "vue-router" {
  interface RouteMeta {
    public?: boolean;
    /** 页面标题的文案键。 */
    title?: MessageKey;
    /** 列表页：KeepAlive 缓存组件并恢复滚动位置，返回时不重新加载。 */
    keepAlive?: boolean;
  }
}

export const router = createRouter({
  history: createWebHistory("/user/"),
  scrollBehavior,
  routes: [
    { path: "/login", name: "login", component: LoginView, meta: { public: true, title: "title.login" } },
    {
      path: "/",
      component: AppShell,
      children: [
        { path: "", redirect: "/messages" },
        { path: "messages", name: "messages", component: MessagesView, meta: { title: "title.messages", keepAlive: true } },
        { path: "recommendation", name: "recommendation", component: RecommendationView, meta: { title: "title.recommendation", keepAlive: true } },
        { path: "reading", name: "reading", component: ReadingView, meta: { title: "title.reading", keepAlive: true } },
        { path: "digest/:filename", name: "digest", component: DigestDetailView, meta: { title: "title.digest" } },
        { path: "settings", name: "settings", component: SettingsView, meta: { title: "title.settings" } },
      ],
    },
    { path: "/:pathMatch(.*)*", redirect: "/messages" },
  ],
});

router.beforeEach((_to, from) => {
  rememberScroll(from);
});

function syncTitle() {
  const key = router.currentRoute.value.meta.title;
  document.title = key ? `${t(key)} · SciToday` : "SciToday";
}

router.afterEach(syncTitle);
watch(locale, syncTitle);
