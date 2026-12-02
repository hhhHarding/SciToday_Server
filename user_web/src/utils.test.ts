import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "./i18n";
import type { Digest } from "./types";
import { displayTime, displayTitle, runPool, secondaryTitle, uploadId } from "./utils";

const digest = {
  filename: "digest.html",
  timestamp: "20260706_123456",
  title: "English",
  cn_title: "中文标题",
} as Digest;

describe("display helpers", () => {
  it("prefers the translated title and formats backend timestamps", () => {
    expect(displayTitle(digest)).toBe("中文标题");
    expect(displayTime(digest.timestamp)).toBe("2026-07-06 12:34");
  });

  it("creates an opaque upload id", () => {
    vi.spyOn(crypto, "getRandomValues").mockImplementation((value) => {
      const target = value as Uint32Array;
      target.set([1, 2, 3, 4]);
      return value;
    });
    expect(uploadId(new File([], "paper.pdf"))).toBe(
      "00000001000000020000000300000004",
    );
  });
});

describe("runPool", () => {
  it("processes every item without exceeding the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const seen: number[] = [];
    await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      seen.push(item);
      active -= 1;
    });
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(peak).toBe(3);
  });

  it("resolves immediately for an empty list", async () => {
    const worker = vi.fn();
    await runPool([], 4, worker);
    expect(worker).not.toHaveBeenCalled();
  });
});

describe("locale-aware titles", () => {
  afterEach(() => setLocale("zh"));

  it("puts the English title first in English mode", () => {
    expect(secondaryTitle(digest)).toBe("English");
    setLocale("en");
    expect(displayTitle(digest)).toBe("English");
    expect(secondaryTitle(digest)).toBe("中文标题");
    expect(displayTitle({ title: "", cn_title: "只有中文" })).toBe("只有中文");
    expect(secondaryTitle({ title: "", cn_title: "只有中文" })).toBe("");
  });
});
