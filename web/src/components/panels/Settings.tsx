import { useEffect, useRef, useState } from "react";
import { APP_VERSION, WHATS_NEW } from "../../lib/whatsnew.ts";
import { Logo } from "../ui/Logo.tsx";
import { api } from "../../lib/api.ts";
import { compatSupported } from "../../lib/auto.ts";
import { SEARCH_PROVIDERS } from "../../lib/search.ts";
import { DEFAULT_SETTINGS, getState, patchSettings, patchUI, setState, toast, useStore, type EngineChoice, type ProxyMode, type Settings } from "../../lib/store.ts";
import { MODE_OPTIONS, THEMES, TintPicker } from "../views/NewTab.tsx";
import { Button, Select, Toggle, cx } from "../ui/primitives.tsx";
import { clearCompatData } from "./Privacy.tsx";
import { tr } from "../../lib/i18n.ts";
import { MonitorDown } from "lucide-react";
import { useInstall } from "../Install.tsx";
import { useInstallable } from "../../lib/install.ts";
import { IS_NATIVE, native } from "../../lib/native.ts";

const CATEGORIES = ["General", "Appearance", "Search", "Browser engine", "Proxy", "Privacy", "Security", "Downloads", "Performance", "Advanced", "About"] as const;
type Cat = (typeof CATEGORIES)[number];
/** The apps have no proxy and no server: those two categories are left out. */
const SHOWN: readonly Cat[] = IS_NATIVE ? CATEGORIES.filter((c) => c !== "Browser engine" && c !== "Proxy") : CATEGORIES;

const SHORTCUTS: [string, string][] = [
  ["Ctrl+T", "New tab"], ["Ctrl+Shift+N", "New incognito tab"], ["Ctrl+W", "Close tab"], ["Ctrl+Shift+T", "Reopen closed tab"],
  ["Ctrl+Tab", "Next tab"], ["Ctrl+1…8 / Ctrl+9", "Go to that tab / the last tab"], ["Ctrl+Shift+A", "Search tabs"], ["Ctrl+L", "Focus the address bar"], ["Ctrl+F", "Find in page"],
  ["Ctrl+R / F5", "Reload"], ["Alt+← / Alt+→", "Back / forward"], ["Ctrl+D", "Bookmark this page"], ["Ctrl+H", "History"],
  ["Ctrl+J", "Downloads"], ["Ctrl+ + / − / 0", "Zoom in / out / reset"], ["F11", "Full screen"], ["F9", "Reading mode"], ["Ctrl+P", "Print the page"],
];

export function SettingsPanel() {
  const [cat, setCat] = useState<Cat>(() => {
    const want = getState().ui.settingsCat;
    return (SHOWN as readonly string[]).includes(want ?? "") ? (want as Cat) : "General";
  });
  useEffect(() => { if (getState().ui.settingsCat) patchUI({ settingsCat: null }); }, []);
  const installable = useInstallable();
  const install = useInstall();
  const s = useStore((st) => st.settings);
  const boot = useStore((st) => st.boot);
  const set = (p: Partial<Settings>) => patchSettings(p);
  const fileRef = useRef<HTMLInputElement>(null);

  const exportData = () => {
    const st = getState();
    const data = { version: 1, settings: st.settings, bookmarks: st.bookmarks, tiles: st.tiles };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "nebula-x-settings.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importData = async (f: File) => {
    try {
      const d = JSON.parse(await f.text());
      if (d.version !== 1) throw new Error(tr("unknown format"));
      // Only well-formed entries are taken, so a damaged or hand-edited file cannot break the interface.
      const settings: Partial<Settings> = {};
      if (d.settings && typeof d.settings === "object") {
        for (const [k, v] of Object.entries(d.settings as Record<string, unknown>)) {
          const def = (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k];
          if (def !== undefined && typeof v === typeof def && (typeof v !== "object" || Array.isArray(v) === Array.isArray(def))) (settings as Record<string, unknown>)[k] = v;
        }
      }
      const webUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u) && u.length < 4096;
      const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
      const bookmarks = Array.isArray(d.bookmarks)
        ? d.bookmarks.filter((b: { url?: unknown }) => b && webUrl(b.url)).slice(0, 5000).map((b: Record<string, unknown>) => ({
            id: str(b.id, 64) || crypto.randomUUID(), url: b.url as string, title: str(b.title) || (b.url as string),
            favicon: typeof b.favicon === "string" && b.favicon.length < 4096 ? b.favicon : null, folder: str(b.folder, 100), createdAt: Number(b.createdAt) || Date.now(),
          }))
        : null;
      const tiles = Array.isArray(d.tiles)
        ? d.tiles.filter((t: { url?: unknown }) => t && webUrl(t.url)).slice(0, 48).map((t: Record<string, unknown>) => ({ id: str(t.id, 64) || crypto.randomUUID(), title: str(t.title, 60) || (t.url as string), url: t.url as string }))
        : null;
      setState((st) => ({
        ...st,
        settings: { ...st.settings, ...settings },
        bookmarks: bookmarks ?? st.bookmarks,
        tiles: tiles ?? st.tiles,
      }));
      toast(tr("Settings imported"));
    } catch (e) { toast(tr("Import failed: {msg}", { msg: (e as Error).message }), "error"); }
  };

  const engines = boot?.engines ?? [];
  return (
    <div className="text-sm">
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {SHOWN.map((c) => (
          <button key={c} role="tab" aria-selected={cat === c} onClick={() => setCat(c)} className={cx("rounded-lg px-2 py-1 text-xs", cat === c ? "bg-primary/25 text-fg neon-border" : "text-muted hover:bg-white/5")}>{tr(c)}</button>
        ))}
      </div>
      <div className="space-y-3" data-testid={`settings-${cat.toLowerCase().replace(/\s/g, "-")}`}>
        {cat === "General" && <>
          <div className="flex items-center justify-between gap-4 py-1">
            <span className="text-sm text-fg">{tr("Language")} <span className="text-xs text-muted">· Language</span></span>
            <Select label={tr("Language")} value={s.language} onChange={(v) => set({ language: v })} options={[{ value: "tr", label: "Türkçe" }, { value: "en", label: "English" }]} />
          </div>
          <div className="flex items-center justify-between gap-4 py-1">
            <span className="text-sm text-fg">{tr("Home page")}</span>
            <Select label={tr("Home page")} value={s.homepage === "newtab" ? "newtab" : "url"} onChange={(v) => set({ homepage: v === "newtab" ? "newtab" : "https://duckduckgo.com/" })} options={[{ value: "newtab", label: tr("New Tab dashboard") }, { value: "url", label: tr("Custom address") }]} />
          </div>
          {s.homepage !== "newtab" && <input aria-label={tr("Home page URL")} defaultValue={s.homepage} onBlur={(e) => set({ homepage: e.target.value || "newtab" })} className="w-full rounded-lg border border-line bg-black/30 px-2 py-1.5 outline-none" />}
          <Toggle checked={s.restoreTabs} onChange={(v) => set({ restoreTabs: v })} label={tr("Restore tabs on startup")} description={tr("Incognito tabs are never restored.")} />
          <Toggle checked={s.showClock} onChange={(v) => set({ showClock: v })} label={tr("Show clock on New Tab")} />
          <Toggle checked={s.bookmarksBar} onChange={(v) => set({ bookmarksBar: v })} label={tr("Show bookmarks bar")} description={tr("Under the address bar on wide screens (Ctrl+Shift+B).")} />
          {IS_NATIVE && <DefaultBrowserRow />}
          {installable && !IS_NATIVE && (
            <div className="flex items-center justify-between gap-4 py-1">
              <span className="text-sm text-fg">{tr("Install NEBULA X")}<span className="block text-xs text-muted">{tr("Its own window and icon on your desktop or home screen.")}</span></span>
              <Button variant="outline" data-testid="settings-install" onClick={() => void install.run()}><MonitorDown size={14} /> {tr("Install")}</Button>
            </div>
          )}
          {install.dialog}
          <div className="hidden pt-2 md:block" data-testid="shortcut-list">
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-muted">{tr("Keyboard shortcuts")}</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              {SHORTCUTS.map(([keys, what]) => (
                <div key={keys} className="contents"><dt><kbd className="rounded border border-line bg-black/30 px-1.5 py-0.5 font-mono text-[11px]">{keys}</kbd></dt><dd className="text-muted">{tr(what)}</dd></div>
              ))}
            </dl>
          </div>
        </>}
        {cat === "Appearance" && <>
          <div role="radiogroup" aria-label={tr("Style")} className="grid grid-cols-2 gap-2">
            {(["futuristic", "elegant"] as const).map((st) => (
              <button key={st} type="button" role="radio" aria-checked={s.style === st} data-testid={`style-${st}`} onClick={() => set({ style: st, styleChosen: true })}
                className={cx("rounded-xl border p-3 text-left text-xs", s.style === st ? "neon-border border-primary/60 bg-primary/10" : "border-line hover:bg-white/5")}>
                <span className={cx("mb-1 block text-base text-fg", st === "elegant" ? "nx-serif text-lg" : "font-display tracking-widest")}>{st === "elegant" ? tr("Elegant") : tr("Futuristic")}</span>
                <span className="text-muted">{st === "elegant" ? tr("Calm night sea, serif type") : tr("Neon grid, glow and motion")}</span>
              </button>
            ))}
          </div>
          {s.style === "elegant" && (
            <div className="flex items-center justify-between gap-4 py-1">
              <span className="text-sm text-fg">{tr("Colour")}</span>
              <TintPicker className="justify-end" />
            </div>
          )}
          {s.style === "elegant" && <p className="text-xs text-muted">{tr("Colour themes apply to the Futuristic style.")}</p>}
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((t) => (
              <button key={t.id} onClick={() => set({ theme: t.id, themeChosen: true })} className={cx("rounded-xl border p-2 text-left text-xs", s.theme === t.id ? "neon-border" : "border-line hover:bg-white/5")}>
                <span className="mb-1 flex gap-1">{t.swatch.map((c) => <span key={c} className="h-4 w-4 rounded-full" style={{ background: c }} />)}</span>{tr(t.name)}
              </button>
            ))}
          </div>
          <Select label={tr("Animation quality")} value={s.fx} onChange={(v) => set({ fx: v })} options={[{ value: "high", label: tr("High (glass, glow, animated gradients)") }, { value: "low", label: tr("Low (static effects)") }, { value: "off", label: tr("Off (no animations)") }]} />
        </>}
        {cat === "Search" && <>
          <Select label={tr("Default search engine")} value={s.searchEngine} onChange={(v) => set({ searchEngine: v })} options={SEARCH_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))} />
          <div className="rounded-lg border border-line p-2 text-xs text-muted">
            {tr("Type @keyword query in the address bar to search with another engine:")}
            <ul className="mt-1 grid grid-cols-2">{SEARCH_PROVIDERS.map((p) => <li key={p.id}>@{p.keyword} — {p.name}</li>)}</ul>
            {tr("Prefix with ? to force a search. Suggestions are local only (history, bookmarks, tabs).")}
          </div>
        </>}
        {cat === "Browser engine" && <>
          <Select label={tr("Remote browser engine")} value={s.defaultEngine} onChange={(v) => set({ defaultEngine: v as EngineChoice })} options={[{ value: "auto", label: tr("Automatic") }, ...engines.map((e) => ({ value: e.id as EngineChoice, label: `${e.id}${e.available ? "" : ` (${tr("not installed")})`}`, disabled: !e.available }))]} />
          <p className="text-xs text-muted">{tr("The engine applies only to Remote Browser mode, where pages are rendered on the server by a real browser and streamed to you. Fast and Compatibility modes always run in your own browser's engine — NEBULA X cannot change that.")}</p>
          <ul className="text-xs">{engines.map((e) => <li key={e.id}>{e.available ? "✅" : "⛔"} {e.id} — {e.available ? tr("{kind} streaming", { kind: e.streaming }) : e.reason ?? tr("unavailable")}</li>)}</ul>
        </>}
        {cat === "Proxy" && <>
          <Select label={tr("Default proxy mode")} value={s.defaultMode} onChange={(v) => set({ defaultMode: v as ProxyMode })} options={MODE_OPTIONS.map((o) => ({ ...o, label: tr(o.label) }))} />
          <ul className="space-y-1 text-xs text-muted">
            <li><b className="text-fg">{tr("Fast Proxy")}</b> — {tr("streaming server-side rewriting. Lowest latency, best for documents, news, search, wikis.")}</li>
            <li><b className="text-fg">{tr("Compatibility")}</b> — {tr("Scramjet service-worker engine over Wisp. Better for JavaScript-heavy apps.")} {compatSupported() ? "" : tr("Not available here (needs HTTPS or localhost).")}</li>
            <li><b className="text-fg">{tr("Remote Browser")}</b> — {tr("a real browser on the server; most compatible, highest bandwidth.")}</li>
            <li><b className="text-fg">{tr("Automatic")}</b> — {tr("starts with the lightest mode that is known to work for the site and moves up only after a measured failure.")}</li>
          </ul>
          <div className="text-xs">{tr("Egress connections")}: {(boot?.egress ?? []).map((e) => e.label).join(", ") || "—"}</div>
        </>}
        {cat === "Privacy" && <>
          <Toggle checked={s.adblock} onChange={(v) => set({ adblock: v })} label={tr("Block ads and trackers")} description={tr("AdGuard filter lists, built in. Can also be turned off for single sites in the Privacy center.")} />
          <Toggle checked={s.saveHistory} onChange={(v) => set({ saveHistory: v })} label={tr("Save browsing history")} />
          {!IS_NATIVE && <Toggle checked={s.autoLearning} onChange={(v) => set({ autoLearning: v })} label={tr("Learn proxy mode per site")} />}
          {IS_NATIVE && <>
            <Toggle checked={s.httpsUpgrade} onChange={(v) => set({ httpsUpgrade: v })} label={tr("Upgrade connections to HTTPS")} description={tr("Opens sites over HTTPS when they offer it; if a site has no HTTPS, it opens over HTTP once with a notice.")} />
            <Toggle checked={s.block3pCookies} onChange={(v) => set({ block3pCookies: v })} label={tr("Block third-party cookies")} description={tr("Other sites embedded in a page cannot set or read cookies (cross-site tracking).")} />
            <Toggle checked={s.gpc} onChange={(v) => set({ gpc: v })} label={tr("Send Global Privacy Control")} description={tr("Tells sites not to sell or share your data (Sec-GPC header). Sites decide whether to honour it.")} />
            <Toggle checked={s.clearOnExit} onChange={(v) => set({ clearOnExit: v })} label={tr("Clear cookies and site data on exit")} description={tr("History and bookmarks are kept; you are signed out of sites each time.")} />
          </>}
          <Button variant="outline" onClick={() => patchUI({ sidebar: "privacy" })}>{tr("Open Privacy center")}</Button>
        </>}
        {cat === "Security" && <>
          <Toggle checked={s.httpsWarning} onChange={(v) => set({ httpsWarning: v })} label={tr("Warn on HTTP (unencrypted) pages")} />
          {IS_NATIVE ? (
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted" data-testid="native-security">
              <li>{native.platform === "electron" ? tr("Pages run in Chromium's sandbox, each site in its own process (site isolation).") : tr("Pages run in Android's system WebView, which Google Play keeps up to date.")}</li>
              <li>{tr("TLS certificates are always validated; pages with certificate errors are not opened.")}</li>
              <li>{tr("Pages cannot reach the app: the interface and the pages are separate views.")}</li>
              <li>{tr("Incognito tabs use a separate in-memory profile that is deleted when the last incognito tab closes.")}</li>
            </ul>
          ) : (
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
            <li>{tr("Requests to private, loopback and link-local addresses are blocked (checked after DNS resolution, IP pinned to prevent rebinding).")}</li>
            <li>{tr("TLS certificates are always validated by the server.")}</li>
            <li>{tr("Each browser session gets isolated, server-side cookie jars; incognito jars are memory-only.")}</li>
            <li>{tr("Login protection")}: {boot?.authRequired ? tr("password required") : tr("none configured (set NEBULA_ACCESS_PASSWORD)")}.</li>
            <li>{tr("Content origin isolation")}: {boot?.contentOrigin ? boot.contentOrigin : tr("not configured — proxied pages share the app's origin (set NEBULA_CONTENT_ORIGIN)")}.</li>
          </ul>
          )}
        </>}
        {cat === "Downloads" && <>
          {!(IS_NATIVE && native.platform === "android") && <Toggle checked={s.askDownloadLocation} onChange={(v) => set({ askDownloadLocation: v })} label={tr("Ask where to save each file")} description={IS_NATIVE ? undefined : tr("Uses the File System Access API when supported; streams straight to disk.")} />}
          {IS_NATIVE && boot?.native?.downloadsDir && <p className="text-xs text-muted">{tr("Files are saved to {dir}", { dir: boot.native.downloadsDir })}</p>}
          <Button variant="outline" onClick={() => patchUI({ sidebar: "downloads" })}>{tr("Open Downloads")}</Button>
        </>}
        {cat === "Performance" && <>
          <Toggle checked={s.lowPower} onChange={(v) => set({ lowPower: v, fx: v ? "off" : s.fx === "off" ? "high" : s.fx })} label={tr("Low power mode")} description={tr("Disables animations and blur, suspends background tabs sooner (5 min).")} />
          <Select label={tr("Animation quality")} value={s.fx} onChange={(v) => set({ fx: v })} options={[{ value: "high", label: tr("High") }, { value: "low", label: tr("Low") }, { value: "off", label: tr("Off") }]} />
          <Toggle checked={s.memorySaver} onChange={(v) => set({ memorySaver: v })} label={tr("Memory saver")} description={tr("Unloads background tabs after inactivity; they reload when you return.")} />
          <Select label={tr("Suspend inactive tabs after")} value={String(s.suspendAfterMin)} onChange={(v) => set({ suspendAfterMin: Number(v) })} options={[5, 10, 20, 30, 60, 120].map((n) => ({ value: String(n), label: tr("{n} minutes", { n }) }))} />
          <div className="rounded-lg border border-line p-2">
            <div className="mb-1 text-xs font-semibold">{tr("Cache management")}</div>
            {IS_NATIVE ? <>
              <p className="mb-2 text-xs text-muted">{tr("Pages keep files in a disk cache so they open faster next time. Clearing it keeps your cookies and sign-ins.")}</p>
              <Button variant="outline" onClick={() => native.call("privacy.clearCache").then(() => toast(tr("Cache cleared")), () => toast(tr("Could not clear the cache"), "error"))}>{tr("Clear cache")}</Button>
            </> : <>
            <p className="mb-2 text-xs text-muted">{tr("The server's shared static cache holds only public files and is managed automatically (LRU, size-limited). You can clear this browser's local caches.")}</p>
            <Button variant="outline" onClick={async () => toast(tr("Cleared {n} local stores", { n: await clearCompatData() }))}>{tr("Clear local caches")}</Button>
            </>}
          </div>
        </>}
        {cat === "Advanced" && <>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportData}>{tr("Export settings & bookmarks")}</Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>{tr("Import…")}</Button>
            <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importData(f); e.target.value = ""; }} />
            <Button variant="danger" onClick={() => { set({ ...DEFAULT_SETTINGS }); toast(tr("Settings reset to defaults")); }}>{tr("Reset settings")}</Button>
          </div>
          {IS_NATIVE ? <div className="text-xs text-muted">{boot?.native?.engine} · {boot?.native?.os}</div> : <>
          <div className="text-xs text-muted">
            {tr("Server version")} {boot?.version ?? "—"} · runtime {boot?.runtimeVersion ?? "—"} · {tr("features")}: {Object.entries(boot?.features ?? {}).filter(([, v]) => v).map(([k]) => k).join(", ")}
          </div>
          <Button variant="ghost" onClick={async () => { try { const e = await api.metrics(); toast(tr("Server reachable · {n} requests served", { n: e.proxy.totals.requests })); } catch (err) { toast(tr("Server check failed: {msg}", { msg: (err as Error).message }), "error"); } }}>{tr("Check server connection")}</Button>
          </>}
        </>}
        {cat === "About" && <>
          <div className="flex items-center gap-3 rounded-xl border border-line bg-white/[0.03] p-3">
            <Logo tile size={44} title="NEBULA X" />
            <div>
              <div className="font-display text-sm tracking-[0.2em] text-fg">NEBULA X</div>
              <div className="text-xs text-muted" data-testid="about-version">{IS_NATIVE ? `${tr("Version {v}", { v: boot?.version ?? APP_VERSION })} · ${boot?.native?.engine ?? ""}` : <>{tr("Version {v}", { v: APP_VERSION })} · {tr("Server version")} {boot?.version ?? "—"}</>}</div>
            </div>
          </div>
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">{tr("What's new in {v}", { v: APP_VERSION.replace(/\.0$/, "") })}</h3>
            <ul className="space-y-1.5" data-testid="about-whatsnew">
              {WHATS_NEW.map((w) => <li key={w} className="flex gap-2 text-[13px] leading-snug text-fg/90"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />{tr(w)}</li>)}
            </ul>
          </div>
          <p className="text-xs text-muted">{IS_NATIVE ? tr("Open source. Pages open directly in the system's browser engine, without a proxy. Ad blocking uses AdGuard's filter lists (GPL-3.0), downloaded by the app and refreshed daily.") : tr("Open source: proxy engines, browser interface and the Android app. Ad blocking uses AdGuard's filter lists (GPL-3.0), downloaded by the server.")}</p>
        </>}
      </div>
    </div>
  );
}

/** Desktop app: make NEBULA X the system's browser for links opened from other apps. */
function DefaultBrowserRow() {
  const [isDefault, setIsDefault] = useState<boolean | null>(getState().boot?.native?.defaultBrowser ?? null);
  return (
    <div className="flex items-center justify-between gap-4 py-1" data-testid="default-browser">
      <span className="text-sm text-fg">{tr("Default browser")}<span className="block text-xs text-muted">{isDefault ? tr("NEBULA X opens links from other apps.") : tr("Links from other apps open in NEBULA X.")}</span></span>
      <Button variant="outline" disabled={!!isDefault} onClick={() => native.call<{ isDefault: boolean | null; message?: string }>("app.setDefault").then((r) => { setIsDefault(r.isDefault); if (r.message) toast(r.message); }, () => toast(tr("Could not change the default browser"), "error"))}>
        {isDefault ? tr("Already default") : tr("Make default")}
      </Button>
    </div>
  );
}
