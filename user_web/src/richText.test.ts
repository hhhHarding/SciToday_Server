import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import RichText from "./components/RichText.vue";
import { parseBlocks, parseInline, safeHref } from "./richText";

describe("safeHref", () => {
  it("only allows http and https", () => {
    expect(safeHref("https://example.org/a?b=1")).toBe("https://example.org/a?b=1");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,hi")).toBeNull();
    expect(safeHref("not a url")).toBeNull();
  });
});

describe("parseInline", () => {
  it("parses emphasis, code and links", () => {
    expect(parseInline("**粗体** 和 *斜体* 以及 `x*y`")).toEqual([
      { type: "strong", children: [{ type: "text", text: "粗体" }] },
      { type: "text", text: " 和 " },
      { type: "em", children: [{ type: "text", text: "斜体" }] },
      { type: "text", text: " 以及 " },
      { type: "code", text: "x*y" },
    ]);
    expect(parseInline("[DOI](https://doi.org/10.1/x)")).toEqual([
      { type: "link", href: "https://doi.org/10.1/x", children: [{ type: "text", text: "DOI" }] },
    ]);
  });

  it("does not treat arithmetic as emphasis or unsafe links as links", () => {
    expect(parseInline("3 * 4 * 5")).toEqual([{ type: "text", text: "3 * 4 * 5" }]);
    expect(parseInline("[x](javascript:alert(1))")).toEqual([
      { type: "text", text: "[x](javascript:alert(1))" },
    ]);
  });

  it("autolinks bare URLs without trailing punctuation", () => {
    expect(parseInline("见 https://example.org/p。")).toEqual([
      { type: "text", text: "见 " },
      { type: "link", href: "https://example.org/p", children: [{ type: "text", text: "https://example.org/p" }] },
      { type: "text", text: "。" },
    ]);
  });
});

describe("parseBlocks", () => {
  it("builds headings, lists, quotes, code and paragraphs", () => {
    const blocks = parseBlocks(
      [
        "【研究背景】",
        "第一行",
        "第二行",
        "",
        "1. 甲",
        "   续行",
        "2. 乙",
        "- 丙",
        "> 引用",
        "```",
        "<b>raw</b>",
        "```",
        "---",
      ].join("\r\n"),
    );
    expect(blocks.map((block) => block.type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "quote",
      "code",
      "rule",
    ]);
    expect(blocks[1]).toEqual({
      type: "paragraph",
      lines: [[{ type: "text", text: "第一行" }], [{ type: "text", text: "第二行" }]],
    });
    const ordered = blocks[2];
    expect(ordered.type === "list" && ordered.ordered && ordered.items.length).toBe(2);
    expect(ordered.type === "list" && ordered.items[0]).toEqual([
      { type: "text", text: "甲" },
      { type: "text", text: "\n" },
      { type: "text", text: "续行" },
    ]);
    expect(blocks[5]).toEqual({ type: "code", text: "<b>raw</b>" });
  });

  it("does not turn decimal numbers into ordered lists", () => {
    expect(parseBlocks("1.5 倍的提升").map((block) => block.type)).toEqual(["paragraph"]);
    expect(parseBlocks("3.2 结果").map((block) => block.type)).toEqual(["paragraph"]);
    expect(parseBlocks("1、背景").map((block) => block.type)).toEqual(["list"]);
  });
});

describe("RichText", () => {
  it("renders HTML in the source as text and opens links safely", () => {
    const wrapper = mount(RichText, {
      props: { text: "<img src=x onerror=alert(1)> 参见 https://example.org" },
    });
    expect(wrapper.find("img").exists()).toBe(false);
    expect(wrapper.text()).toContain("<img src=x onerror=alert(1)>");
    const link = wrapper.find("a");
    expect(link.attributes("href")).toBe("https://example.org/");
    expect(link.attributes("target")).toBe("_blank");
    expect(link.attributes("rel")).toBe("noopener noreferrer");
  });
});
