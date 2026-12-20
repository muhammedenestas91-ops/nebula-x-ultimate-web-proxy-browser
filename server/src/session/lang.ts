/**
 * The UI language each browsing session last reported (POST /api/lang). NEBULA X's own pages inside a tab (error
 * pages) use it when they are served from a separate content origin, where the UI's language cookie is not sent.
 * Kept in memory, bounded; a missing entry falls back to the browser's Accept-Language.
 */
export type Lang = "tr" | "en";

const MAX = 20_000;
const langs = new Map<string, Lang>();

export function setSessionLang(sid: string, lang: Lang): void {
  langs.delete(sid);
  langs.set(sid, lang);
  if (langs.size > MAX) langs.delete(langs.keys().next().value!);
}

export function getSessionLang(sid: string): Lang | undefined {
  return langs.get(sid);
}
