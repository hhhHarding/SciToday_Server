/**
 * 轻量 Markdown 子集解析，用于 AI 摘要正文和 AI 追问回复。
 *
 * 只产出结构化节点，由 RichText.vue 用渲染函数生成 DOM，全程不使用 innerHTML，
 * 因此 AI 或抓取内容里的任何 HTML 都只会被当作纯文本显示。链接只允许 http/https。
 *
 * 支持：# 标题、单独成行的【小标题】、有序/无序列表、> 引用、``` 代码块、--- 分隔线、
 * **粗体**、*斜体*、`行内代码`、[文字](链接)、裸露的 http(s) 链接。段落内保留换行。
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "paragraph"; lines: Inline[][] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "quote"; lines: Inline[][] }
  | { type: "code"; text: string }
  | { type: "rule" };

const URL_PATTERN = /https?:\/\/[^\s<>"'`）】」]+/;
/** 链接末尾常带的中英文标点不属于链接本身。 */
const TRAILING_PUNCTUATION = /[.,;:!?。，；：！？、)\]}>）】」』”’"']+$/;

export function safeHref(value: string): string | null {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function pushText(nodes: Inline[], text: string) {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === "text") last.text += text;
  else nodes.push({ type: "text", text });
}

function linkify(text: string, nodes: Inline[]) {
  let rest = text;
  while (rest) {
    const match = URL_PATTERN.exec(rest);
    if (!match) {
      pushText(nodes, rest);
      return;
    }
    let url = match[0];
    const trailing = TRAILING_PUNCTUATION.exec(url);
    if (trailing) url = url.slice(0, -trailing[0].length);
    pushText(nodes, rest.slice(0, match.index));
    const href = safeHref(url);
    if (href) nodes.push({ type: "link", href, children: [{ type: "text", text: url }] });
    else pushText(nodes, url);
    rest = rest.slice(match.index + url.length);
  }
}

/** 找到与 marker 配对的结束位置（不跨越空白开头/结尾，避免把 "3 * 4 * 5" 误判为斜体）。 */
function findClosing(text: string, start: number, marker: string): number {
  const first = text[start];
  if (!first || /\s/.test(first)) return -1;
  let index = text.indexOf(marker, start);
  while (index >= 0) {
    if (index > start && !/\s/.test(text[index - 1])) return index;
    index = text.indexOf(marker, index + marker.length);
  }
  return -1;
}

export function parseInline(text: string): Inline[] {
  const nodes: Inline[] = [];
  let plain = "";
  let i = 0;
  const flush = () => {
    linkify(plain, nodes);
    plain = "";
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        nodes.push({ type: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const marker = text.slice(i, i + 2);
      const end = findClosing(text, i + 2, marker);
      if (end > 0) {
        flush();
        nodes.push({ type: "strong", children: parseInline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" && text[i + 1] !== "*") {
      const end = findClosing(text, i + 1, "*");
      if (end > 0 && text[end + 1] !== "*") {
        flush();
        nodes.push({ type: "em", children: parseInline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "[") {
      const close = text.indexOf("](", i + 1);
      const end = close > 0 ? text.indexOf(")", close + 2) : -1;
      if (close > i + 1 && end > close + 2) {
        const href = safeHref(text.slice(close + 2, end));
        if (href) {
          flush();
          nodes.push({ type: "link", href, children: parseInline(text.slice(i + 1, close)) });
          i = end + 1;
          continue;
        }
      }
    }
    plain += ch;
    i += 1;
  }
  flush();
  return nodes;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const BRACKET_HEADING = /^\s*【([^】]{1,40})】\s*$/;
const BULLET = /^\s*[-*+•·]\s+(.*)$/;
/** 序号后紧跟数字的不算列表（"1.5 倍""3.2 结果"）。 */
const ORDERED = /^\s*(\d{1,3})[.)、．](?!\d)\s*(.+)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*```/;

type ListBlock = Extract<Block, { type: "list" }>;

export function parseBlocks(source: string): Block[] {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  // 用一个可变状态对象，避免闭包里重新赋值导致的类型收窄问题。
  const open: { paragraph: Inline[][] | null; list: ListBlock | null; quote: Inline[][] | null } = {
    paragraph: null,
    list: null,
    quote: null,
  };

  const close = () => {
    if (open.paragraph) blocks.push({ type: "paragraph", lines: open.paragraph });
    if (open.list) blocks.push(open.list);
    if (open.quote) blocks.push({ type: "quote", lines: open.quote });
    open.paragraph = null;
    open.list = null;
    open.quote = null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (FENCE.test(line)) {
      close();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      close();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      close();
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2]) });
      continue;
    }
    const bracket = BRACKET_HEADING.exec(line);
    if (bracket) {
      close();
      blocks.push({ type: "heading", level: 3, children: parseInline(bracket[1]) });
      continue;
    }
    if (RULE.test(line)) {
      close();
      blocks.push({ type: "rule" });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = bullet ? null : ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = !bullet;
      if (!open.list || open.list.ordered !== isOrdered) {
        close();
        open.list = { type: "list", ordered: isOrdered, start: ordered ? Number(ordered[1]) : 1, items: [] };
      }
      open.list.items.push(parseInline(bullet ? bullet[1] : (ordered as RegExpExecArray)[2]));
      continue;
    }
    const quoted = QUOTE.exec(line);
    if (quoted) {
      if (!open.quote) {
        close();
        open.quote = [];
      }
      open.quote.push(parseInline(quoted[1]));
      continue;
    }
    if (open.list && /^\s+\S/.test(line)) {
      // 缩进的续行并入上一个列表项；不缩进的普通行结束列表。
      const items = open.list.items;
      items[items.length - 1].push({ type: "text", text: "\n" }, ...parseInline(line.trim()));
      continue;
    }
    if (open.list || open.quote) close();
    if (!open.paragraph) open.paragraph = [];
    open.paragraph.push(parseInline(line.trim()));
  }
  close();
  return blocks;
}
