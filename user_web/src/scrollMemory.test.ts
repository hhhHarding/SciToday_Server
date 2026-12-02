import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteLocationNormalized } from "vue-router";
import { clearScrollMemory, rememberScroll, scrollBehavior } from "./scrollMemory";

function route(fullPath: string, keepAlive = false): RouteLocationNormalized {
  return { fullPath, meta: { keepAlive } } as unknown as RouteLocationNormalized;
}

let pageHeight = 0;
const scrollTo = vi.fn();

beforeEach(() => {
  pageHeight = 10_000;
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, get: () => pageHeight });
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
});

afterEach(() => {
  clearScrollMemory();
  window.scrollY = 0;
  scrollTo.mockReset();
  vi.useRealTimers();
});

describe("scroll memory", () => {
  it("restores the browser-saved position on back/forward", () => {
    expect(scrollBehavior(route("/messages", true), route("/digest/a"), { left: 0, top: 640 })).toEqual({
      left: 0,
      top: 640,
    });
  });

  it("returns to the remembered position of a cached list when navigating back by link", () => {
    window.scrollY = 1200;
    rememberScroll(route("/messages", true));
    window.scrollY = 0;
    expect(scrollBehavior(route("/messages", true), route("/settings"), null)).toEqual({ left: 0, top: 1200 });
  });

  it("starts other pages at the top and does not remember them", () => {
    window.scrollY = 300;
    rememberScroll(route("/digest/a"));
    expect(scrollBehavior(route("/digest/a"), route("/messages", true), null)).toEqual({ left: 0, top: 0 });
  });

  describe("after a full page reload the list is still loading", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      pageHeight = 1000; // 只有骨架屏：最多能滚到 1000 - 768 = 232
    });

    it("waits until the content is tall enough, scrolling as far as it can meanwhile", async () => {
      const result = scrollBehavior(route("/messages", true), route("/digest/a"), { left: 0, top: 2500 });
      expect(result).toBeInstanceOf(Promise);
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 232 });

      pageHeight = 2000; // 第一页到了，仍不够
      await vi.advanceTimersByTimeAsync(100);
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 1232 });

      pageHeight = 6000; // LoadMore 又加载了一页
      await vi.advanceTimersByTimeAsync(100);
      await expect(result).resolves.toEqual({ left: 0, top: 2500 });
    });

    it("gives up as soon as the user starts scrolling or tapping", async () => {
      const result = scrollBehavior(route("/messages", true), route("/digest/a"), { left: 0, top: 2500 });
      window.dispatchEvent(new Event("touchstart"));
      await expect(result).resolves.toBe(false);
      pageHeight = 6000;
      await vi.advanceTimersByTimeAsync(500);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });

    it("gives up when another navigation happens before the content arrives", async () => {
      const result = scrollBehavior(route("/messages", true), route("/digest/a"), { left: 0, top: 2500 });
      scrollBehavior(route("/settings"), route("/messages", true), null);
      await vi.advanceTimersByTimeAsync(100);
      await expect(result).resolves.toBe(false);
    });

    it("scrolls as far as possible when the content never gets tall enough", async () => {
      const result = scrollBehavior(route("/messages", true), route("/digest/a"), { left: 0, top: 2500 });
      pageHeight = 1500;
      await vi.advanceTimersByTimeAsync(5000);
      await expect(result).resolves.toEqual({ left: 0, top: 732 });
    });
  });
});
