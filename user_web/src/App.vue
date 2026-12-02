<script setup lang="ts">
import { t } from "./i18n";
import { useSessionStore } from "./stores/session";

const session = useSessionStore();
</script>

<template>
  <div v-if="!session.checked" class="splash">
    <div class="brand large"><strong>Sci</strong><span>Today</span></div>
    <div class="spinner" :aria-label="t('common.loading')"></div>
  </div>
  <RouterView v-else />
</template>
