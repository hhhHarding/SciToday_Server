import { locale, t } from "./i18n";
import type { Digest } from "./types";

type Titled = Pick<Digest, "title" | "cn_title">;

/** 主标题跟随界面语言：中文界面优先译名，英文界面优先原文标题。 */
export function displayTitle(digest: Titled): string {
  const primary = locale.value === "en" ? digest.title || digest.cn_title : digest.cn_title || digest.title;
  return primary || t("common.untitled");
}

/** 与主标题不同的另一种语言的标题；两者相同或缺失时为空。 */
export function secondaryTitle(digest: Titled): string {
  const primary = displayTitle(digest);
  const other = locale.value === "en" ? digest.cn_title : digest.title;
  return other && other !== primary ? other : "";
}

export function displayTime(value: string): string {
  const match = value.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/);
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}` : value;
}

export function journalName(digest: Digest): string {
  return digest.journal?.trim() || t("common.unknownJournal");
}

export function preferenceKey(tenant: string, name: string): string {
  return `scitoday:${tenant}:${name}`;
}

export function uploadId(file: File): string {
  const random = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(random, (value) => value.toString(16).padStart(8, "0")).join("");
}

/** 以最多 limit 个并发依次处理 items；worker 需自行处理异常。 */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}
