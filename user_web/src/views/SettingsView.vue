<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { api, jsonBody } from "../api";
import PreferenceToggles from "../components/PreferenceToggles.vue";
import { formatDateTime, t } from "../i18n";
import { visibleInterval } from "../visibility";
import { useSessionStore } from "../stores/session";
import type { Feed } from "../types";

interface Status {
  enabled: boolean;
  feeds_count: number;
  inbox_summaries: number;
  last_run: string;
  pending_papers: number;
  pdf_count: number;
}
interface Config {
  ai?: Record<string, string>;
  rss?: { interest_score_threshold?: number };
  schedule?: {
    rss_interval_minutes?: number;
    pdf_interval_minutes?: number;
    enabled?: boolean;
  };
}

const session = useSessionStore();
const router = useRouter();
const status = ref<Status | null>(null);
const feeds = ref<Feed[]>([]);
const loading = ref(true);
const saving = ref("");
const message = ref("");
const error = ref("");
const opmlFile = ref<HTMLInputElement | null>(null);
let stopStatusPolling: (() => void) | null = null;

const schedule = reactive({ rss: 30, pdf: 5, enabled: true });
const recommendation = ref(70);
const aiConfig = reactive({ api_key: "", base_url: "", model: "" });
const prompts = reactive({ system_prompt: "", rss_prompt: "", pdf_prompt: "" });
const newFeed = reactive({ title: "", url: "" });
const feedQuery = ref("");
const editingFeed = ref("");
const feedDraft = reactive({ title: "", url: "" });
const visibleFeeds = computed(() => {
  const q = feedQuery.value.trim().toLowerCase();
  if (!q) return feeds.value;
  return feeds.value.filter(
    (feed) => feed.title.toLowerCase().includes(q) || feed.url.toLowerCase().includes(q),
  );
});
const canWriteAi = computed(() => session.canWriteAi);
const canAdmin = computed(() => session.canAdminTenant);

function showSuccess(value: string) {
  message.value = value;
  error.value = "";
}
function showError(reason: unknown) {
  error.value = reason instanceof Error ? reason.message : t("common.operationFailed");
  message.value = "";
}
async function loadStatus() {
  try {
    status.value = await api<Status>("/api/status");
  } catch {
    // Keep the settings form usable when a background status refresh fails.
  }
}
async function load() {
  loading.value = true;
  try {
    const [config, currentFeeds] = await Promise.all([
      api<Config>("/api/config"),
      api<Feed[]>("/api/feeds"),
      loadStatus(),
    ]);
    feeds.value = currentFeeds;
    schedule.rss = config.schedule?.rss_interval_minutes ?? 30;
    schedule.pdf = config.schedule?.pdf_interval_minutes ?? 5;
    schedule.enabled = config.schedule?.enabled ?? true;
    recommendation.value = config.rss?.interest_score_threshold ?? 70;
    Object.assign(aiConfig, {
      api_key: config.ai?.api_key || "",
      base_url: config.ai?.base_url || "",
      model: config.ai?.model || "",
    });
    Object.assign(prompts, {
      system_prompt: config.ai?.system_prompt || "",
      rss_prompt: config.ai?.rss_prompt || "",
      pdf_prompt: config.ai?.pdf_prompt || "",
    });
  } catch (reason) {
    showError(reason);
  } finally {
    loading.value = false;
  }
}
async function saveSchedule() {
  saving.value = "schedule";
  try {
    await api("/api/settings/schedule", {
      method: "PATCH",
      body: jsonBody({
        rss_interval_minutes: Number(schedule.rss),
        pdf_interval_minutes: Number(schedule.pdf),
        enabled: schedule.enabled,
      }),
    });
    showSuccess(t("settings.scheduleSaved"));
    await loadStatus();
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function saveRecommendation() {
  saving.value = "recommendation";
  try {
    await api("/api/settings/recommendation", {
      method: "PATCH",
      body: jsonBody({ interest_score_threshold: Number(recommendation.value) }),
    });
    showSuccess(t("settings.recommendationSaved"));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function saveAi(test = false) {
  saving.value = test ? "ai-test" : "ai";
  try {
    const result = await api<{ ok?: boolean; message?: string }>(
      test ? "/api/ai-config/test" : "/api/ai-config",
      {
        method: test ? "POST" : "PATCH",
        body: jsonBody(aiConfig),
      },
    );
    showSuccess(result.message || (test ? t("settings.aiTestOk") : t("settings.aiSaved")));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function savePrompts() {
  saving.value = "prompts";
  try {
    await api("/api/config", {
      method: "POST",
      body: jsonBody({ ai: prompts }),
    });
    showSuccess(t("settings.promptsSaved"));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function addFeed() {
  if (!newFeed.url.trim()) return;
  saving.value = "feed";
  try {
    await api("/api/feeds", {
      method: "POST",
      body: jsonBody({ title: newFeed.title, url: newFeed.url }),
    });
    newFeed.title = "";
    newFeed.url = "";
    feeds.value = await api<Feed[]>("/api/feeds");
    showSuccess(t("settings.feedAdded"));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
function startEditFeed(feed: Feed) {
  editingFeed.value = feed.url;
  feedDraft.title = feed.title;
  feedDraft.url = feed.url;
}
function cancelEditFeed() {
  editingFeed.value = "";
}
async function saveFeed(feed: Feed) {
  if (!feedDraft.url.trim()) return;
  saving.value = "feed-edit";
  try {
    await api("/api/feeds", {
      method: "PATCH",
      body: jsonBody({ old_url: feed.url, title: feedDraft.title.trim(), url: feedDraft.url.trim() }),
    });
    feeds.value = await api<Feed[]>("/api/feeds");
    editingFeed.value = "";
    showSuccess(t("settings.feedUpdated"));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function deleteFeed(feed: Feed) {
  if (!confirm(t("settings.feedDeleteConfirm", { name: feed.title || feed.url }))) return;
  try {
    await api(`/api/feeds?url=${encodeURIComponent(feed.url)}`, { method: "DELETE" });
    feeds.value = feeds.value.filter((item) => item.url !== feed.url);
    showSuccess(t("settings.feedDeleted"));
  } catch (reason) {
    showError(reason);
  }
}
async function importOpml(files: FileList | null) {
  const file = files?.[0];
  if (!file) return;
  const form = new FormData();
  form.append("file", file, file.name);
  try {
    const result = await api<{ count: number }>("/api/feeds/import", {
      method: "POST",
      body: form,
    });
    feeds.value = await api<Feed[]>("/api/feeds");
    showSuccess(t("settings.opmlImported", { n: result.count }));
  } catch (reason) {
    showError(reason);
  } finally {
    if (opmlFile.value) opmlFile.value.value = "";
  }
}
async function restoreAll() {
  saving.value = "restore";
  try {
    const deleted = await api<{ items: Array<{ filename: string }> }>("/api/digests/deleted");
    for (const item of deleted.items) {
      await api(`/api/digests/${encodeURIComponent(item.filename)}/restore`, {
        method: "POST",
      });
    }
    showSuccess(deleted.items.length ? t("settings.restored", { n: deleted.items.length }) : t("settings.nothingToRestore"));
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function resetPrivateData() {
  if (!confirm(t("settings.resetConfirm"))) return;
  saving.value = "reset";
  try {
    const result = await api<{ count: number }>("/api/reset", { method: "POST" });
    showSuccess(t("settings.resetDone", { n: result.count }));
    await loadStatus();
  } catch (reason) {
    showError(reason);
  } finally {
    saving.value = "";
  }
}
async function logout() {
  await session.logout();
  await router.replace("/login");
}
onMounted(() => {
  void load();
  // 只在页面可见时刷新状态。
  stopStatusPolling = visibleInterval(() => void loadStatus(), 10000);
});
onBeforeUnmount(() => stopStatusPolling?.());
</script>

<template>
  <section class="page settings-page">
    <header class="page-header"><div><h1>{{ t("settings.title") }}</h1><p>{{ session.principal?.display_name }} · {{ session.principal?.tenant_id }}</p></div></header>
    <div v-if="message" class="banner notice-banner">{{ message }}</div>
    <div v-if="error" class="banner error-banner">{{ error }}</div>
    <div v-if="loading" class="detail-loading"><div class="spinner"></div></div>
    <template v-else>
      <section class="settings-card status-card">
        <div><span>{{ t("settings.statusSchedule") }}</span><strong>{{ status?.enabled ? t("settings.statusRunning") : t("settings.statusPaused") }}</strong></div>
        <div><span>{{ t("settings.statusFeeds") }}</span><strong>{{ status?.feeds_count ?? feeds.length }}</strong></div>
        <div><span>{{ t("settings.statusDigests") }}</span><strong>{{ status?.inbox_summaries ?? "—" }}</strong></div>
        <div><span>{{ t("settings.statusPdf") }}</span><strong>{{ status?.pdf_count ?? "—" }}</strong></div>
        <p>{{ t("settings.lastRun", { t: status?.last_run || t("settings.neverRun") }) }}</p>
      </section>

      <section class="settings-card appearance-card">
        <h2>{{ t("settings.appearance") }}</h2>
        <div class="settings-body"><PreferenceToggles /></div>
      </section>

      <details class="settings-card" open>
        <summary>{{ t("settings.schedule") }}</summary>
        <div class="settings-body">
          <label class="switch-row"><input v-model="schedule.enabled" type="checkbox" />{{ t("settings.scheduleEnabled") }}</label>
          <div class="field-grid">
            <label>{{ t("settings.rssInterval") }}<input v-model.number="schedule.rss" type="number" min="1" /></label>
            <label>{{ t("settings.pdfInterval") }}<input v-model.number="schedule.pdf" type="number" min="1" /></label>
          </div>
          <button class="primary" type="button" :disabled="saving === 'schedule'" @click="saveSchedule">{{ t("settings.saveSchedule") }}</button>
        </div>
      </details>

      <details class="settings-card" open>
        <summary>{{ t("settings.recommendation") }}</summary>
        <div class="settings-body">
          <label>{{ t("settings.threshold") }}<input v-model.number="recommendation" type="number" min="0" max="100" step="1" /></label>
          <button class="primary" type="button" :disabled="saving === 'recommendation'" @click="saveRecommendation">{{ t("settings.saveRecommendation") }}</button>
        </div>
      </details>

      <details v-if="canWriteAi" class="settings-card">
        <summary>{{ t("settings.ai") }}</summary>
        <div class="settings-body">
          <label>API Key<input v-model="aiConfig.api_key" type="password" autocomplete="off" /></label>
          <label>Base URL<input v-model="aiConfig.base_url" type="url" /></label>
          <label>Model<input v-model="aiConfig.model" /></label>
          <div class="button-row">
            <button class="primary" type="button" :disabled="Boolean(saving)" @click="saveAi(false)">{{ t("settings.saveAi") }}</button>
            <button type="button" :disabled="Boolean(saving)" @click="saveAi(true)">{{ t("settings.testAi") }}</button>
          </div>
        </div>
      </details>

      <details v-if="canWriteAi" class="settings-card">
        <summary>{{ t("settings.prompts") }}</summary>
        <div class="settings-body">
          <label>System Prompt<textarea v-model="prompts.system_prompt" rows="3"></textarea></label>
          <label>{{ t("settings.rssPrompt") }}<textarea v-model="prompts.rss_prompt" rows="6"></textarea></label>
          <label>{{ t("settings.pdfPrompt") }}<textarea v-model="prompts.pdf_prompt" rows="6"></textarea></label>
          <button class="primary" type="button" :disabled="saving === 'prompts'" @click="savePrompts">{{ t("settings.savePrompts") }}</button>
        </div>
      </details>

      <details class="settings-card" open>
        <summary>{{ t("settings.feeds", { n: feedQuery ? `${visibleFeeds.length} / ${feeds.length}` : feeds.length }) }}</summary>
        <div class="settings-body">
          <input ref="opmlFile" class="visually-hidden" type="file" tabindex="-1" aria-hidden="true" accept=".opml,.xml,text/xml" @change="importOpml(($event.target as HTMLInputElement).files)" />
          <button type="button" @click="opmlFile?.click()">{{ t("settings.importOpml") }}</button>
          <form class="feed-form" @submit.prevent="addFeed">
            <input v-model="newFeed.title" :placeholder="t('settings.feedName')" />
            <input v-model="newFeed.url" type="url" required placeholder="RSS URL" />
            <button class="primary" type="submit" :disabled="saving === 'feed'">{{ t("settings.addFeed") }}</button>
          </form>
          <input
            v-if="feeds.length > 5"
            v-model="feedQuery"
            type="search"
            :placeholder="t('settings.feedFilter')"
            :aria-label="t('settings.feedFilterAria')"
          />
          <div class="feed-list">
            <template v-for="feed in visibleFeeds" :key="feed.url">
              <form v-if="editingFeed === feed.url" class="feed-edit" @submit.prevent="saveFeed(feed)">
                <input v-model="feedDraft.title" :placeholder="t('settings.feedNameEdit')" :aria-label="t('settings.feedNameAria')" />
                <input v-model="feedDraft.url" type="url" required placeholder="RSS URL" :aria-label="t('settings.feedUrlAria')" />
                <div class="button-row">
                  <button class="primary" type="submit" :disabled="saving === 'feed-edit'">{{ t("common.save") }}</button>
                  <button type="button" @click="cancelEditFeed">{{ t("common.cancel") }}</button>
                </div>
              </form>
              <div v-else>
                <span><strong>{{ feed.title || t("settings.feedUnnamed") }}</strong><small>{{ feed.url }}</small></span>
                <span class="feed-actions">
                  <button type="button" @click="startEditFeed(feed)">{{ t("common.edit") }}</button>
                  <button class="danger-text" type="button" @click="deleteFeed(feed)">{{ t("common.delete") }}</button>
                </span>
              </div>
            </template>
            <p v-if="feedQuery && !visibleFeeds.length" class="feed-empty">{{ t("settings.feedNoMatch", { q: feedQuery }) }}</p>
          </div>
        </div>
      </details>

      <section class="settings-card danger-zone">
        <h2>{{ t("settings.data") }}</h2>
        <div class="button-row">
          <button type="button" :disabled="saving === 'restore'" @click="restoreAll">{{ t("settings.restoreAll") }}</button>
          <button v-if="canAdmin" class="danger" type="button" :disabled="saving === 'reset'" @click="resetPrivateData">{{ t("settings.reset") }}</button>
          <button type="button" @click="logout">{{ t("settings.logout") }}</button>
        </div>
        <small>{{ t("settings.sessionExpires", { t: session.principal ? formatDateTime(session.principal.expires_at) : "—" }) }}</small>
      </section>
    </template>
  </section>
</template>
