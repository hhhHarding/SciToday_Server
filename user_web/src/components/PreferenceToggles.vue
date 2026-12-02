<script setup lang="ts">
import { locale, setLocale, t, type Locale } from "../i18n";
import { setThemeMode, themeMode, type ThemeMode } from "../theme";

/** compact：侧栏/登录页里的图标按钮；否则带文字标签（设置页）。 */
defineProps<{ compact?: boolean }>();

const themes: Array<{ value: ThemeMode; icon: string; label: () => string }> = [
  { value: "light", icon: "☀", label: () => t("prefs.themeLight") },
  { value: "dark", icon: "☾", label: () => t("prefs.themeDark") },
  { value: "system", icon: "◐", label: () => t("prefs.themeSystem") },
];
const languages: Array<{ value: Locale; short: string; label: string }> = [
  { value: "zh", short: "中", label: "中文" },
  { value: "en", short: "EN", label: "English" },
];
</script>

<template>
  <div class="pref-toggles" :class="{ compact }">
    <div class="pref-row">
      <span v-if="!compact" class="pref-label">{{ t("prefs.theme") }}</span>
      <div class="segmented pref-segmented" role="group" :aria-label="t('prefs.theme')">
        <button
          v-for="item in themes"
          :key="item.value"
          type="button"
          :class="{ active: themeMode === item.value }"
          :aria-pressed="themeMode === item.value"
          :title="item.label()"
          @click="setThemeMode(item.value)"
        >
          <span aria-hidden="true">{{ item.icon }}</span>
          <span :class="compact ? 'visually-hidden' : ''">{{ item.label() }}</span>
        </button>
      </div>
    </div>
    <div class="pref-row">
      <span v-if="!compact" class="pref-label">{{ t("prefs.language") }}</span>
      <div class="segmented pref-segmented" role="group" :aria-label="t('prefs.language')">
        <button
          v-for="item in languages"
          :key="item.value"
          type="button"
          :lang="item.value === 'zh' ? 'zh-CN' : 'en'"
          :class="{ active: locale === item.value }"
          :aria-pressed="locale === item.value"
          :title="item.label"
          @click="setLocale(item.value)"
        >{{ compact ? item.short : item.label }}</button>
      </div>
    </div>
    <small v-if="!compact" class="pref-note">{{ t("prefs.languageNote") }}</small>
  </div>
</template>
