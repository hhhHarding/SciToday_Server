import { afterEach, describe, expect, it } from "vitest";
import en from "./en";
import { dateLocale, format, locale, setLocale, t } from "./index";
import zh from "./zh";

afterEach(() => {
  setLocale("zh");
  localStorage.clear();
});

describe("i18n", () => {
  it("interpolates named parameters and keeps unknown placeholders", () => {
    expect(format("共 {n} 篇，{missing}", { n: 3 })).toBe("共 3 篇，{missing}");
    expect(format("no params")).toBe("no params");
  });

  it("switches language, persists it and updates <html lang>", () => {
    expect(t("nav.messages")).toBe(zh["nav.messages"]);
    setLocale("en");
    expect(locale.value).toBe("en");
    expect(t("nav.messages")).toBe("Feeds");
    expect(localStorage.getItem("scitoday:locale")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(dateLocale()).toBe("en-US");
    setLocale("zh");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("has a non-empty English string for every Chinese key", () => {
    for (const key of Object.keys(zh) as Array<keyof typeof zh>) {
      expect(en[key], key).toBeTruthy();
    }
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it("keeps the same placeholders in both languages", () => {
    const names = (text: string) => (text.match(/\{\w+\}/g) || []).sort().join(",");
    for (const key of Object.keys(zh) as Array<keyof typeof zh>) {
      expect(names(en[key]), key).toBe(names(zh[key]));
    }
  });
});
