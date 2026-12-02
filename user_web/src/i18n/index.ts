import { ref } from "vue";
import en from "./en";
import zh from "./zh";

/**
 * 界面语言（只影响网页自身的文案；抓取/AI 生成的文章内容保持原样）。
 * t() 读取响应式的 locale，在模板和 computed 里调用即可随切换自动更新；
 * 在事件回调里生成的提示（toast 等）按当时的语言固定下来。
 */
export type Locale = "zh" | "en";
export type MessageKey = keyof typeof zh;
export type Messages = Record<MessageKey, string>;
type Params = Record<string, string | number>;

const STORAGE_KEY = "scitoday:locale";
const dictionaries: Record<Locale, Messages> = { zh, en };

function readSaved(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    // localStorage 不可用（隐私模式等）时退回默认语言。
  }
  return "zh";
}

export const locale = ref<Locale>(readSaved());

export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function t(key: MessageKey, params?: Params): string {
  const template = dictionaries[locale.value][key] ?? zh[key] ?? key;
  return format(template, params);
}

/** 给 Date#toLocaleString 等使用的 BCP 47 标签。 */
export function dateLocale(): string {
  return locale.value === "en" ? "en-US" : "zh-CN";
}

export function formatDateTime(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleString(dateLocale());
}

export function applyLocale(): void {
  document.documentElement.lang = locale.value === "en" ? "en" : "zh-CN";
}

export function setLocale(next: Locale): void {
  locale.value = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 保存失败只影响下次打开时的默认值。
  }
  applyLocale();
}
