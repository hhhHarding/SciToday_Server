<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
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
  const list: Array<{ label: string; terms: WeightedTerm[] }> = [
    { label: "研究主题", terms: data.topics },
    { label: "关键词", terms: data.keywords },
    { label: "研究方法", terms: data.methods },
    { label: "常读期刊", terms: data.journals },
  ];
  return list.filter((section) => section.terms?.length);
});
const generatedAt = computed(() => {
  const ts = profile.value?.generated_ts;
  return ts ? new Date(ts * 1000).toLocaleString() : "";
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
    error.value = failure instanceof Error ? failure.message : "兴趣画像加载失败";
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
      <span>你的兴趣画像</span>
      <small v-if="profile">第 {{ profile.version }} 版 · 基于 {{ profile.active_count }} 篇反馈</small>
    </summary>
    <div class="settings-body">
      <p class="profile-hint">
        推荐按这份画像打分：<strong>AI推荐</strong>与画像高度相关；<strong>AI探索</strong>是与已有兴趣相邻的新方向。
        标记“感兴趣/不喜欢”、阅读文章都会影响下一版画像。
      </p>
      <div v-if="loading" class="profile-empty">正在加载…</div>
      <div v-else-if="error" class="form-error">{{ error }}</div>
      <div v-else-if="!profile" class="profile-empty">
        还没有兴趣画像。多标记几篇“★ 感兴趣”或“⊘ 不喜欢”，系统会自动生成。
      </div>
      <template v-else>
        <p v-if="profile.profile.summary" class="profile-summary">{{ profile.profile.summary }}</p>
        <div v-for="section in sections" :key="section.label" class="profile-section">
          <span>{{ section.label }}</span>
          <div class="profile-terms">
            <span
              v-for="term in section.terms"
              :key="term.name"
              class="profile-term"
              :style="weightStyle(term)"
              :title="`权重 ${Math.round(term.weight)}`"
            >{{ term.name }}</span>
          </div>
        </div>
        <div v-if="profile.profile.exploration_directions?.length" class="profile-section">
          <span>探索方向</span>
          <ul>
            <li v-for="item in profile.profile.exploration_directions" :key="item">{{ item }}</li>
          </ul>
        </div>
        <small v-if="generatedAt" class="profile-meta">更新于 {{ generatedAt }}</small>
      </template>
    </div>
  </details>
</template>
