/**
 * Fast-proxy URL scheme:  /fp/<cap>/<scheme>/<host[:port]>/<path>?<query>
 * Keeping the target path as a real path means relative URLs resolve
 * naturally in the browser without any rewriting.
 */
export const FP = "/fp/";
export const WS_PATH = "/fw/";

export function proxyPrefix(cap: string) { return `${FP}${cap}/`; }

export function encodeProxyUrl(prefix: string, target: string | URL): string {
  const u = typeof target === "string" ? new URL(target) : target;
  const scheme = u.protocol.slice(0, -1);
  return `${prefix}${scheme}/${u.host}${u.pathname}${u.search}${u.hash}`;
}

const REST_RE = /^(https?)\/([^/?#]+)([^#]*)/i;

/** Decodes the part after /fp/<cap>/ (path + search) into a target URL. */
export function decodeProxyRest(rest: string): URL | null {
  const m = REST_RE.exec(rest);
  if (!m) return null;
  let tail = m[3] || "/";
  if (!tail.startsWith("/")) tail = "/" + tail; // "?q" -> "/?q"
  try { return new URL(`${m[1].toLowerCase()}://${m[2]}${tail}`); } catch { return null; }
}

/** Parses a full request path /fp/<cap>/... */
export function parseProxyPath(path: string): { cap: string; target: URL | null } | null {
  if (!path.startsWith(FP)) return null;
  const after = path.slice(FP.length);
  const slash = after.indexOf("/");
  if (slash < 0) return { cap: after.split("?")[0], target: null };
  return { cap: after.slice(0, slash), target: decodeProxyRest(after.slice(slash + 1)) };
}

const PASSTHROUGH = /^(#|data:|blob:|javascript:|about:|mailto:|tel:|sms:|intent:|chrome:|ws:|wss:)/i;

/** Rewrites one URL found in a document whose (target) base URL is `base`. */
export function rewriteUrl(raw: string, base: URL, prefix: string): string {
  const s = raw.trim();
  if (!s || PASSTHROUGH.test(s)) return raw;
  if (s.startsWith(prefix)) return raw; // already proxied
  let u: URL;
  try { u = new URL(s, base); } catch { return raw; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return raw;
  return encodeProxyUrl(prefix, u);
}

/** srcset: "a.png 1x, b.png 2x" (URLs may themselves contain commas). */
export function rewriteSrcset(value: string, base: URL, prefix: string): string {
  const out: string[] = [];
  let i = 0;
  const n = value.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(value[i])) i++;
    if (i >= n) break;
    let start = i;
    while (i < n && !/\s/.test(value[i])) i++;
    let url = value.slice(start, i);
    let trailingComma = false;
    if (url.endsWith(",")) { url = url.replace(/,+$/, ""); trailingComma = true; }
    let desc = "";
    if (!trailingComma) {
      start = i;
      while (i < n && value[i] !== ",") i++;
      desc = value.slice(start, i).trim();
    }
    out.push(desc ? `${rewriteUrl(url, base, prefix)} ${desc}` : rewriteUrl(url, base, prefix));
  }
  return out.join(", ");
}
