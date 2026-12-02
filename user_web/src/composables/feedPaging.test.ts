import { mount } from "@vue/test-utils";
import { defineComponent, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { publishDigestSync } from "../digestSync";
import type { Digest } from "../types";
import { PAGE_SIZE, useDigestFeed, type FeedFilter, type FeedOptions } from "./useDigestFeed";
import { useDigestSearch } from "./useDigestSearch";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../api", () => ({
  api: vi.fn(),
  jsonBody: (value: unknown) => JSON.stringify(value),
}));
const apiMock = vi.mocked(api);

function digest(filename: string, timestamp: string, patch: Partial<Digest> = {}): Digest {
  return {
    filename,
    timestamp,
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
    journal_group_key: "geology",
    ...patch,
  };
}

/** 生成 n 篇按时间倒序的文章，文件名 p0（最新）… p{n-1}。 */
function series(n: number, start = 0, patch: Partial<Digest> = {}): Digest[] {
  return Array.from({ length: n }, (_, i) => {
    const index = start + i;
    const minute = String(59 - (index % 60)).padStart(2, "0");
    const hour = String(23 - Math.floor(index / 60)).padStart(2, "0");
    return digest(`p${index}`, `20261201_${hour}${minute}00`, patch);
  });
}

function setup<T>(factory: () => T): T {
  let result!: T;
  mount(defineComponent({ setup() { result = factory(); return () => null; } }));
  return result;
}

function query(path: string): URLSearchParams {
  return new URLSearchParams(path.split("?")[1] || "");
}

function getCalls(prefix: string) {
  return apiMock.mock.calls
    .map(([path]) => String(path))
    .filter((path) => path.startsWith(prefix));
}

let pages: (params: URLSearchParams) => Digest[];
let stats: Record<string, unknown>;
let journalStats: Record<string, unknown>;
let updates: { cursor: number; items: Digest[] };

beforeEach(() => {
  apiMock.mockReset();
  pages = () => [];
  stats = { total: 0, read: 0, cursor: 10 };
  journalStats = { interested: { total: 0, read: 0 }, disliked: { total: 0, read: 0 }, journals: [] };
  updates = { cursor: 10, items: [] };
  apiMock.mockImplementation(async (path, init) => {
    const url = String(path);
    if (init?.method === "PATCH") return JSON.parse(String(init.body));
    if (url.startsWith("/api/digests/stats")) return stats;
    if (url.startsWith("/api/digests/journal-stats")) return journalStats;
    if (url.startsWith("/api/digests/updates")) return updates;
    if (url.startsWith("/api/digests?")) return pages(query(url));
    return { ok: true };
  });
});

afterEach(() => {
  window.scrollY = 0;
});

describe("timeline pagination", () => {
  it("pages with offset = shown count and stops when the server runs out", async () => {
    const all = series(PAGE_SIZE + 5);
    stats = { total: all.length, read: 3, cursor: 99 };
    pages = (params) => {
      const offset = Number(params.get("offset"));
      return all.slice(offset, offset + Number(params.get("limit")));
    };
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("all") }));

    await feed.load(true);
    expect(feed.timeline.value).toHaveLength(PAGE_SIZE);
    expect(feed.total.value).toBe(all.length);
    expect(feed.unread.value).toBe(all.length - 3);
    expect(feed.hasMore.value).toBe(true);

    await feed.loadMore();
    const last = getCalls("/api/digests?").at(-1)!;
    expect(query(last).get("offset")).toBe(String(PAGE_SIZE));
    expect(query(last).get("exclude_disliked")).toBe("1");
    expect(feed.timeline.value.map((item) => item.filename)).toEqual(all.map((item) => item.filename));
    expect(feed.hasMore.value).toBe(false);
  });

  it("asks for favorites across sources", async () => {
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("favorite") }));
    await feed.load();
    const params = query(getCalls("/api/digests?").at(-1)!);
    expect(params.get("favorite_only")).toBe("1");
    expect(params.has("source")).toBe(false);
    expect(query(getCalls("/api/digests/stats").at(-1)!).get("favorite_only")).toBe("1");
  });
});

describe("journal groups", () => {
  it("loads a group page after its already-loaded items and keeps it out of the timeline", async () => {
    const geology = series(3, 0);
    const science = series(2, 10, { journal: "Science", journal_group_key: "science" });
    const olderScience = series(2, 50, { journal: "Science", journal_group_key: "science" });
    pages = (params) => {
      if (params.get("journal_group_key") === "science") return olderScience;
      return [...geology, ...science];
    };
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("all"), grouped: ref(true) }));
    await feed.load();

    await feed.loadGroup("science");
    const params = query(getCalls("/api/digests?").at(-1)!);
    expect(params.get("journal_group_key")).toBe("science");
    expect(params.get("offset")).toBe("2");
    expect(feed.digests.value).toHaveLength(7);
    expect(feed.timeline.value.map((item) => item.filename)).toEqual(
      [...geology, ...science].map((item) => item.filename),
    );
    expect(getCalls("/api/digests/journal-stats")).not.toHaveLength(0);
  });
});

describe("incremental updates", () => {
  it("queues new matching articles while the reader is scrolled down", async () => {
    pages = () => series(2, 10);
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("all") }));
    await feed.load();
    updates = {
      cursor: 12,
      items: [
        digest("old-new", "20261202_080000"),
        digest("hidden", "20261202_090000", { disliked: true }),
        digest("newest", "20261202_100000"),
      ],
    };
    window.scrollY = 500;

    await feed.checkUpdates();
    expect(query(getCalls("/api/digests/updates").at(-1)!).get("after")).toBe("10");
    expect(feed.pending.value.map((item) => item.filename)).toEqual(["newest", "old-new"]);
    expect(feed.timeline.value).toHaveLength(2);

    feed.applyPending();
    expect(feed.timeline.value.map((item) => item.filename).slice(0, 2)).toEqual(["newest", "old-new"]);
    expect(feed.pending.value).toEqual([]);
  });

  it("inserts directly when the reader is at the top", async () => {
    pages = () => series(1, 10);
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("all") }));
    await feed.load();
    updates = { cursor: 11, items: [digest("fresh", "20261202_100000")] };
    window.scrollY = 0;
    await feed.checkUpdates();
    expect(feed.timeline.value[0].filename).toBe("fresh");
    expect(feed.pending.value).toEqual([]);
  });
});

describe("cross-view sync", () => {
  it("applies flag changes made elsewhere and drops cards that leave the filter", async () => {
    pages = () => series(3);
    const feed = setup(() => useDigestFeed("rss", { filter: ref<FeedFilter>("all") }));
    await feed.load();

    publishDigestSync({ type: "patch", filename: "p0", patch: { is_read: true, favorite: true } });
    expect(feed.timeline.value[0]).toMatchObject({ is_read: true, favorite: true });

    publishDigestSync({ type: "patch", filename: "p1", patch: { disliked: true } });
    expect(feed.timeline.value.map((item) => item.filename)).toEqual(["p0", "p2"]);

    publishDigestSync({ type: "removed", filename: "p2" });
    expect(feed.timeline.value.map((item) => item.filename)).toEqual(["p0"]);
  });
});

describe("useDigestSearch", () => {
  it("searches by keyword first and reranks the same candidates with AI on demand", async () => {
    const found = series(3);
    apiMock.mockImplementation(async (_path, init) => {
      const body = JSON.parse(String(init?.body));
      return body.ai_rank
        ? { query: body.query, candidate_count: 3, ai_ranked: true, items: [found[2]] }
        : { query: body.query, candidate_count: 3, ai_ranked: false, items: found };
    });
    const search = setup(() => useDigestSearch());

    await search.run(" 俯冲带 ");
    expect(JSON.parse(String(apiMock.mock.calls[0][1]?.body))).toEqual({ query: "俯冲带", ai_rank: false });
    expect(search.items.value).toHaveLength(3);

    await search.aiRank();
    expect(JSON.parse(String(apiMock.mock.calls[1][1]?.body))).toEqual({
      query: "俯冲带",
      ai_rank: true,
      candidate_filenames: ["p0", "p1", "p2"],
    });
    expect(search.items.value.map((item) => item.filename)).toEqual(["p2"]);
    expect(search.aiRanked.value).toBe(true);
  });

  it("keeps the previous results visible when AI ranking is unavailable", async () => {
    apiMock.mockImplementation(async (_path, init) => {
      if (JSON.parse(String(init?.body)).ai_rank) throw new Error("AI 服务未配置或不可用");
      return { query: "x", candidate_count: 2, ai_ranked: false, items: series(2) };
    });
    const search = setup(() => useDigestSearch());
    await search.run("subduction");
    await search.aiRank();
    expect(search.error.value).toBe("AI 服务未配置或不可用");
    expect(search.items.value).toHaveLength(2);
  });
});
