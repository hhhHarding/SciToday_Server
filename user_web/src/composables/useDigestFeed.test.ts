import { mount } from "@vue/test-utils";
import { defineComponent, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { Digest } from "../types";
import {
  TOAST_MS,
  UNDO_MS,
  filterParams,
  matchesFilter,
  useDigestFeed,
  type FeedFilter,
  type FeedOptions,
} from "./useDigestFeed";

const push = vi.fn();
vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("../api", () => ({
  api: vi.fn(),
  jsonBody: (value: unknown) => JSON.stringify(value),
}));
const apiMock = vi.mocked(api);

function digest(filename: string, patch: Partial<Digest> = {}): Digest {
  return {
    filename,
    timestamp: "20261201_120000",
    title: filename,
    cn_title: "",
    keywords: "",
    journal: "Geology",
    source: "rss",
    preview: "",
    disliked: false,
    interested: false,
    is_read: false,
    favorite: false,
    relevance_score: null,
    novelty_score: null,
    final_score: null,
    recommendation_type: "",
    ...patch,
  };
}

function setup(options?: FeedOptions) {
  let feed!: ReturnType<typeof useDigestFeed>;
  mount(
    defineComponent({
      setup() {
        feed = useDigestFeed("rss", options);
        return () => null;
      },
    }),
  );
  return feed;
}

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

function names(feed: ReturnType<typeof useDigestFeed>) {
  return feed.digests.value.map((item) => item.filename);
}

function calls(method: string, fragment: string) {
  return apiMock.mock.calls.filter(
    ([path, init]) => (init?.method || "GET") === method && String(path).includes(fragment),
  );
}

beforeEach(() => {
  push.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (_path, init) => {
    if (init?.method === "PATCH") return JSON.parse(String(init.body));
    return { ok: true };
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("filter helpers", () => {
  it("maps each filter to backend params and a matching predicate", () => {
    expect(filterParams("all")).toEqual({ exclude_disliked: "1" });
    expect(filterParams("interested")).toEqual({ interested_only: "1" });
    expect(filterParams("disliked")).toEqual({ disliked_only: "1" });
    expect(filterParams()).toEqual({});
    expect(matchesFilter(digest("a", { disliked: true }), "all")).toBe(false);
    expect(matchesFilter(digest("a", { interested: true }), "interested")).toBe(true);
    expect(matchesFilter(digest("a", { disliked: true }))).toBe(true);
  });
});

describe("useDigestFeed", () => {
  it("keeps delete undo for the full window and restores every deleted item in order", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const feed = setup();
    feed.digests.value = [digest("a"), digest("b"), digest("c"), digest("d")];

    await feed.remove(feed.digests.value[1]);
    await feed.remove(feed.digests.value[1]);
    expect(names(feed)).toEqual(["a", "d"]);
    expect(feed.toast.value?.message).toBe("已删除 2 篇");

    vi.advanceTimersByTime(TOAST_MS + 100);
    expect(feed.toast.value?.actionLabel).toBe("撤销");

    feed.toast.value?.action?.();
    await settle();
    expect(names(feed)).toEqual(["a", "b", "c", "d"]);
    expect(calls("POST", "/restore")).toHaveLength(2);
    expect(feed.toast.value?.message).toBe("已恢复 2 篇");
  });

  it("drops the delete undo once the window has passed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const feed = setup();
    feed.digests.value = [digest("a"), digest("b")];
    await feed.remove(feed.digests.value[0]);
    vi.advanceTimersByTime(UNDO_MS + 100);
    expect(feed.toast.value).toBeNull();
  });

  it("hides a disliked card in the default filter and undo restores its previous flags", async () => {
    const filter = ref<FeedFilter>("all");
    const feed = setup({ filter });
    feed.digests.value = [digest("a", { interested: true }), digest("b")];
    const target = feed.digests.value[0];

    await feed.updateFlags(target, { disliked: true });
    expect(names(feed)).toEqual(["b"]);
    expect(feed.toast.value?.message).toBe("已标为不喜欢，不再显示");

    feed.toast.value?.action?.();
    await settle();
    expect(names(feed)).toEqual(["a", "b"]);
    expect(target.interested).toBe(true);
    const lastPatch = calls("PATCH", "/a/flags").at(-1);
    expect(JSON.parse(String(lastPatch?.[1]?.body))).toEqual({ disliked: false, interested: true });
  });

  it("puts a card back when the flag update fails", async () => {
    const feed = setup({ filter: ref<FeedFilter>("all") });
    feed.digests.value = [digest("a"), digest("b")];
    apiMock.mockRejectedValueOnce(new Error("网络错误"));
    await feed.updateFlags(feed.digests.value[0], { disliked: true });
    expect(names(feed)).toEqual(["a", "b"]);
    expect(feed.digests.value[0].disliked).toBe(false);
    expect(feed.error.value).toBe("网络错误");
  });

  it("loads with server-side filter params and reloads when the filter changes", async () => {
    apiMock.mockResolvedValue([]);
    const filter = ref<FeedFilter>("all");
    const feed = setup({ filter });
    await feed.load();
    expect(String(apiMock.mock.calls.at(-1)?.[0])).toContain("exclude_disliked=1");

    filter.value = "interested";
    await nextTick();
    await settle();
    expect(String(apiMock.mock.calls.at(-1)?.[0])).toContain("interested_only=1");
  });

  it("opens an article immediately while the read flag saves in the background", () => {
    apiMock.mockImplementation(() => new Promise(() => {}));
    const feed = setup();
    feed.digests.value = [digest("paper.html")];
    feed.open(feed.digests.value[0]);
    expect(push).toHaveBeenCalledWith("/digest/paper.html");
    expect(feed.digests.value[0].is_read).toBe(true);
  });

  it("marks everything read with bounded concurrency and can undo", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    apiMock.mockImplementation(async (_path, init) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return JSON.parse(String(init?.body));
    });
    const feed = setup();
    feed.digests.value = Array.from({ length: 10 }, (_, i) => digest(`d${i}`, { is_read: i === 0 }));

    await feed.markAllRead();
    expect(calls("PATCH", "/flags")).toHaveLength(9);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(feed.digests.value.every((item) => item.is_read)).toBe(true);
    expect(feed.toast.value?.message).toBe("已将 9 篇标为已读");

    feed.toast.value?.action?.();
    await vi.waitFor(() => expect(feed.toast.value?.message).toBe("已恢复 9 篇为未读"));
    expect(feed.digests.value.filter((item) => item.is_read).map((item) => item.filename)).toEqual(["d0"]);
  });
});
