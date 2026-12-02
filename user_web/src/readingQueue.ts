import type { Digest } from "./types";

/**
 * 阅读队列：从列表打开文章时记下当时列表里的顺序，详情页据此提供"上一篇/下一篇"，
 * 返回按钮在没有浏览器历史时（直接打开链接、刷新）也能回到原来的列表。
 * 存在 sessionStorage：只对当前标签页有效，刷新详情页后仍可用。
 * 文件名是各租户独立生成的随机 ID，换账号后当前文章不会出现在旧队列里，自然不显示上一篇/下一篇。
 */
export interface QueueEntry {
  filename: string;
  title: string;
  cn_title: string;
}

export interface ReadingQueue {
  origin: string;
  entries: QueueEntry[];
}

export interface QueuePosition {
  index: number;
  total: number;
  prev: QueueEntry | null;
  next: QueueEntry | null;
  origin: string;
}

const STORAGE_KEY = "scitoday:reading-queue";
const MAX_ENTRIES = 500;

export function setReadingQueue(origin: string, items: readonly Digest[]): void {
  const queue: ReadingQueue = {
    origin,
    entries: items.slice(0, MAX_ENTRIES).map((item) => ({
      filename: item.filename,
      title: item.title,
      cn_title: item.cn_title,
    })),
  };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // 存储失败时详情页只是没有上一篇/下一篇。
  }
}

export function readReadingQueue(): ReadingQueue | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const queue = JSON.parse(raw) as ReadingQueue;
    return queue && Array.isArray(queue.entries) ? queue : null;
  } catch {
    return null;
  }
}

/** 当前文章在队列中的位置；不在队列里时 index 为 -1，但仍返回来源列表。 */
export function queuePosition(queue: ReadingQueue | null, filename: string): QueuePosition {
  const entries = queue?.entries ?? [];
  const index = entries.findIndex((entry) => entry.filename === filename);
  return {
    index,
    total: index >= 0 ? entries.length : 0,
    prev: index > 0 ? entries[index - 1] : null,
    next: index >= 0 && index < entries.length - 1 ? entries[index + 1] : null,
    origin: typeof queue?.origin === "string" ? queue.origin : "",
  };
}
