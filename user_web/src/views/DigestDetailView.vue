<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, jsonBody } from "../api";
import { clearChat, loadChat, saveChat } from "../chatDb";
import RichText from "../components/RichText.vue";
import { doiHref, parseDigestContent, splitKeywords, type MetaKey } from "../digestContent";
import { exclusiveFlags, saveFlags } from "../digestSync";
import { locale, t, type MessageKey } from "../i18n";
import { queuePosition, readReadingQueue, type QueueEntry } from "../readingQueue";
import { safeHref } from "../richText";
import { shortcutHelpOpen, shortcutKey } from "../shortcuts";
import { useSessionStore } from "../stores/session";
import type { ChatMessage, ChatResponse, DigestContent, DigestFlags } from "../types";
import { uploadPdf } from "../upload";
import { displayTitle } from "../utils";

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const filename = computed(() => String(route.params.filename || ""));
const content = ref<DigestContent | null>(null);
const flags = ref<DigestFlags>({ interested: false, disliked: false, is_read: true, favorite: false });
const tab = ref<"content" | "pdf" | "chat">("content");
const error = ref("");
const loading = ref(true);
const chatLoading = ref(false);
const attaching = ref(false);
const webSearch = ref(false);
const input = ref("");
const messages = ref<ChatMessage[]>([]);
const historySummary = ref("");
const activePdfName = ref("");
const copiedIndex = ref(-1);
const chatList = ref<HTMLElement | null>(null);
const pdfPicker = ref<HTMLInputElement | null>(null);
const chatKey = computed(() => `${session.principal?.tenant_id || "unknown"}:${filename.value}`);
// 组件按完整路径作 key，切换文章时会重新创建，这里读一次即可。
const position = queuePosition(readReadingQueue(), filename.value);

const parts = computed(() => parseDigestContent(content.value?.content || ""));
const meta = computed(() => parts.value.meta);
/** 主标题跟随界面语言，另一种语言的标题作为副标题。 */
const titles = computed(() => {
  const original = content.value?.title || meta.value.enTitle || "";
  const translated = meta.value.cnTitle || "";
  const primary = displayTitle({ title: original, cn_title: translated });
  const secondary = locale.value === "en" ? translated : original;
  return {
    primary: primary === t("common.untitled") ? t("detail.untitled") : primary,
    secondary: secondary && secondary !== primary ? secondary : "",
  };
});
const keywords = computed(() => splitKeywords(meta.value.keywords));
const originalUrl = computed(() => content.value?.original_url || safeHref(meta.value.link || "") || "");
/** 侧栏"文章信息"里展示的字段（标题和关键词已在正文顶部显示）。 */
const infoRows = computed(() => {
  const rows: Array<{ label: MessageKey; value: string; href?: string }> = [];
  const add = (key: MetaKey, label: MessageKey, href?: string) => {
    const value = meta.value[key];
    if (value) rows.push({ label, value, href });
  };
  add("journal", "meta.journal");
  add("issue", "meta.issue");
  add("published", "meta.published");
  add("articleType", "meta.articleType");
  add("firstAuthor", "meta.firstAuthor");
  add("correspondingAuthor", "meta.correspondingAuthor");
  add("authors", "meta.authors");
  add("doi", "meta.doi", doiHref(meta.value.doi) || undefined);
  if (content.value?.created_at) rows.push({ label: "detail.savedAt", value: content.value.created_at });
  return rows;
});

function entryTitle(entry: QueueEntry | null): string {
  return entry ? displayTitle(entry) : "";
}

async function load() {
  loading.value = true;
  try {
    const [detail, savedFlags, savedChat] = await Promise.all([
      api<DigestContent>(`/api/digests/${encodeURIComponent(filename.value)}/content`),
      api<DigestFlags>(`/api/digests/${encodeURIComponent(filename.value)}/flags`),
      loadChat(chatKey.value),
    ]);
    content.value = detail;
    flags.value = { ...flags.value, ...savedFlags };
    messages.value = savedChat.messages;
    historySummary.value = savedChat.historySummary;
    activePdfName.value = savedChat.activePdfName;
    // 通过"上一篇/下一篇"或直接链接打开时，这里负责标记已读（从列表打开时列表已经标过）。
    if (!flags.value.is_read) void setFlags({ is_read: true });
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : t("detail.loadFailed");
  } finally {
    loading.value = false;
  }
}

async function setFlags(patch: Partial<DigestFlags>) {
  const previous = { ...flags.value };
  const next = exclusiveFlags(patch);
  flags.value = { ...flags.value, ...next };
  try {
    // saveFlags 会广播给缓存中的列表页，返回列表时卡片状态已同步。
    flags.value = { ...flags.value, ...(await saveFlags(filename.value, next)) };
  } catch (reason) {
    flags.value = previous;
    error.value = reason instanceof Error ? reason.message : t("detail.prefFailed");
  }
}

function toggle(kind: "interested" | "disliked" | "favorite" | "is_read") {
  void setFlags({ [kind]: !flags.value[kind] });
}

/** 有应用内历史时后退（保留列表滚动位置）；直接打开链接时回到来源列表。 */
function goBack() {
  const state = window.history.state as { back?: string | null } | null;
  if (state?.back) {
    router.back();
    return;
  }
  const fallback = content.value?.source === "pdf" ? "/reading" : "/messages";
  void router.replace(position.origin || fallback);
}

/** 用 replace 切换文章：返回按钮始终回到列表，而不是上一篇。 */
function go(entry: QueueEntry | null) {
  if (entry) void router.replace(`/digest/${encodeURIComponent(entry.filename)}`);
}

function openOriginal() {
  if (originalUrl.value) window.open(originalUrl.value, "_blank", "noopener,noreferrer");
}

const SHORTCUT_FLAGS: Record<string, "interested" | "favorite" | "disliked" | "is_read"> = {
  i: "interested",
  f: "favorite",
  d: "disliked",
  m: "is_read",
};

function onKeydown(event: KeyboardEvent) {
  const key = shortcutKey(event);
  if (!key || shortcutHelpOpen.value) return;
  let handled = true;
  if (key === "j" || key === "ArrowRight") go(position.next);
  else if (key === "k" || key === "ArrowLeft") go(position.prev);
  else if (key === "Escape") goBack();
  else if (key === "o") openOriginal();
  else if (SHORTCUT_FLAGS[key] && content.value) toggle(SHORTCUT_FLAGS[key]);
  else handled = false;
  if (handled) event.preventDefault();
}

async function persistChat() {
  await saveChat(chatKey.value, {
    messages: messages.value,
    historySummary: historySummary.value,
    activePdfName: activePdfName.value,
  });
}

function scrollChatToEnd() {
  chatList.value?.scrollTo({ top: chatList.value.scrollHeight, behavior: "smooth" });
}

async function send(message = input.value.trim(), pdfFilename = "") {
  if (!message || chatLoading.value) return;
  input.value = "";
  messages.value.push({ role: "user", content: message });
  chatLoading.value = true;
  await nextTick();
  scrollChatToEnd();
  try {
    const response = await api<ChatResponse>("/api/chat", {
      method: "POST",
      body: jsonBody({
        filename: filename.value,
        message,
        history: messages.value.slice(0, -1),
        history_summary: historySummary.value,
        web_search: webSearch.value,
        pdf_filename: pdfFilename || activePdfName.value,
      }),
    });
    messages.value.push({
      role: "assistant",
      content: response.reply || response.error || t("chat.noReply"),
    });
    historySummary.value = response.history_summary || historySummary.value;
    await persistChat();
  } catch (reason) {
    messages.value.push({
      role: "assistant",
      content: reason instanceof Error ? reason.message : t("chat.failed"),
    });
  } finally {
    chatLoading.value = false;
    await nextTick();
    scrollChatToEnd();
  }
}

/** Ctrl/⌘ + Enter 发送；单独 Enter 照常换行，方便输入多行问题。 */
function onComposerKeydown(event: KeyboardEvent) {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    void send();
  }
}

async function copyMessage(index: number) {
  try {
    await navigator.clipboard.writeText(messages.value[index].content);
    copiedIndex.value = index;
    window.setTimeout(() => {
      if (copiedIndex.value === index) copiedIndex.value = -1;
    }, 1500);
  } catch {
    // 剪贴板不可用（非安全上下文等）时静默失败。
  }
}

async function attachPdf(files: FileList | null) {
  const file = files?.[0];
  if (!file) return;
  attaching.value = true;
  try {
    activePdfName.value = await uploadPdf(file);
    await persistChat();
    await send(t("chat.pdfPrompt", { name: file.name }), activePdfName.value);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : t("chat.pdfFailed");
  } finally {
    attaching.value = false;
    if (pdfPicker.value) pdfPicker.value.value = "";
  }
}

async function resetChat() {
  await clearChat(chatKey.value);
  messages.value = [];
  historySummary.value = "";
  activePdfName.value = "";
}

onMounted(() => {
  void load();
  window.addEventListener("keydown", onKeydown);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <section class="detail-page">
    <header class="detail-header">
      <button class="back-button" type="button" :aria-label="t('detail.back')" :title="`${t('detail.back')} (Esc)`" @click="goBack">←</button>
      <div class="detail-heading">
        <h1>{{ titles.primary }}</h1>
        <p>
          <span v-if="content">{{ content.source === "pdf" ? t("detail.sourcePdf") : t("detail.sourceRss") }}</span>
          <span v-if="meta.journal"> · {{ meta.journal }}</span>
        </p>
      </div>
      <nav v-if="position.total" class="detail-nav" :aria-label="t('detail.navAria')">
        <button type="button" class="icon-button" :disabled="!position.prev" :title="`${t('detail.prev')} (K)`" :aria-label="t('detail.prev')" @click="go(position.prev)">‹</button>
        <span>{{ t("detail.position", { i: position.index + 1, n: position.total }) }}</span>
        <button type="button" class="icon-button" :disabled="!position.next" :title="`${t('detail.next')} (J)`" :aria-label="t('detail.next')" @click="go(position.next)">›</button>
      </nav>
    </header>
    <div v-if="content?.source === 'pdf'" class="detail-tabs">
      <button :class="{ active: tab === 'content' }" type="button" @click="tab = 'content'">{{ t("detail.tabContent") }}</button>
      <button :class="{ active: tab === 'pdf' }" type="button" :disabled="!content.pdf_available" @click="tab = 'pdf'">{{ t("detail.tabPdf") }}</button>
      <button :class="{ active: tab === 'chat' }" type="button" @click="tab = 'chat'">{{ t("detail.tabChat") }}</button>
    </div>
    <div v-if="error" class="banner error-banner detail-error" role="alert">{{ error }}</div>
    <div v-if="loading" class="detail-loading"><div class="spinner"></div></div>

    <div v-else-if="tab === 'content' && content" class="detail-layout">
      <article class="article-content">
        <div v-if="content.ai_filter_warning" class="banner ai-filter-warning-banner">
          {{ content.ai_filter_warning }}
        </div>
        <header class="article-header">
          <div class="article-kicker">
            <span>{{ content.source === "pdf" ? t("detail.sourcePdf") : t("detail.sourceRss") }}</span>
            <span v-if="meta.journal">{{ meta.journal }}</span>
            <span v-if="meta.published">{{ meta.published }}</span>
          </div>
          <h2 class="article-title">{{ titles.primary }}</h2>
          <p v-if="titles.secondary" class="article-subtitle">{{ titles.secondary }}</p>
          <ul v-if="keywords.length" class="keyword-chips" :aria-label="t('meta.keywords')">
            <li v-for="keyword in keywords" :key="keyword">{{ keyword }}</li>
          </ul>
        </header>
        <RichText class="article-body" :text="parts.body" />
        <footer v-if="position.total" class="article-pager">
          <button v-if="position.prev" type="button" class="pager-link prev" @click="go(position.prev)">
            <small>← {{ t("detail.prev") }}</small><span>{{ entryTitle(position.prev) }}</span>
          </button>
          <span v-else></span>
          <button v-if="position.next" type="button" class="pager-link next" @click="go(position.next)">
            <small>{{ t("detail.next") }} →</small><span>{{ entryTitle(position.next) }}</span>
          </button>
          <p v-else class="pager-end">{{ t("detail.endOfList") }}</p>
        </footer>
      </article>

      <aside class="detail-aside">
        <section class="aside-card">
          <h3>{{ t("detail.actions") }}</h3>
          <a
            v-if="originalUrl"
            class="button-link primary"
            :href="originalUrl"
            target="_blank"
            rel="noopener noreferrer"
            :title="`${t('detail.openOriginal')} (O)`"
          >{{ t("detail.openOriginal") }}</a>
          <div class="aside-actions">
            <button type="button" :class="{ active: flags.interested }" :aria-pressed="flags.interested" :title="`${t('detail.interested')} (I)`" @click="toggle('interested')">★ {{ t("detail.interested") }}</button>
            <button type="button" :class="{ active: flags.favorite }" :aria-pressed="flags.favorite" :title="`${t('detail.favorite')} (F)`" @click="toggle('favorite')">{{ flags.favorite ? "⚑" : "⚐" }} {{ t("detail.favorite") }}</button>
            <button type="button" :class="{ active: flags.disliked }" :aria-pressed="flags.disliked" :title="`${t('detail.dislike')} (D)`" @click="toggle('disliked')">⊘ {{ t("detail.dislike") }}</button>
            <button type="button" :title="`${flags.is_read ? t('detail.markUnread') : t('detail.markRead')} (M)`" @click="toggle('is_read')">{{ flags.is_read ? t("detail.markUnread") : t("detail.markRead") }}</button>
          </div>
        </section>
        <section v-if="infoRows.length" class="aside-card">
          <h3>{{ t("detail.info") }}</h3>
          <dl class="info-list">
            <div v-for="row in infoRows" :key="row.label">
              <dt>{{ t(row.label) }}</dt>
              <dd>
                <a v-if="row.href" :href="row.href" target="_blank" rel="noopener noreferrer">{{ row.value }}</a>
                <template v-else>{{ row.value }}</template>
              </dd>
            </div>
          </dl>
        </section>
        <button type="button" class="shortcut-hint" @click="shortcutHelpOpen = true">{{ t("detail.shortcutHint") }}</button>
      </aside>
    </div>

    <div v-else-if="tab === 'pdf'" class="pdf-pane">
      <iframe :src="`/api/pdf?filename=${encodeURIComponent(filename)}`" :title="t('detail.pdfFrame')"></iframe>
    </div>
    <div v-else-if="tab === 'chat'" class="chat-pane">
      <div ref="chatList" class="chat-list">
        <div v-if="!messages.length" class="empty-state">
          <strong>{{ t("chat.emptyTitle") }}</strong>
          <span>{{ t("chat.emptyHint") }}</span>
        </div>
        <div v-for="(message, index) in messages" :key="index" class="chat-row" :class="message.role">
          <div class="chat-bubble">
            <RichText v-if="message.role === 'assistant'" :text="message.content" />
            <template v-else>{{ message.content }}</template>
          </div>
          <button
            v-if="message.role === 'assistant'"
            type="button"
            class="chat-copy"
            @click="copyMessage(index)"
          >{{ copiedIndex === index ? t("chat.copied") : t("chat.copy") }}</button>
        </div>
        <div v-if="chatLoading" class="chat-row assistant"><div class="chat-bubble typing">{{ t("chat.thinking") }}</div></div>
      </div>
      <div v-if="activePdfName || attaching" class="chat-attachment">
        {{ attaching ? t("chat.sendingPdf") : t("chat.currentPdf", { name: activePdfName }) }}
      </div>
      <form class="chat-composer" @submit.prevent="send()">
        <textarea
          v-model="input"
          rows="2"
          :placeholder="webSearch ? t('chat.placeholderWeb') : t('chat.placeholder')"
          :disabled="chatLoading || attaching"
          @keydown="onComposerKeydown"
        ></textarea>
        <div class="chat-tools">
          <label><input v-model="webSearch" type="checkbox" /> {{ t("chat.webSearch") }}</label>
          <small class="chat-hint">{{ t("chat.sendHint") }}</small>
          <input ref="pdfPicker" class="visually-hidden" type="file" tabindex="-1" aria-hidden="true" accept="application/pdf,.pdf" @change="attachPdf(($event.target as HTMLInputElement).files)" />
          <button type="button" :disabled="chatLoading || attaching" @click="pdfPicker?.click()">{{ t("chat.sendPdf") }}</button>
          <button type="button" :disabled="chatLoading" @click="resetChat">{{ t("chat.clear") }}</button>
          <button class="primary" type="submit" :disabled="!input.trim() || chatLoading || attaching">{{ t("chat.send") }}</button>
        </div>
      </form>
    </div>
  </section>
</template>
