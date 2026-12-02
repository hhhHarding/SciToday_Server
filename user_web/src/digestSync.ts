import { api, jsonBody } from "./api";
import type { Digest, DigestFlags } from "./types";

/**
 * 跨页面同步摘要状态。列表页被 KeepAlive 缓存，同一篇文章可能同时出现在订阅、推荐、
 * 搜索结果和详情页里（各自是独立对象）；任何一处改了标记或删除，都通过这里通知其它列表。
 */
export type DigestSyncEvent =
  | { type: "patch"; filename: string; patch: Partial<DigestFlags> }
  | { type: "removed"; filename: string }
  | { type: "restored"; digest: Digest };

type Listener = (event: DigestSyncEvent) => void;
const listeners = new Set<Listener>();

export function onDigestSync(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishDigestSync(event: DigestSyncEvent): void {
  for (const listener of Array.from(listeners)) listener(event);
}

const FLAG_KEYS = ["interested", "disliked", "is_read", "favorite"] as const;

/** 只取布尔型标记字段，缺失的字段不出现在结果里（避免把 undefined 写进其它副本）。 */
export function pickFlags(value: Partial<DigestFlags>): Partial<DigestFlags> {
  const flags: Partial<DigestFlags> = {};
  for (const key of FLAG_KEYS) {
    if (typeof value[key] === "boolean") flags[key] = value[key];
  }
  return flags;
}

/** 保存标记并广播服务端返回的最终值。 */
export async function saveFlags(
  filename: string,
  patch: Partial<DigestFlags>,
): Promise<Partial<DigestFlags>> {
  const saved = pickFlags(
    await api<DigestFlags>(`/api/digests/${encodeURIComponent(filename)}/flags`, {
      method: "PATCH",
      body: jsonBody(patch),
    }),
  );
  publishDigestSync({ type: "patch", filename, patch: saved });
  return saved;
}

/** "感兴趣"与"不喜欢"互斥：开启其中一个时自动关闭另一个。 */
export function exclusiveFlags(patch: Partial<DigestFlags>): Partial<DigestFlags> {
  const next = { ...patch };
  if (next.interested === true) next.disliked = false;
  if (next.disliked === true) next.interested = false;
  return next;
}
