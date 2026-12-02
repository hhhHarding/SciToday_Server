import { computed, ref } from "vue";

/**
 * 白天/夜晚模式。"system" 时不设置 data-theme，由 styles.css 里的 prefers-color-scheme 决定，
 * 这样首屏在 JS 执行前就是正确的配色；用户手动选择后写入 <html data-theme="light|dark">。
 */
export type ThemeMode = "system" | "light" | "dark";

const STORAGE_KEY = "scitoday:theme";
const query = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-color-scheme: dark)")
  : null;

function readSaved(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // ignore
  }
  return "system";
}

export const themeMode = ref<ThemeMode>(readSaved());
const systemDark = ref(Boolean(query?.matches));
query?.addEventListener?.("change", (event) => {
  systemDark.value = event.matches;
  syncThemeColor();
});

export const resolvedTheme = computed<"light" | "dark">(() =>
  themeMode.value === "system" ? (systemDark.value ? "dark" : "light") : themeMode.value,
);

function syncThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  // 与 styles.css 中 --background 保持一致。
  meta?.setAttribute("content", resolvedTheme.value === "dark" ? "#131416" : "#f6f7f9");
}

export function applyTheme(): void {
  const root = document.documentElement;
  if (themeMode.value === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", themeMode.value);
  syncThemeColor();
}

export function setThemeMode(mode: ThemeMode): void {
  themeMode.value = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
  applyTheme();
}
