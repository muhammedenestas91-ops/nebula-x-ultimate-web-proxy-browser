import { getProvider, providerByKeyword } from "./search.ts";

export type ParsedInput = { kind: "url"; url: string } | { kind: "search"; query: string; provider: string; url: string };

const TLDISH = /^[^\s/?#@]+\.[a-z\u00a1-\uffff][a-z0-9\u00a1-\uffff-]{1,62}\.?(:\d{1,5})?([/?#].*)?$/i;
const HOSTPORT = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])(:\d{1,5})?([/?#].*)?$/i;

/** Decides whether the address bar input is a URL or a search query. */
export function parseInput(raw: string, defaultProvider: string): ParsedInput | null {
  const input = raw.trim();
  if (!input) return null;
  const search = (query: string, provider = defaultProvider): ParsedInput => ({ kind: "search", query, provider, url: getProvider(provider).searchUrl(query) });

  if (input.startsWith("?")) return search(input.slice(1).trim());
  const kw = /^@(\S+)\s+(.+)$/.exec(input);
  if (kw) {
    const p = providerByKeyword(kw[1]);
    if (p) return search(kw[2], p.id);
  }
  if (/^https?:\/\//i.test(input)) {
    try { return { kind: "url", url: new URL(input).href }; } catch { return search(input); }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(input) && !/^[^\s:]+:\d/.test(input) && !/^localhost:/i.test(input)) {
    // other schemes (javascript:, file:, chrome:) are never navigated to
    return search(input);
  }
  if (!/\s/.test(input) && (TLDISH.test(input) || HOSTPORT.test(input))) {
    try {
      const u = new URL(`https://${input}`);
      if (u.hostname.includes(".") || HOSTPORT.test(input)) return { kind: "url", url: u.href };
    } catch { /* fallthrough */ }
  }
  return search(input);
}

export interface SuggestionSource { title: string; url: string; visits?: number; lastVisit?: number; kind: "history" | "bookmark" | "tab" | "tile"; tabId?: string }
export interface Suggestion extends SuggestionSource { score: number }

const norm = (s: string) => s.toLowerCase().replace(/^https?:\/\/(www\.)?/, "");

/** Local-only suggestions: history (frecency), bookmarks, open tabs and quick tiles. */
export function rankSuggestions(query: string, sources: SuggestionSource[], limit = 8, now = Date.now()): Suggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/);
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const s of sources) {
    const u = norm(s.url);
    const t = s.title.toLowerCase();
    if (!terms.every((term) => u.includes(term) || t.includes(term))) continue;
    let score = 0;
    if (u.startsWith(q)) score += 60;
    else if (u.split("/")[0].includes(q)) score += 35;
    if (t.startsWith(q)) score += 25;
    score += { tab: 30, bookmark: 25, tile: 15, history: 0 }[s.kind];
    if (s.visits) score += Math.min(40, Math.log2(1 + s.visits) * 10);
    if (s.lastVisit) {
      const days = (now - s.lastVisit) / 86_400_000;
      score += days < 1 ? 20 : days < 7 ? 12 : days < 30 ? 5 : 0;
    }
    const key = s.kind === "tab" ? `tab:${s.tabId}` : u;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...s, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Inline completion for the top suggestion (only host-prefix matches). */
export function inlineCompletion(query: string, top?: Suggestion): string | null {
  if (!top || !query || /\s/.test(query)) return null;
  const host = norm(top.url).split(/[/?#]/)[0];
  return host.startsWith(query.toLowerCase()) && host.length > query.length ? host : null;
}

export function displayUrl(url: string | null): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    const shown = (u.host + (u.pathname === "/" ? "" : u.pathname) + u.search + u.hash).replace(/^www\./, "");
    // Only https is implied; plain http stays visible (and round-trips through the address bar).
    return u.protocol === "https:" ? shown : `${u.protocol}//${shown}`;
  } catch { return url; }
}

export function hostOf(url: string | null): string {
  if (!url) return "";
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
