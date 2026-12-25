import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FilterEngine, type ResourceType } from "./engine.js";

const REGISTRY = "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium/filters";
/** AdGuard Base, AdGuard Turkish, and the AdGuard DNS filter (used for third-party hosts only). */
export const DEFAULT_LISTS = [`${REGISTRY}/2_optimized.txt`, `${REGISTRY}/13_optimized.txt`, `hosts:${REGISTRY}/15_optimized.txt`];
const REFRESH_MS = 24 * 3600_000;
const MAX_LIST_BYTES = 32 * 1024 * 1024;
const MAX_SESSIONS = 20_000;
/** Own rules: at most 32 000 characters per session, kept for the 2 000 most recently active sessions. */
const MAX_RULE_CHARS = 32_000;
const MAX_RULE_SESSIONS = 2_000;
/** Counter key for Compatibility-mode blocks (the page is not known there). */
export const COMPAT_KEY = "(compat)";

export interface AdblockPrefs { enabled: boolean; allow: string[]; rules?: string[] }
export interface AdblockStatus { available: boolean; loading: boolean; updatedAt: number | null; lists: number; networkRules: number; cosmeticRules: number; error: string | null }

/** Fetch-site style destination → filter-list resource type. */
export function resourceType(dest: string, navigation: boolean): ResourceType {
  if (navigation) return dest === "iframe" || dest === "frame" ? "subdocument" : "document";
  switch (dest) {
    case "script": case "worker": case "sharedworker": case "serviceworker": case "audioworklet": case "paintworklet": return "script";
    case "style": return "stylesheet";
    case "image": return "image";
    case "font": return "font";
    case "audio": case "video": case "track": return "media";
    case "embed": case "object": return "object";
    case "empty": case "": return "xmlhttprequest";
    default: return "other";
  }
}

/**
 * The built-in ad and tracker blocker: AdGuard filter lists, kept on disk and refreshed daily. Each browsing session
 * can turn it off or allow single sites; those choices live in memory and the UI sends them again after a restart.
 */
export class AdblockService {
  engine: FilterEngine | null = null;
  private status: AdblockStatus = { available: false, loading: false, updatedAt: null, lists: 0, networkRules: 0, cosmeticRules: 0, error: null };
  private prefs = new Map<string, { enabled: boolean; allow: Set<string>; custom: FilterEngine | null }>();
  private counts = new Map<string, Map<string, number>>();
  private withRules = new Set<string>();
  private cssVersion = "0";
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: { enabled: boolean; lists: string[]; dataDir: string; log?: (msg: string) => void }) {}

  get enabled() { return this.opts.enabled; }

  /** Loads the lists (cached copy first, then the network) without delaying startup. */
  start(): void {
    if (!this.opts.enabled || !this.opts.lists.length) return;
    void this.load(false);
    this.timer = setInterval(() => void this.load(true), REFRESH_MS);
    this.timer.unref();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); }

  private cacheFile(src: string): string {
    return path.join(this.opts.dataDir, "adblock", createHash("sha256").update(src).digest("hex").slice(0, 16) + ".txt");
  }

  private async fetchList(src: string, forceNetwork: boolean): Promise<string> {
    const url = src.replace(/^hosts:/, "");
    if (url.startsWith("file:")) return readFileSync(new URL(url), "utf8");
    const file = this.cacheFile(src);
    let cached: string | null = null;
    try {
      const st = statSync(file);
      cached = readFileSync(file, "utf8");
      if (!forceNetwork && Date.now() - st.mtimeMs < REFRESH_MS) return cached;
    } catch { /* not cached yet */ }
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      if (text.length > MAX_LIST_BYTES) throw new Error("list too large");
      if (!/^\s*[![]/.test(text) && !text.includes("||")) throw new Error("not a filter list");
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
      return text;
    } catch (err) {
      if (cached !== null) return cached; // keep working on the last good copy
      throw err;
    }
  }

  async load(forceNetwork: boolean): Promise<void> {
    if (this.status.loading) return;
    this.status.loading = true;
    try {
      const engine = new FilterEngine();
      let ok = 0;
      const errors: string[] = [];
      for (const src of this.opts.lists) {
        try {
          const text = await this.fetchList(src, forceNetwork);
          if (src.startsWith("hosts:")) engine.addHosts(text); else engine.add(text);
          ok++;
        } catch (err) { errors.push(`${src.replace(/^hosts:/, "").split("/").pop()}: ${(err as Error).message}`); }
      }
      if (ok) {
        this.engine = engine;
        const st = engine.stats();
        this.cssVersion = createHash("sha256").update(engine.genericCss()).digest("hex").slice(0, 12);
        this.status = { available: true, loading: false, updatedAt: Date.now(), lists: ok, networkRules: st.networkRules, cosmeticRules: st.cosmeticRules, error: errors.length ? errors.join("; ") : null };
        this.opts.log?.(`adblock: ${ok} filter list(s), ${st.networkRules} network and ${st.cosmeticRules} cosmetic rules`);
      } else {
        this.status = { ...this.status, loading: false, error: errors.join("; ") || "no lists" };
        this.opts.log?.(`adblock: no filter list could be loaded (${this.status.error})`);
      }
    } finally { this.status.loading = false; }
  }

  getStatus(): AdblockStatus { return { ...this.status }; }

  setPrefs(sid: string, p: AdblockPrefs): void {
    const allow = new Set(p.allow.map((h) => h.toLowerCase()).filter((h) => /^[a-z0-9.-]{1,253}$/.test(h)).slice(0, 500));
    // The user's own rules ("My rules" and the element picker), same syntax as the lists; small and per session.
    const lines: string[] = [];
    let chars = 0;
    for (const r of p.rules ?? []) {
      if (typeof r !== "string" || r.length > 1000 || lines.length >= 500 || chars + r.length > MAX_RULE_CHARS) continue;
      lines.push(r);
      chars += r.length;
    }
    let custom: FilterEngine | null = null;
    if (lines.length) { custom = new FilterEngine(); custom.add(lines.join("\n")); }
    this.prefs.delete(sid);
    this.prefs.set(sid, { enabled: p.enabled, allow, custom });
    if (this.prefs.size > MAX_SESSIONS) this.prefs.delete(this.prefs.keys().next().value!);
    // Own rules are kept for the most recently active sessions only (they are sent again by the UI anyway).
    this.withRules.delete(sid);
    if (custom) {
      this.withRules.add(sid);
      if (this.withRules.size > MAX_RULE_SESSIONS) {
        const old = this.withRules.values().next().value!;
        this.withRules.delete(old);
        const e = this.prefs.get(old);
        if (e) e.custom = null;
      }
    }
  }

  /** Whether blocking applies to a page for this session (on by default; off globally or for allowed sites). */
  activeFor(sid: string, pageHost: string | null): boolean {
    if (!this.engine) return false;
    const p = this.prefs.get(sid);
    if (p && !p.enabled) return false;
    if (p && pageHost) {
      for (const h of p.allow) if (pageHost === h || pageHost.endsWith("." + h)) return false;
    }
    return true;
  }

  /** Returns how to answer a request that a filter blocks, or null to let it through. */
  check(sid: string, target: URL, type: ResourceType, pageHost: string | null): { redirect: boolean } | null {
    if (type === "document") return null; // top-level pages are never blocked
    if (!this.activeFor(sid, pageHost ?? target.hostname)) return null;
    const req = { url: target.href, type, pageHost };
    let r = this.engine!.match(req);
    if (!r.blocked) r = this.prefs.get(sid)?.custom?.match(req) ?? r;
    if (!r.blocked) return null;
    this.count(sid, pageHost ?? target.hostname);
    return { redirect: r.redirect || type === "script" };
  }

  /** Compatibility mode: whether a tunnel to this host is refused (host-level rules only; the global switch applies). */
  blocksConnection(sid: string | undefined, hostname: string): boolean {
    if (!this.engine) return false;
    const p = sid ? this.prefs.get(sid) : undefined;
    if (p && !p.enabled) return false;
    if (!this.engine.blocksHost(hostname)) return false;
    if (sid) this.count(sid, COMPAT_KEY);
    return true;
  }

  private count(sid: string, host: string) {
    let m = this.counts.get(sid);
    if (!m) {
      m = new Map();
      this.counts.set(sid, m);
      if (this.counts.size > MAX_SESSIONS) this.counts.delete(this.counts.keys().next().value!);
    }
    host = host.slice(0, 253);
    m.set(host, (m.get(host) ?? 0) + 1);
    if (m.size > 500) m.delete(m.keys().next().value!);
  }

  stats(sid: string): { total: number; byHost: Record<string, number> } {
    const m = this.counts.get(sid);
    const byHost: Record<string, number> = {};
    let total = 0;
    for (const [h, n] of m ?? []) { byHost[h] = n; total += n; }
    return { total, byHost };
  }

  resetStats(sid: string) { this.counts.delete(sid); }

  get genericCssPath(): string { return `/__nx/ab.css?v=${this.cssVersion}`; }

  /**
   * Element-hiding CSS for a page as one stylesheet (the native apps insert it as a user stylesheet, which pages
   * cannot see or remove), or "" when blocking is off for it. Site exceptions are left out of the generic rules
   * instead of being undone afterwards.
   */
  cssFor(sid: string, pageHost: string): string {
    if (!this.activeFor(sid, pageHost)) return "";
    const e = this.engine!;
    if (e.pageException(pageHost, "elemhide")) return "";
    const { css, unhide } = e.siteCss(pageHost);
    let generic = "";
    if (!e.pageException(pageHost, "generichide")) {
      generic = e.genericCss();
      if (unhide.length) {
        const drop = new Set(unhide.map((s) => `${s}{display:none!important}`));
        generic = generic.split("\n").filter((l) => !drop.has(l)).join("\n");
      }
    }
    const own = this.prefs.get(sid)?.custom;
    const mine = own ? own.genericCss() + "\n" + own.siteCss(pageHost).css : "";
    return [generic, css, mine].filter((s) => s.trim()).join("\n");
  }

  /** Scriptlets for a page (the native apps run them, native/scriptlets.js): [name, …args] each, none when off for it. */
  scriptletsFor(sid: string, pageHost: string): string[][] {
    if (!this.activeFor(sid, pageHost)) return [];
    const keys = new Set(this.engine!.siteScriptlets(pageHost));
    for (const k of this.prefs.get(sid)?.custom?.siteScriptlets(pageHost) ?? []) keys.add(k);
    return [...keys].map((k) => JSON.parse(k) as string[]);
  }

  /** Element-hiding styles for a page, or "" when blocking is off for it. */
  injectFor(sid: string, pageHost: string): string {
    if (!this.activeFor(sid, pageHost)) return "";
    const e = this.engine!;
    if (e.pageException(pageHost, "elemhide")) return "";
    let html = "";
    if (!e.pageException(pageHost, "generichide")) html += `<link rel="stylesheet" data-nx href="${this.genericCssPath}">`;
    const { css, unhide } = e.siteCss(pageHost);
    const extra = css + (unhide.length ? "\n" + unhide.map((s) => `${s}{display:revert!important}`).join("\n") : "");
    const own = this.prefs.get(sid)?.custom;
    const mine = own ? own.genericCss() + "\n" + own.siteCss(pageHost).css : "";
    const all = (extra + "\n" + mine).trim();
    if (all) html += `<style data-nx>${all.replace(/<\/style/gi, "<\\/style")}</style>`;
    return html;
  }
}
