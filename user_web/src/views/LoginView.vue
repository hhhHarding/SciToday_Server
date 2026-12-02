<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError } from "../api";
import PreferenceToggles from "../components/PreferenceToggles.vue";
import { t } from "../i18n";
import { useSessionStore } from "../stores/session";

const token = ref("");
const error = ref("");
const loading = ref(false);
const session = useSessionStore();
const route = useRoute();
const router = useRouter();

async function submit() {
  const value = token.value.trim();
  if (!value) {
    error.value = t("login.tokenRequired");
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    await session.login(value);
    token.value = "";
    const target =
      typeof route.query.redirect === "string" && route.query.redirect.startsWith("/")
        ? route.query.redirect
        : "/messages";
    await router.replace(target);
  } catch (reason) {
    if (reason instanceof ApiError && reason.status === 429) {
      error.value = t("login.tooMany", { s: reason.retryAfter || 60 });
    } else {
      error.value = t("login.invalid");
    }
  } finally {
    token.value = "";
    loading.value = false;
  }
}
</script>

<template>
  <main class="login-page">
    <div class="login-prefs"><PreferenceToggles compact /></div>
    <section class="login-card">
      <div class="brand large"><strong>Sci</strong><span>Today</span></div>
      <h1>{{ t("login.heading") }}</h1>
      <p>{{ t("login.intro") }}</p>
      <form @submit.prevent="submit">
        <label for="tenant-token">{{ t("login.tokenLabel") }}</label>
        <input
          id="tenant-token"
          v-model="token"
          type="password"
          autocomplete="off"
          spellcheck="false"
          placeholder="rssai_tk_…"
          :disabled="loading"
        />
        <div v-if="error" class="form-error" role="alert">{{ error }}</div>
        <button class="primary wide" type="submit" :disabled="loading">
          {{ loading ? t("login.verifying") : t("login.submit") }}
        </button>
      </form>
      <small>{{ t("login.footnote") }}</small>
    </section>
  </main>
</template>
