import { createRouter, createWebHistory } from "vue-router";
import AppShell from "./components/AppShell.vue";
import LoginView from "./views/LoginView.vue";
import MessagesView from "./views/MessagesView.vue";
import RecommendationView from "./views/RecommendationView.vue";
import ReadingView from "./views/ReadingView.vue";
import DigestDetailView from "./views/DigestDetailView.vue";
import SettingsView from "./views/SettingsView.vue";
import { rememberScroll, scrollBehavior } from "./scrollMemory";

declare module "vue-router" {
  interface RouteMeta {
    public?: boolean;
    title?: string;
    /** 列表页：KeepAlive 缓存组件并恢复滚动位置，返回时不重新加载。 */
    keepAlive?: boolean;
  }
}

export const router = createRouter({
  history: createWebHistory("/user/"),
  scrollBehavior,
  routes: [
    { path: "/login", name: "login", component: LoginView, meta: { public: true, title: "登录" } },
    {
      path: "/",
      component: AppShell,
      children: [
        { path: "", redirect: "/messages" },
        { path: "messages", name: "messages", component: MessagesView, meta: { title: "订阅", keepAlive: true } },
        { path: "recommendation", name: "recommendation", component: RecommendationView, meta: { title: "推荐", keepAlive: true } },
        { path: "reading", name: "reading", component: ReadingView, meta: { title: "PDF 总结", keepAlive: true } },
        { path: "digest/:filename", name: "digest", component: DigestDetailView, meta: { title: "文章" } },
        { path: "settings", name: "settings", component: SettingsView, meta: { title: "设置" } },
      ],
    },
    { path: "/:pathMatch(.*)*", redirect: "/messages" },
  ],
});

router.beforeEach((_to, from) => {
  rememberScroll(from);
});

router.afterEach((to) => {
  const title = typeof to.meta.title === "string" ? to.meta.title : "";
  document.title = title ? `${title} · SciToday` : "SciToday";
});
