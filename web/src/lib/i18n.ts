import { useCallback } from "react";
import { getState, useStore } from "./store.ts";
import { TR } from "./i18n.tr.ts";

export type Lang = "tr" | "en";
export type Vars = Record<string, string | number>;

/**
 * English source strings are the keys; Turkish is looked up in TR. `{name}` placeholders are
 * filled from `vars`. A missing Turkish entry falls back to English (tests/unit/i18n.test.ts
 * fails the build when a key used in the UI has no translation).
 */
export function translate(lang: Lang, text: string, vars?: Vars): string {
  const s = lang === "tr" ? TR[text] ?? text : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** For code outside React components (toasts, notices): uses the current language. */
export function tr(text: string, vars?: Vars): string {
  return translate(getState().settings.language ?? "tr", text, vars);
}

/** For components: re-renders when the language changes. */
export function useT() {
  const lang = useStore((s) => s.settings.language ?? "tr");
  return useCallback((text: string, vars?: Vars) => translate(lang, text, vars), [lang]);
}

export function currentLang(): Lang {
  return getState().settings.language ?? "tr";
}

/** BCP 47 locale for dates and numbers in the current language. */
export function locale(): string {
  return currentLang() === "tr" ? "tr-TR" : "en-US";
}

/** A tab's label: empty tabs are named in the current language, pages keep their own title. */
export function tabTitle(t: { url: string | null; title: string; incognito?: boolean }): string {
  return t.url ? t.title : tr(t.incognito ? "Incognito Tab" : "New Tab");
}
