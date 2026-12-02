import type { RouteLocationNormalized, RouterScrollBehavior } from "vue-router";

/**
 * 列表页（meta.keepAlive）被 KeepAlive 缓存，DOM 在返回时原样还在，
 * 只要把窗口滚动位置还原即可：
 * - 浏览器后退/前进：用 vue-router 记录的 savedPosition；
 * - 通过链接/按钮再次进入（如切换底部导航）：用离开时记下的位置。
 *
 * 页面被整体重新加载过时（在文章页刷新、手机浏览器回收了后台标签页），列表要重新请求数据，
 * 还原时页面只有骨架屏那么高，直接滚动会被截断到顶部附近。这时等内容撑开再滚：
 * 期间每次尽量往目标位置滚，靠近底部会触发 LoadMore 继续加载下一页；
 * 用户自己开始滚动/点击，或又发生了新的导航，就放弃还原。
 */
const positions = new Map<string, number>();
const RESTORE_POLL_MS = 100;
const RESTORE_TIMEOUT_MS = 5000;
const USER_INPUT_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
let restoreToken = 0;

export function rememberScroll(from: RouteLocationNormalized): void {
  if (from.meta.keepAlive) positions.set(from.fullPath, window.scrollY);
}

function maxScrollTop(): number {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

function restoreWhenTallEnough(left: number, top: number, token: number): Promise<{ left: number; top: number } | false> {
  return new Promise((resolve) => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: { left: number; top: number } | false) => {
      if (timer !== undefined) clearTimeout(timer);
      USER_INPUT_EVENTS.forEach((name) => window.removeEventListener(name, cancel));
      resolve(result);
    };
    function cancel() {
      finish(false);
    }
    const check = () => {
      if (token !== restoreToken) return finish(false);
      const max = maxScrollTop();
      if (max >= top) return finish({ left, top });
      if (Date.now() - started >= RESTORE_TIMEOUT_MS) return finish({ left, top: max });
      // 先滚到当前能到的最远处：用户能看到在往回走，同时让底部的 LoadMore 进入视口继续加载。
      if (max > 0) window.scrollTo({ left, top: max });
      timer = setTimeout(check, RESTORE_POLL_MS);
    };
    USER_INPUT_EVENTS.forEach((name) => window.addEventListener(name, cancel, { passive: true }));
    check();
  });
}

export const scrollBehavior: RouterScrollBehavior = (to, _from, savedPosition) => {
  const token = ++restoreToken;
  const left = savedPosition?.left ?? 0;
  const top = savedPosition?.top ?? (to.meta.keepAlive ? positions.get(to.fullPath) : undefined);
  if (top == null || top <= 0) return { left: 0, top: 0 };
  // KeepAlive 命中时 DOM 已经完整，直接滚动，不引入任何延迟。
  if (maxScrollTop() >= top) return { left, top };
  return restoreWhenTallEnough(left, top, token);
};

export function clearScrollMemory(): void {
  positions.clear();
  restoreToken += 1;
}
