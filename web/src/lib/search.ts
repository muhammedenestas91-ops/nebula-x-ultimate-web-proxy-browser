/**
 * Search Provider Adapters. Each provider only builds the URL the user's own
 * query goes to; NEBULA X never sends automated queries, never fetches
 * remote suggestion APIs and never scrapes result pages.
 */
export interface SearchProvider {
  id: string;
  name: string;
  keyword: string;
  homepage: string;
  color: string;
  /** The provider's own favicon, loaded through the proxy to identify it in the UI. */
  icon: string;
  searchUrl(query: string): string;
}

const q = (s: string) => encodeURIComponent(s);

export const SEARCH_PROVIDERS: SearchProvider[] = [
  { id: "google", name: "Google", keyword: "g", homepage: "https://www.google.com/", color: "#4285F4", icon: "https://www.google.com/favicon.ico", searchUrl: (s) => `https://www.google.com/search?q=${q(s)}` },
  { id: "bing", name: "Bing", keyword: "b", homepage: "https://www.bing.com/", color: "#00A4EF", icon: "https://www.bing.com/favicon.ico", searchUrl: (s) => `https://www.bing.com/search?q=${q(s)}` },
  { id: "duckduckgo", name: "DuckDuckGo", keyword: "d", homepage: "https://duckduckgo.com/", color: "#DE5833", icon: "https://duckduckgo.com/favicon.ico", searchUrl: (s) => `https://duckduckgo.com/?q=${q(s)}` },
  { id: "brave", name: "Brave Search", keyword: "br", homepage: "https://search.brave.com/", color: "#FB542B", icon: "https://search.brave.com/favicon.ico", searchUrl: (s) => `https://search.brave.com/search?q=${q(s)}` },
  { id: "yahoo", name: "Yahoo", keyword: "y", homepage: "https://search.yahoo.com/", color: "#6001D2", icon: "https://search.yahoo.com/favicon.ico", searchUrl: (s) => `https://search.yahoo.com/search?p=${q(s)}` },
  { id: "startpage", name: "Startpage", keyword: "sp", homepage: "https://www.startpage.com/", color: "#6573FF", icon: "https://www.startpage.com/favicon.ico", searchUrl: (s) => `https://www.startpage.com/sp/search?query=${q(s)}` },
];

export function getProvider(id: string): SearchProvider {
  return SEARCH_PROVIDERS.find((p) => p.id === id) ?? SEARCH_PROVIDERS[0];
}

export function providerByKeyword(kw: string): SearchProvider | undefined {
  const k = kw.toLowerCase();
  return SEARCH_PROVIDERS.find((p) => p.keyword === k || p.id === k);
}

/** Alternatives offered when a provider asks for human verification. */
export function alternativeProviders(current: string): SearchProvider[] {
  return SEARCH_PROVIDERS.filter((p) => p.id !== current);
}

/** Extracts the query from a known provider's result URL (used for "search elsewhere"). */
export function queryFromSearchUrl(url: string): { provider: string; query: string } | null {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, "");
    const get = (k: string) => u.searchParams.get(k);
    if (h.endsWith("google.com") && (u.pathname === "/search" || u.pathname.startsWith("/sorry"))) {
      const cont = get("continue");
      if (cont) { const inner = queryFromSearchUrl(cont); if (inner) return inner; }
      return get("q") ? { provider: "google", query: get("q")! } : null;
    }
    if (h === "bing.com" && get("q")) return { provider: "bing", query: get("q")! };
    if ((h === "duckduckgo.com" || h === "html.duckduckgo.com") && get("q")) return { provider: "duckduckgo", query: get("q")! };
    if (h === "search.brave.com" && get("q")) return { provider: "brave", query: get("q")! };
    if (h === "search.yahoo.com" && get("p")) return { provider: "yahoo", query: get("p")! };
    if (h === "startpage.com" && get("query")) return { provider: "startpage", query: get("query")! };
  } catch { /* ignore */ }
  return null;
}

/**
 * After a human-verification page in Fast mode, the URL to retry in the Compatibility engine,
 * where the user can complete the check themselves (Google's /sorry page carries the original
 * request in `continue`). Returns null when no retry applies.
 */
export function challengeRetryUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname.startsWith("/sorry")) {
      const cont = u.searchParams.get("continue");
      if (cont && /^https?:\/\//.test(cont)) return cont;
    }
    return url;
  } catch { return null; }
}
