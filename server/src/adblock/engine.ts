import { getDomain } from "tldts";

/**
 * Content blocker for AdGuard / Adblock Plus filter lists.
 *
 * Supported: network rules (`||host^`, plain and wildcard patterns, `|` anchors, `^` separators), exceptions (`@@`),
 * the options third-party / ~third-party, domain=, important, the resource types, redirect (a blocked script is
 * answered with an empty one), and the page-level exceptions $document / $urlblock / $elemhide / $generichide.
 * Element hiding: `##selector`, `site##selector` and `#@#` exceptions.
 *
 * Scriptlet rules (`site#%#//scriptlet('name', …)`, their `#@%#` exceptions and `$jsinject`) are collected for the native
 * apps, which run NEBULA X's own implementation of the scriptlets named in SCRIPTLET_NAMES (raw JavaScript rules never).
 * Not supported, so those rules are skipped rather than guessed at: regular-expression rules, generic scriptlets,
 * extended CSS (`#?#`, `#$#`), and options that rewrite requests (removeparam, csp, header, replace, cookie, ...).
 */

export type ResourceType = "document" | "subdocument" | "script" | "stylesheet" | "image" | "media" | "font" | "xmlhttprequest" | "websocket" | "ping" | "object" | "other";

const TYPES = new Set<ResourceType>(["subdocument", "script", "stylesheet", "image", "media", "font", "xmlhttprequest", "websocket", "ping", "object", "other"]);
const TYPE_ALIAS: Record<string, ResourceType> = { css: "stylesheet", xhr: "xmlhttprequest", frame: "subdocument", "object-subrequest": "object" };
/** Options that only label a rule or are harmless to ignore. */
const IGNORED_OPTS = new Set(["match-case"]);

/**
 * Scriptlets the native apps run (native/scriptlets.js has the code; keep the two lists the same). Rules naming any
 * other scriptlet, and raw JavaScript rules, are skipped: no code from a downloaded list is ever run.
 */
export const SCRIPTLET_NAMES: ReadonlySet<string> = new Set([
  "set-constant", "json-prune", "json-prune-fetch-response", "json-prune-xhr-response", "abort-on-property-read",
  "abort-on-property-write", "abort-current-inline-script", "prevent-fetch", "prevent-xhr", "prevent-window-open",
  "prevent-setTimeout", "prevent-setInterval", "adjust-setTimeout", "adjust-setInterval", "remove-attr", "remove-class",
  "set-cookie", "set-local-storage-item", "set-session-storage-item",
]);

/** `//scriptlet('name', 'arg', …)` → its arguments (a backslash escapes only the quote character); null if malformed. */
export function parseScriptlet(body: string): string[] | null {
  const head = "//scriptlet(";
  if (!body.startsWith(head) || !body.endsWith(")")) return null;
  const inner = body.slice(head.length, -1);
  const args: string[] = [];
  const space = (c: string) => c === " " || c === "\t";
  let i = 0;
  for (;;) {
    while (i < inner.length && space(inner[i])) i++;
    if (i >= inner.length) break;
    const q = inner[i];
    if (q !== "'" && q !== '"') return null;
    i++;
    let arg = "";
    let closed = false;
    while (i < inner.length) {
      const c = inner[i];
      if (c === "\\" && i + 1 < inner.length && inner[i + 1] === q) { arg += q; i += 2; continue; }
      if (c === q) { closed = true; i++; break; }
      arg += c;
      i++;
    }
    if (!closed) return null;
    args.push(arg);
    while (i < inner.length && space(inner[i])) i++;
    if (i >= inner.length) break;
    if (inner[i] !== ",") return null;
    i++;
  }
  return args;
}

interface NetRule {
  re: Matcher | null; // null: host-anchored rule that matches the whole host (`||host^`)
  host: string | null;
  exception: boolean;
  important: boolean;
  thirdParty: boolean | null;
  types: Set<ResourceType> | null;
  notTypes: Set<ResourceType> | null;
  domains: string[] | null;
  notDomains: string[] | null;
  redirect: boolean;
  /** Page-level exception flags (only with exception rules). */
  page: { document?: boolean; urlblock?: boolean; elemhide?: boolean; generichide?: boolean; jsinject?: boolean } | null;
}

export interface MatchRequest {
  url: string; // absolute URL of the request
  type: ResourceType;
  pageHost: string | null; // host of the page that made it (the page itself for navigations)
}

export interface MatchResult { blocked: boolean; redirect: boolean; rule?: string }

/**
 * Filter patterns (`*` wildcards, `^` separators, `|` anchors) are matched by a small glob matcher instead of
 * regular expressions: every pattern runs in time proportional to the URL length times the pattern length, so no
 * rule (and no crafted URL) can make the server backtrack for seconds.
 */
interface Matcher { test(s: string): boolean }

const CARET = 94; // `^` in a pattern part: one character that is not a letter, digit, _ . % - ; or the end of the URL

/** Characters a `^` separator may not match: [A-Za-z0-9_.%-]. */
function isWordish(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 46 || c === 37 || c === 45;
}

/** Tries one `*`-free part of a pattern at position p; returns where it ends, or -1. */
function matchSegment(seg: string, s: string, p: number): number {
  let i = p;
  for (let k = 0; k < seg.length; k++) {
    const a = seg.charCodeAt(k);
    if (i >= s.length) {
      if (a !== CARET) return -1; // only `^` may match the end of the URL
      continue;
    }
    const c = s.charCodeAt(i);
    if (a === CARET) { if (isWordish(c)) return -1; }
    else if (c !== a) return -1;
    i++;
  }
  return i;
}

/** Leftmost place from `from` where the part matches; returns where that match ends, or -1. */
function findSegment(seg: string, s: string, from: number): number {
  if (seg.indexOf("^") < 0) { const i = s.indexOf(seg, from); return i < 0 ? -1 : i + seg.length; }
  for (let q = from; q <= s.length; q++) { const e = matchSegment(seg, s, q); if (e >= 0) return e; }
  return -1;
}

/** One compiled pattern: its `*`-free parts and anchors (a plain object per rule, no closures). */
class Pattern implements Matcher {
  constructor(private readonly segs: string[], private readonly startAnchor: boolean, private readonly endAnchor: boolean, private readonly domainAnchor: boolean) {}

  /** Whole pattern from position `at`; `anchored`: the first part must start exactly there. */
  private from(s: string, at: number, anchored: boolean): boolean {
    const segs = this.segs, last = segs.length - 1;
    let cur = at;
    for (let n = 0; n <= last; n++) {
      const seg = segs[n];
      const mustStartHere = n === 0 && anchored;
      if (n === last && this.endAnchor) {
        // The last part has to reach the end of the URL.
        if (mustStartHere) return matchSegment(seg, s, cur) === s.length;
        for (let q = cur; q <= s.length; q++) if (matchSegment(seg, s, q) === s.length) return true;
        return false;
      }
      // Otherwise the leftmost match of each part: with fixed-length parts, the earliest end is always the best one.
      const e = mustStartHere ? matchSegment(seg, s, cur) : findSegment(seg, s, cur);
      if (e < 0) return false;
      cur = e;
    }
    return true;
  }

  test(s: string): boolean {
    if (!this.domainAnchor) return this.from(s, 0, this.startAnchor);
    // `||pattern`: starts at the host name or at one of its labels (scheme://[sub.]pattern).
    const sep = s.indexOf("://");
    if (sep <= 0) return false;
    for (let i = 0; i < sep; i++) { const c = s.charCodeAt(i); if (!((c >= 97 && c <= 122) || c === 45)) return false; }
    const hostStart = sep + 3;
    if (this.from(s, hostStart, true)) return true;
    for (let i = hostStart; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 47 || c === 63 || c === 35) break; // / ? #: end of the host part
      if (c === 46 && this.from(s, i + 1, true)) return true;
    }
    return false;
  }
}

function compilePattern(pattern: string, domainAnchor = false): Matcher {
  let p = pattern;
  const startAnchor = p.startsWith("|");
  if (startAnchor) p = p.slice(1);
  const endAnchor = p.endsWith("|") && p.length > 0;
  if (endAnchor) p = p.slice(0, -1);
  return new Pattern(p.split("*").map(own), startAnchor, endAnchor, domainAnchor);
}

/** A token for indexing: a run of [a-z0-9%] that the URL must contain as a whole token. */
function bestToken(p: string): string | null {
  let best: string | null = null;
  const re = /[a-z0-9%]{3,}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(p))) {
    const before = p[m.index - 1];
    const after = p[m.index + m[0].length];
    if (before === "*" || after === "*") continue; // could be part of a longer token in the URL
    if (m.index === 0 && !p.startsWith("|")) continue; // unanchored start: the URL token may start earlier
    if (!best || m[0].length > best.length) best = m[0];
  }
  return best;
}

function hostMatches(host: string, list: string[]): boolean {
  for (const d of list) {
    if (d.endsWith(".*")) {
      const base = d.slice(0, -2);
      const i = host.indexOf(base + ".");
      if (i === 0 || (i > 0 && host[i - 1] === ".")) return true;
    } else if (host === d || host.endsWith("." + d)) return true;
  }
  return false;
}

export function isThirdParty(reqHost: string, pageHost: string | null): boolean {
  if (!pageHost) return false;
  const a = getDomain(reqHost) ?? reqHost;
  const b = getDomain(pageHost) ?? pageHost;
  return a !== b;
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  let s = map.get(key);
  if (!s) map.set(key, (s = new Set()));
  s.add(value);
}

function hostSuffixes(host: string): string[] {
  const out = [host];
  let i = host.indexOf(".");
  while (i >= 0) { out.push(host.slice(i + 1)); i = host.indexOf(".", i + 1); }
  return out;
}

/** Calls fn for each line of text, one at a time (no array of every line: lists have 200 000+ lines). */
function eachLine(text: string, fn: (line: string) => void): void {
  let i = 0;
  while (i < text.length) {
    let j = text.indexOf("\n", i);
    if (j < 0) j = text.length;
    fn(text.slice(i, j));
    i = j + 1;
  }
}

/**
 * A copy of a string that does not keep the filter-list text alive: V8 stores substrings as slices of their parent,
 * so one kept selector would otherwise hold the whole multi-megabyte list in memory.
 */
function own(s: string): string {
  return s.length < 13 ? s : (JSON.parse(JSON.stringify(s)) as string);
}

/**
 * A set of host names packed into one sorted string and looked up by binary search: far less memory than a Set of
 * 200 000 separate strings. Hosts are added in bulk and sorted once (seal), before the first lookup.
 */
class HostSet {
  private pending: string[] = [];
  private packed = "";
  private offs = new Uint32Array(1);

  add(host: string): void { this.pending.push(host); }

  get size(): number { this.seal(); return this.offs.length - 1; }

  seal(): void {
    if (!this.pending.length) return;
    const all = this.pending;
    for (let i = 0; i + 1 < this.offs.length; i++) all.push(this.packed.slice(this.offs[i], this.offs[i + 1]));
    all.sort();
    const uniq: string[] = [];
    for (const h of all) if (h !== uniq[uniq.length - 1]) uniq.push(h);
    const offs = new Uint32Array(uniq.length + 1);
    let o = 0;
    for (let i = 0; i < uniq.length; i++) { offs[i] = o; o += uniq[i].length; }
    offs[uniq.length] = o;
    this.packed = uniq.join("");
    this.offs = offs;
    this.pending = [];
  }

  has(host: string): boolean {
    this.seal();
    let lo = 0, hi = this.offs.length - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const c = this.compare(host, mid);
      if (c === 0) return true;
      if (c < 0) hi = mid - 1; else lo = mid + 1;
    }
    return false;
  }

  /** Same order as Array.prototype.sort (UTF-16 code units), without allocating a substring. */
  private compare(host: string, i: number): number {
    const start = this.offs[i], len = this.offs[i + 1] - start;
    const m = Math.min(host.length, len);
    for (let k = 0; k < m; k++) {
      const d = host.charCodeAt(k) - this.packed.charCodeAt(start + k);
      if (d) return d;
    }
    return host.length - len;
  }
}

const UNSUPPORTED_SELECTOR = /:(?:has-text|-abp-|contains|matches-css|xpath|upward|remove|style|min-text-length|matches-attr|matches-property|nth-ancestor|watch-attr|if|if-not)\b|^\+js|\{/;

export class FilterEngine {
  private byHost = new Map<string, NetRule[]>();
  private byToken = new Map<string, NetRule[]>();
  private generic: NetRule[] = [];
  /** Hosts from DNS-style lists: blocked only as third-party requests, so a site's own pages keep working. */
  private dnsHosts = new HostSet();
  private dnsExcept = new HostSet();
  /**
   * Plain `||host^` rules without options and their plain `@@` exceptions: they block (or allow) every request to
   * that host except the page itself. Kept only here, not as rule objects; also used where only the host is known.
   */
  private pureHosts = new HostSet();
  private pureExcept = new HostSet();
  private netCount = 0;
  private genericHide = new Set<string>();
  private genericHideExcept = new Set<string>();
  private siteHide = new Map<string, Set<string>>();
  private scripts = new Map<string, Set<string>>();
  private scriptExcept = new Map<string, Set<string>>();
  private scriptExceptGeneric = new Set<string>();
  private scriptName = new Map<string, string>();
  scriptletRules = 0;
  private siteHideExcept = new Map<string, Set<string>>();
  cosmeticRules = 0;
  private genericCssCache: string | null = null;

  /** A DNS-style list (AdGuard DNS filter): only plain `||host^` rules and their `@@` exceptions are used. */
  addHosts(text: string): void {
    const re = /^(@@)?\|\|([a-z0-9.-]+\.[a-z0-9-]+)\^(\$important)?\s*$/;
    eachLine(text, (raw) => {
      const m = re.exec(raw.trim().toLowerCase());
      if (m) (m[1] ? this.dnsExcept : this.dnsHosts).add(m[2]);
    });
    this.dnsHosts.seal();
    this.dnsExcept.seal();
  }

  get networkRules(): number { return this.netCount + this.dnsHosts.size; }

  add(text: string): void {
    eachLine(text, (raw) => {
      const line = raw.trim();
      if (!line || line.startsWith("!") || line.startsWith("[")) return;
      if (this.addCosmetic(line)) return;
      if (line.startsWith("#")) return;
      this.addNetwork(line);
    });
    this.pureHosts.seal();
    this.pureExcept.seal();
    this.genericCssCache = null;
  }

  private addCosmetic(line: string): boolean {
    const m = /^([^#\s]*?)(##|#@#|#\?#|#\$#|#%#|#@\?#|#@\$#|#@%#|\$\$|\$@\$)(.+)$/.exec(line);
    if (!m) return false;
    const [, domainsPart, sep, body] = m;
    if (sep === "#%#" || sep === "#@%#") { this.addScriptlet(domainsPart, sep === "#@%#", body.trim()); return true; }
    if (sep !== "##" && sep !== "#@#") return true; // extended CSS and HTML filtering: not supported
    const sel = own(body.trim());
    if (!sel || UNSUPPORTED_SELECTOR.test(sel)) return true;
    const except = sep === "#@#";
    const domains = domainsPart ? domainsPart.split(",").map((d) => own(d.trim().toLowerCase())).filter(Boolean) : [];
    const positive = domains.filter((d) => !d.startsWith("~"));
    if (!domains.length) {
      (except ? this.genericHideExcept : this.genericHide).add(sel);
    } else if (positive.length) {
      const map = except ? this.siteHideExcept : this.siteHide;
      for (const d of positive) {
        let s = map.get(d);
        if (!s) map.set(d, (s = new Set()));
        s.add(sel);
      }
    } else return true; // only negated domains: a generic rule with exclusions; skipped
    this.cosmeticRules++;
    return true;
  }

  private addScriptlet(domainsPart: string, except: boolean, body: string): void {
    const args = parseScriptlet(body);
    if (!args) return; // raw JavaScript or malformed: never run
    const domains = domainsPart ? domainsPart.split(",").map((d) => own(d.trim().toLowerCase())).filter(Boolean) : [];
    const positive = domains.filter((d) => !d.startsWith("~"));
    const negative = domains.filter((d) => d.startsWith("~")).map((d) => d.slice(1)).filter(Boolean);
    if (except) {
      // #@%#//scriptlet() turns every scriptlet off, ('name') every one of that name, ('name', …) that exact one.
      const key = args.length === 0 ? "*" : args.length === 1 ? `n:${args[0]}` : JSON.stringify(args);
      if (!positive.length) { if (!negative.length) this.scriptExceptGeneric.add(key); return; }
      for (const d of positive) addTo(this.scriptExcept, d, key);
      return;
    }
    if (!args.length || !SCRIPTLET_NAMES.has(args[0]) || !positive.length) return; // unknown, or generic: not run
    const key = JSON.stringify(args);
    this.scriptName.set(key, args[0]);
    for (const d of positive) addTo(this.scripts, d, key);
    for (const d of negative) addTo(this.scriptExcept, d, key); // "site.com,~sub.site.com#%#…"
    this.scriptletRules++;
  }

  private addNetwork(line: string): void {
    let exception = false;
    let p = line;
    if (p.startsWith("@@")) { exception = true; p = p.slice(2); }
    let opts = "";
    const dollar = p.lastIndexOf("$");
    if (dollar >= 0 && /^[~\w-]+(?:=|,|$)/.test(p.slice(dollar + 1))) { opts = p.slice(dollar + 1); p = p.slice(0, dollar); }
    if (p.startsWith("/") && p.endsWith("/") && p.length > 2) return; // regular expressions: not supported
    if (!p || p === "*" || p === "|" || p === "||") { if (!opts) return; p = "*"; }
    const rule: NetRule = { re: null, host: null, exception, important: false, thirdParty: null, types: null, notTypes: null, domains: null, notDomains: null, redirect: false, page: null };
    if (opts) {
      for (const o of opts.split(",")) {
        const [nameRaw, value] = o.split("=", 2);
        const neg = nameRaw.startsWith("~");
        const name = (neg ? nameRaw.slice(1) : nameRaw).toLowerCase();
        const type = (TYPE_ALIAS[name] ?? name) as ResourceType;
        if (name === "third-party" || name === "3p") rule.thirdParty = !neg;
        else if (name === "first-party" || name === "1p") rule.thirdParty = neg;
        else if (name === "important") rule.important = true;
        else if (name === "domain" && value) {
          for (const d of value.toLowerCase().split("|")) {
            if (d.startsWith("~")) (rule.notDomains ??= []).push(own(d.slice(1)));
            else (rule.domains ??= []).push(own(d));
          }
        } else if (TYPES.has(type)) {
          if (neg) (rule.notTypes ??= new Set()).add(type); else (rule.types ??= new Set()).add(type);
        } else if ((name === "redirect" || name === "redirect-rule") && !exception) rule.redirect = true;
        else if (exception && (name === "document" || name === "urlblock" || name === "elemhide" || name === "ehide" || name === "generichide" || name === "ghide" || name === "jsinject")) {
          const key = name === "ehide" ? "elemhide" : name === "ghide" ? "generichide" : name;
          (rule.page ??= {})[key as "document"] = true;
        } else if (IGNORED_OPTS.has(name)) continue;
        else return; // popup, csp, removeparam, badfilter, stealth, ...: not supported, skip the rule
      }
    }
    if (rule.redirect && rule.types && !rule.types.has("script")) rule.redirect = false;
    const lower = p.toLowerCase();
    const pure = /^\|\|([a-z0-9.-]+)\^?$/.exec(lower);
    if (pure && !opts) {
      (exception ? this.pureExcept : this.pureHosts).add(pure[1].replace(/\.$/, ""));
      this.netCount++;
      return;
    }
    const hostM = /^\|\|([a-z0-9.-]+)(.*)$/.exec(lower);
    if (hostM && hostM[1].includes(".") && !rule.page) {
      const host = own(hostM[1].replace(/\.$/, ""));
      const rest = hostM[2];
      rule.host = host;
      if (rest === "" || rest === "^" || rest === "^|") rule.re = null;
      else rule.re = compilePattern("|" + rest);
      const list = this.byHost.get(host);
      if (list) list.push(rule); else this.byHost.set(host, [rule]);
    } else {
      rule.re = lower.startsWith("||") ? compilePattern(lower.slice(2), true) : compilePattern(lower);
      const tok = lower.startsWith("||") ? bestToken("|" + lower.slice(2)) : bestToken(lower);
      if (tok) { const l = this.byToken.get(tok); if (l) l.push(rule); else this.byToken.set(own(tok), [rule]); }
      else this.generic.push(rule);
    }
    this.netCount++;
  }

  private applies(r: NetRule, req: MatchRequest, reqHost: string, third: boolean, urlLower: string, hostIdx: number): boolean {
    if (r.thirdParty !== null && r.thirdParty !== third) return false;
    if (r.types && !r.types.has(req.type)) return false;
    if (r.notTypes && r.notTypes.has(req.type)) return false;
    if (!r.types && req.type === "document" && !r.page) return false; // plain rules never block the page itself
    const ph = req.pageHost ?? reqHost;
    if (r.domains && !hostMatches(ph, r.domains)) return false;
    if (r.notDomains && hostMatches(ph, r.notDomains)) return false;
    if (r.host !== null) {
      if (!r.re) return true;
      // The part of the URL after the matched host.
      const rest = urlLower.slice(hostIdx + reqHost.length);
      return r.re.test(rest);
    }
    return r.re!.test(urlLower);
  }

  private candidates(urlLower: string, host: string, fn: (r: NetRule, hostRule: boolean) => boolean, suffixes = hostSuffixes(host)): void {
    for (const h of suffixes) {
      const l = this.byHost.get(h);
      if (l) for (const r of l) if (fn(r, true)) return;
    }
    const seen = new Set<string>();
    for (const t of urlLower.split(/[^a-z0-9%]+/)) {
      if (t.length < 3 || seen.has(t)) continue;
      seen.add(t);
      const l = this.byToken.get(t);
      if (l) for (const r of l) if (fn(r, false)) return;
    }
    for (const r of this.generic) if (fn(r, false)) return;
  }

  match(req: MatchRequest): MatchResult {
    let url: URL;
    try { url = new URL(req.url); } catch { return { blocked: false, redirect: false }; }
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "ws:" && url.protocol !== "wss:") return { blocked: false, redirect: false };
    const host = url.hostname.toLowerCase();
    const urlLower = req.url.toLowerCase();
    const hostIdx = urlLower.indexOf(host);
    const third = isThirdParty(host, req.pageHost);
    if (req.pageHost && this.pageException(req.pageHost, "urlblock")) return { blocked: false, redirect: false };
    const sfx = hostSuffixes(host);
    let block: NetRule | null = null;
    let important: NetRule | null = null;
    let except: NetRule | null = null;
    this.candidates(urlLower, host, (r) => {
      if (r.page) return false;
      if (!this.applies(r, req, host, third, urlLower, hostIdx)) return false;
      if (r.exception) except ??= r;
      else if (r.important) { important = r; return true; }
      else block ??= r;
      return false;
    }, sfx);
    if (important) return { blocked: true, redirect: (important as NetRule).redirect };
    // Plain `||host^` rules apply to every request type except the page itself, like rule objects without options.
    const pureExcept = req.type !== "document" && sfx.some((h) => this.pureExcept.has(h));
    if (except || pureExcept) return { blocked: false, redirect: false };
    if (block) return { blocked: true, redirect: (block as NetRule).redirect };
    if (req.type !== "document" && sfx.some((h) => this.pureHosts.has(h))) return { blocked: true, redirect: false };
    if (third && sfx.some((h) => this.dnsHosts.has(h)) && !sfx.some((h) => this.dnsExcept.has(h))) return { blocked: true, redirect: false };
    return { blocked: false, redirect: false };
  }

  /**
   * Host-level check for connections where only the host name is known (Compatibility mode's encrypted tunnels):
   * the DNS-style list and plain `||host^` rules, minus their exceptions. Like DNS-level blocking.
   */
  blocksHost(hostname: string): boolean {
    const sfx = hostSuffixes(hostname.toLowerCase().replace(/\.$/, ""));
    if (sfx.some((h) => this.dnsExcept.has(h) || this.pureExcept.has(h))) return false;
    return sfx.some((h) => this.dnsHosts.has(h) || this.pureHosts.has(h));
  }

  /** Page-level exceptions ($document, $urlblock, $elemhide, $generichide) for a page host. */
  pageException(pageHost: string, kind: "urlblock" | "elemhide" | "generichide" | "jsinject"): boolean {
    const url = `https://${pageHost}/`;
    let found = false;
    this.candidates(url, pageHost, (r) => {
      if (!r.page || !r.exception) return false;
      const flag = r.page.document || r.page[kind] || (kind === "generichide" && r.page.elemhide);
      if (!flag) return false;
      if (r.domains && !hostMatches(pageHost, r.domains)) return false;
      if (r.host !== null ? (!r.re || r.re.test("/")) : r.re!.test(url)) { found = true; return true; }
      return false;
    });
    return found;
  }

  /** Every generic hiding rule as a stylesheet (one rule per selector, so a selector the browser rejects drops alone). */
  genericCss(): string {
    if (this.genericCssCache !== null) return this.genericCssCache;
    const out: string[] = [];
    for (const s of this.genericHide) if (!this.genericHideExcept.has(s)) out.push(`${s}{display:none!important}`);
    this.genericCssCache = out.join("\n");
    return this.genericCssCache;
  }

  /** Site-specific hiding rules for a page, minus that site's exceptions; generic exceptions listed separately. */
  siteCss(pageHost: string): { css: string; unhide: string[] } {
    const sels = new Set<string>();
    const except = new Set<string>();
    for (const h of hostSuffixes(pageHost)) {
      for (const s of this.siteHide.get(h) ?? []) sels.add(s);
      for (const s of this.siteHideExcept.get(h) ?? []) except.add(s);
    }
    const out: string[] = [];
    for (const s of sels) if (!except.has(s)) out.push(`${s}{display:none!important}`);
    // A site exception for a generic selector: show it again on this site.
    const unhide = [...except].filter((s) => this.genericHide.has(s));
    return { css: out.join("\n"), unhide };
  }

  /**
   * Scriptlets for a page, as JSON arrays `["name", …args]` (the site's own rules and its parent domains', `site.*`
   * forms included, minus exceptions), or none when the site turned them off ($jsinject / $document exceptions).
   */
  siteScriptlets(pageHost: string): string[] {
    if (!pageHost || this.pageException(pageHost, "jsinject")) return [];
    const keys = hostSuffixes(pageHost);
    // `site.*`: the same name under any public suffix.
    const domain = getDomain(pageHost);
    if (domain && domain.includes(".")) {
      const suffix = domain.slice(domain.indexOf(".") + 1);
      if (pageHost.endsWith("." + suffix)) for (const h of hostSuffixes(pageHost.slice(0, -suffix.length - 1))) keys.push(`${h}.*`);
    }
    const found: string[] = [];
    const seen = new Set<string>();
    const except = new Set(this.scriptExceptGeneric);
    for (const h of keys) {
      for (const k of this.scripts.get(h) ?? []) if (!seen.has(k)) { seen.add(k); found.push(k); }
      for (const k of this.scriptExcept.get(h) ?? []) except.add(k);
    }
    if (except.has("*")) return [];
    return found.filter((k) => !except.has(k) && !except.has(`n:${this.scriptName.get(k)}`));
  }

  stats() { return { networkRules: this.networkRules, cosmeticRules: this.cosmeticRules, genericSelectors: this.genericHide.size, scriptletRules: this.scriptletRules }; }
}
