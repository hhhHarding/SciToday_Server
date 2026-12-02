import { onBeforeUnmount, ref } from "vue";
import { api, jsonBody } from "../api";
import { exclusiveFlags, onDigestSync, pickFlags, publishDigestSync, saveFlags } from "../digestSync";
import { t } from "../i18n";
import type { Digest, DigestFlags, SearchResponse } from "../types";

function reason(value: unknown, fallback: string): string {
  return value instanceof Error ? value.message : fallback;
}

/**
 * 订阅文章检索（/api/digests/ai-search）：先做关键词检索（快、不消耗 AI），
 * 用户需要时再把当前结果交给 AI 精排。后端只检索 RSS、不含"不喜欢"的文章。
 */
export function useDigestSearch() {
  const query = ref("");
  const items = ref<Digest[]>([]);
  const candidateCount = ref(0);
  const aiRanked = ref(false);
  const loading = ref(false);
  const ranking = ref(false);
  const error = ref("");
  let seq = 0;

  async function request(body: Record<string, unknown>) {
    return api<SearchResponse>("/api/digests/ai-search", {
      method: "POST",
      body: jsonBody(body),
    });
  }

  async function run(value: string) {
    const text = value.trim();
    if (!text) {
      clear();
      return;
    }
    const current = ++seq;
    query.value = text;
    loading.value = true;
    ranking.value = false;
    aiRanked.value = false;
    error.value = "";
    try {
      const result = await request({ query: text, ai_rank: false });
      if (current !== seq) return;
      items.value = result.items;
      candidateCount.value = result.candidate_count;
    } catch (failure) {
      if (current !== seq) return;
      items.value = [];
      candidateCount.value = 0;
      error.value = reason(failure, t("search.failed"));
    } finally {
      if (current === seq) loading.value = false;
    }
  }

  /** 用 AI 对当前关键词结果重排并筛掉不相关的条目。 */
  async function aiRank() {
    if (!query.value || ranking.value || !items.value.length) return;
    const current = seq;
    ranking.value = true;
    error.value = "";
    try {
      const result = await request({
        query: query.value,
        ai_rank: true,
        candidate_filenames: items.value.map((item) => item.filename),
      });
      if (current !== seq) return;
      items.value = result.items;
      aiRanked.value = true;
    } catch (failure) {
      if (current === seq) error.value = reason(failure, t("search.aiRankFailed"));
    } finally {
      if (current === seq) ranking.value = false;
    }
  }

  function clear() {
    seq += 1;
    query.value = "";
    items.value = [];
    candidateCount.value = 0;
    aiRanked.value = false;
    loading.value = false;
    ranking.value = false;
    error.value = "";
  }

  async function updateFlags(digest: Digest, patch: Partial<DigestFlags>) {
    const previous = pickFlags(digest);
    const next = exclusiveFlags(patch);
    Object.assign(digest, next);
    try {
      Object.assign(digest, await saveFlags(digest.filename, next));
    } catch (failure) {
      Object.assign(digest, previous);
      error.value = reason(failure, t("common.updateFailed"));
    }
  }

  /** 删除并返回撤销函数；失败时抛出，由调用方提示。 */
  async function remove(digest: Digest): Promise<() => Promise<void>> {
    const index = items.value.findIndex((item) => item.filename === digest.filename);
    if (index >= 0) items.value.splice(index, 1);
    try {
      await api(`/api/digests/${encodeURIComponent(digest.filename)}`, { method: "DELETE" });
    } catch (failure) {
      if (index >= 0) items.value.splice(index, 0, digest);
      throw failure;
    }
    publishDigestSync({ type: "removed", filename: digest.filename });
    return async () => {
      await api(`/api/digests/${encodeURIComponent(digest.filename)}/restore`, { method: "POST" });
      if (index >= 0 && !items.value.some((item) => item.filename === digest.filename)) {
        items.value.splice(Math.min(index, items.value.length), 0, digest);
      }
      publishDigestSync({ type: "restored", digest });
    };
  }

  // 其它页面（详情、列表）改了标记时同步到搜索结果；后端检索不含"不喜欢"，这里也随之移出。
  const unsubscribe = onDigestSync((event) => {
    if (event.type === "restored") return;
    const index = items.value.findIndex((item) => item.filename === event.filename);
    if (index < 0) return;
    if (event.type === "removed") {
      items.value.splice(index, 1);
      return;
    }
    const item = items.value[index];
    Object.assign(item, event.patch);
    if (item.disliked) items.value.splice(index, 1);
  });
  onBeforeUnmount(unsubscribe);

  return {
    query,
    items,
    candidateCount,
    aiRanked,
    loading,
    ranking,
    error,
    run,
    aiRank,
    clear,
    updateFlags,
    remove,
  };
}
