import { describe, expect, it } from "vitest";
import { doiHref, parseDigestContent, splitKeywords } from "./digestContent";

describe("parseDigestContent", () => {
  it("moves labelled fields into meta and keeps the summary body", () => {
    const { meta, body } = parseDigestContent(
      [
        "【论文】",
        "中文题目：一种新方法",
        "- **英文题目**：A New Method",
        "关键词：深度学习，蛋白质、结构",
        "来源：Nature",
        "DOI：未提供",
        "",
        "",
        "",
        "【研究背景】",
        "这里是总结。",
        "【原文链接】",
        "https://example.org/paper",
      ].join("\n"),
    );
    expect(meta).toEqual({
      cnTitle: "一种新方法",
      enTitle: "A New Method",
      keywords: "深度学习，蛋白质、结构",
      journal: "Nature",
      link: "https://example.org/paper",
    });
    expect(body).toBe("【研究背景】\n这里是总结。");
  });

  it("keeps the first value when a field repeats", () => {
    expect(parseDigestContent("期刊：A\n来源：B").meta.journal).toBe("A");
  });

  it("returns plain text untouched when nothing is recognised", () => {
    expect(parseDigestContent("只有正文\n第二段")).toEqual({ meta: {}, body: "只有正文\n第二段" });
  });
});

describe("helpers", () => {
  it("splits keywords on Chinese and English separators", () => {
    expect(splitKeywords("a, b，c、d; e")).toEqual(["a", "b", "c", "d", "e"]);
    expect(splitKeywords(undefined)).toEqual([]);
  });

  it("turns DOI values into doi.org links", () => {
    expect(doiHref("10.1038/s41586-024-0001-1。")).toBe("https://doi.org/10.1038/s41586-024-0001-1");
    expect(doiHref("https://doi.org/10.1/x")).toBe("https://doi.org/10.1/x");
    expect(doiHref("无")).toBe("");
  });
});
