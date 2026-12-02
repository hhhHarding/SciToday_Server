/**
 * 把后端返回的摘要纯文本拆成"元信息"和"正文"。
 *
 * AI 摘要和后端兜底格式都会在正文里夹带"中文题目：…""DOI：…""【原文链接】"这类行，
 * 详情页把它们提取到标题区和侧栏，正文只保留真正的总结内容。识别不到时原样返回正文。
 */

export type MetaKey =
  | "cnTitle"
  | "enTitle"
  | "keywords"
  | "journal"
  | "issue"
  | "published"
  | "doi"
  | "articleType"
  | "firstAuthor"
  | "correspondingAuthor"
  | "authors"
  | "link";

export type DigestMeta = Partial<Record<MetaKey, string>>;

export interface DigestParts {
  meta: DigestMeta;
  body: string;
}

const LABELS: Array<[MetaKey, string[]]> = [
  ["cnTitle", ["中文题目", "中文标题", "题目（中文）"]],
  ["enTitle", ["英文题目", "英文标题", "原文题目", "原题"]],
  ["keywords", ["中文关键词", "关键词", "关键字"]],
  ["journal", ["来源/RSS", "期刊/来源", "来源", "期刊"]],
  ["issue", ["卷期来源", "卷期"]],
  ["published", ["发表时间", "发表日期", "出版时间", "发布时间"]],
  ["doi", ["DOI", "doi"]],
  ["articleType", ["文章类型", "论文类型"]],
  ["firstAuthor", ["一作", "第一作者"]],
  ["correspondingAuthor", ["通讯作者"]],
  ["authors", ["作者列表", "作者"]],
  ["link", ["原文链接", "链接"]],
];

const LABEL_TO_KEY = new Map<string, MetaKey>();
for (const [key, labels] of LABELS) for (const label of labels) LABEL_TO_KEY.set(label, key);
const LABEL_ALTERNATION = Array.from(LABEL_TO_KEY.keys())
  .sort((a, b) => b.length - a.length)
  .map((label) => label.replace(/[/()（）]/g, (ch) => `\\${ch}`))
  .join("|");

/** "- **中文题目**：xxx" / "中文题目: xxx" 这类单行字段。 */
const FIELD_LINE = new RegExp(
  `^\\s*(?:[-*•]\\s*)?(?:\\*\\*)?(${LABEL_ALTERNATION})(?:\\*\\*)?\\s*[：:]\\s*(?:\\*\\*)?(.*?)(?:\\*\\*)?\\s*$`,
);
/** 单独成行的【原文链接】/【论文】等小标题。 */
const BRACKET_LINE = /^\s*【([^】]{1,20})】\s*$/;
const EMPTY_VALUES = new Set(["", "未提供", "无", "暂无", "N/A", "n/a", "NA", "-", "—"]);
const MAX_VALUE_LENGTH = 400;

export function parseDigestContent(content: string): DigestParts {
  const lines = String(content || "").replace(/\r\n?/g, "\n").split("\n");
  const meta: DigestMeta = {};
  const kept: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const field = FIELD_LINE.exec(line);
    if (field) {
      const key = LABEL_TO_KEY.get(field[1]);
      const value = field[2].trim();
      if (key && value.length <= MAX_VALUE_LENGTH) {
        if (!EMPTY_VALUES.has(value) && !meta[key]) meta[key] = value;
        continue;
      }
    }
    const bracket = BRACKET_LINE.exec(line);
    if (bracket) {
      const key = LABEL_TO_KEY.get(bracket[1]);
      // 【原文链接】后面紧跟的一行如果只是链接，整段归入元信息。
      if (key === "link") {
        const next = (lines[index + 1] || "").trim();
        if (/^https?:\/\/\S+$/.test(next)) {
          if (!meta.link) meta.link = next;
          index += 1;
          continue;
        }
      }
      // 后端兜底格式开头的【论文】只是给下面那几行字段做标题，字段被提走后它就空了。
      if (bracket[1] === "论文") continue;
    }
    kept.push(line);
  }

  const body = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { meta, body };
}

/** 关键词字符串拆成标签。 */
export function splitKeywords(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,，、;；|]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/** DOI 字段转成可点击的 doi.org 链接（已是 URL 时直接使用）。 */
export function doiHref(value: string | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const match = /\b(10\.\d{4,9}\/\S+)/.exec(trimmed);
  return match ? `https://doi.org/${match[1].replace(/[。，,.;；)）]+$/, "")}` : "";
}
