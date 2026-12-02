<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import { formatDateTime, t, type MessageKey } from "../i18n";
import type { InterestProfile, WeightedTerm } from "../types";

const props = defineProps<{ storageKey: string }>();
const profile = ref<InterestProfile | null>(null);
const loading = ref(true);
const error = ref("");
// 默认折叠，避免每次进推荐页都要先滚过画像；展开状态会记住。
const open = ref(localStorage.getItem(props.storageKey) === "open");

const sections = computed(() => {
  const data = profile.value?.profile;
  if (!data) return [];
  const list: Array<{ label: MessageKey; terms: WeightedTerm[] }> = [
    { label: "profile.topics", terms: data.topics },
    { label: "profile.keywords", terms: data.keywords },
    { label: "profile.methods", terms: data.methods },
    { label: "profile.journals", terms: data.journals },
  ];
  return list.filter((section) => section.terms?.length);
});
const generatedAt = computed(() => {
  const ts = profile.value?.generated_ts;
  return ts ? formatDateTime(ts) : "";
});

function weightStyle(term: WeightedTerm) {
  // 权重 0–100 映射为标签底色深浅，便于一眼看出主次。
  const strength = Math.round(12 + Math.max(0, Math.min(100, term.weight)) * 0.3);
  return { background: `color-mix(in srgb, var(--primary) ${strength}%, var(--surface))` };
}

function toggle(event: Event) {
  open.value = (event.target as HTMLDetailsElement).open;
  localStorage.setItem(props.storageKey, open.value ? "open" : "closed");
}

async function load() {
  loading.value = true;
  try {
    const result = await api<InterestProfile | Record<string, never>>("/api/interest-profile");
    profile.value = "profile" in result && result.profile ? (result as InterestProfile) : null;
    error.value = "";
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : t("profile.loadFailed");
  } finally {
    loading.value = false;
  }
}

onMounted(load);
defineExpose({ load });
</script>

<template>
  <details class="settings-card profile-card" :open="open" @toggle="toggle">
    <summary>
      <span>{{ t("profile.title") }}</span>
      <small v-if="profile">{{ t("profile.version", { v: profile.version, n: profile.active_count }) }}</small>
    </summary>
    <div class="settings-body">
      <p class="profile-hint">{{ t("profile.hint") }}</p>
      <div v-if="loading" class="profile-empty">{{ t("profile.loading") }}</div>
      <div v-else-if="error" class="form-error">{{ error }}</div>
      <div v-else-if="!profile" class="profile-empty">{{ t("profile.empty") }}</div>
      <template v-else>
        <p v-if="profile.profile.summary" class="profile-summary">{{ profile.profile.summary }}</p>
        <div v-for="section in sections" :key="section.label" class="profile-section">
          <span>{{ t(section.label) }}</span>
          <div class="profile-terms">
            <span
              v-for="term in section.terms"
              :key="term.name"
              class="profile-term"
              :style="weightStyle(term)"
              :title="t('profile.weight', { n: Math.round(term.weight) })"
            >{{ term.name }}</span>
          </div>
        </div>
        <div v-if="profile.profile.exploration_directions?.length" class="profile-section">
          <span>{{ t("profile.exploration") }}</span>
          <ul>
            <li v-for="item in profile.profile.exploration_directions" :key="item">{{ item }}</li>
          </ul>
        </div>
        <small v-if="generatedAt" class="profile-meta">{{ t("profile.updatedAt", { t: generatedAt }) }}</small>
      </template>
    </div>
  </details>
</template>
