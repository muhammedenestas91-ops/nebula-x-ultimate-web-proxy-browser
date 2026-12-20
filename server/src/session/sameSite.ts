/**
 * Approximate registrable-domain ("site") computation without shipping the
 * full Public Suffix List: handles common multi-label public suffixes.
 */
const MULTI = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.tr", "org.tr", "net.tr", "gov.tr", "edu.tr", "gen.tr", "web.tr",
  "com.au", "net.au", "org.au", "co.jp", "ne.jp", "or.jp", "co.kr", "com.br", "com.cn", "com.mx", "co.in", "co.nz",
  "com.ar", "com.sg", "com.hk", "co.za", "com.tw", "github.io", "gitlab.io", "pages.dev", "vercel.app", "netlify.app",
  "herokuapp.com", "appspot.com", "blogspot.com", "cloudfront.net", "azurewebsites.net", "firebaseapp.com", "web.app",
]);

export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (/^[\d.]+$/.test(h) || h.includes(":")) return h; // IP literal
  const labels = h.split(".");
  if (labels.length <= 2) return h;
  const last2 = labels.slice(-2).join(".");
  if (MULTI.has(last2)) return labels.slice(-3).join(".");
  const last3 = labels.slice(-3).join(".");
  if (MULTI.has(last3) && labels.length >= 4) return labels.slice(-4).join(".");
  return last2;
}

export type FetchSite = "same-origin" | "same-site" | "cross-site" | "none";

export function fetchSite(initiator: URL | null, target: URL): FetchSite {
  if (!initiator) return "none";
  if (initiator.origin === target.origin) return "same-origin";
  const schemeOk = initiator.protocol.replace("ws", "http") === target.protocol.replace("ws", "http");
  if (schemeOk && siteOf(initiator.hostname) === siteOf(target.hostname)) return "same-site";
  return "cross-site";
}

/** tough-cookie sameSiteContext for a request. */
export function sameSiteContext(site: FetchSite, isTopLevelNavigation: boolean, method: string): "strict" | "lax" | "none" {
  if (site === "none" || site === "same-origin" || site === "same-site") return "strict";
  if (isTopLevelNavigation && (method === "GET" || method === "HEAD")) return "lax";
  return "none";
}
