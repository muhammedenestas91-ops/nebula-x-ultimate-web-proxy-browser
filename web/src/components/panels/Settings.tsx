import { useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import { compatSupported } from "../../lib/auto.ts";
import { SEARCH_PROVIDERS } from "../../lib/search.ts";
import { DEFAULT_SETTINGS, getState, patchSettings, patchUI, setState, toast, useStore, type EngineChoice, type ProxyMode, type Settings } from "../../lib/store.ts";
import { MODE_OPTIONS, THEMES } from "../views/NewTab.tsx";
import { Button, Select, Toggle, cx } from "../ui/primitives.tsx";
import { clearCompatData } from "./Privacy.tsx";

const CATEGORIES = ["General", "Appearance", "Search", "Browser engine", "Proxy", "Privacy", "Security", "Downloads", "Performance", "Advanced"] as const;
type Cat = (typeof CATEGORIES)[number];

export function SettingsPanel() {
  const [cat, setCat] = useState<Cat>("General");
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
      if (d.version !== 1) throw new Error("unknown format");
      setState((st) => ({
        ...st,
        settings: { ...st.settings, ...(typeof d.settings === "object" ? d.settings : {}) },
        bookmarks: Array.isArray(d.bookmarks) ? d.bookmarks : st.bookmarks,
        tiles: Array.isArray(d.tiles) ? d.tiles : st.tiles,
      }));
      toast("Settings imported");
    } catch (e) { toast(`Import failed: ${(e as Error).message}`, "error"); }
  };

  const engines = boot?.engines ?? [];
  return (
    <div className="text-sm">
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {CATEGORIES.map((c) => (
          <button key={c} role="tab" aria-selected={cat === c} onClick={() => setCat(c)} className={cx("rounded-lg px-2 py-1 text-xs", cat === c ? "bg-primary/25 text-fg neon-border" : "text-muted hover:bg-white/5")}>{c}</button>
        ))}
      </div>
      <div className="space-y-3" data-testid={`settings-${cat.toLowerCase().replace(/\s/g, "-")}`}>
        {cat === "General" && <>
          <Select label="Home page" value={s.homepage === "newtab" ? "newtab" : "url"} onChange={(v) => set({ homepage: v === "newtab" ? "newtab" : "https://duckduckgo.com/" })} options={[{ value: "newtab", label: "New Tab dashboard" }, { value: "url", label: "Custom address" }]} />
          {s.homepage !== "newtab" && <input aria-label="Home page URL" defaultValue={s.homepage} onBlur={(e) => set({ homepage: e.target.value || "newtab" })} className="w-full rounded-lg border border-line bg-black/30 px-2 py-1.5 outline-none" />}
          <Toggle checked={s.restoreTabs} onChange={(v) => set({ restoreTabs: v })} label="Restore tabs on startup" description="Incognito tabs are never restored." />
          <Toggle checked={s.showClock} onChange={(v) => set({ showClock: v })} label="Show clock on New Tab" />
        </>}
        {cat === "Appearance" && <>
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((t) => (
              <button key={t.id} onClick={() => set({ theme: t.id })} className={cx("rounded-xl border p-2 text-left text-xs", s.theme === t.id ? "neon-border" : "border-line hover:bg-white/5")}>
                <span className="mb-1 flex gap-1">{t.swatch.map((c) => <span key={c} className="h-4 w-4 rounded-full" style={{ background: c }} />)}</span>{t.name}
              </button>
            ))}
          </div>
          <Select label="Animation quality" value={s.fx} onChange={(v) => set({ fx: v })} options={[{ value: "high", label: "High (glass, glow, animated gradients)" }, { value: "low", label: "Low (static effects)" }, { value: "off", label: "Off (no animations)" }]} />
        </>}
        {cat === "Search" && <>
          <Select label="Default search engine" value={s.searchEngine} onChange={(v) => set({ searchEngine: v })} options={SEARCH_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))} />
          <div className="rounded-lg border border-line p-2 text-xs text-muted">
            Type <b className="text-fg">@keyword query</b> in the address bar to search with another engine:
            <ul className="mt-1 grid grid-cols-2">{SEARCH_PROVIDERS.map((p) => <li key={p.id}>@{p.keyword} — {p.name}</li>)}</ul>
            Prefix with <b className="text-fg">?</b> to force a search. Suggestions are local only (history, bookmarks, tabs).
          </div>
        </>}
        {cat === "Browser engine" && <>
          <Select label="Remote browser engine" value={s.defaultEngine} onChange={(v) => set({ defaultEngine: v as EngineChoice })} options={[{ value: "auto", label: "Automatic" }, ...engines.map((e) => ({ value: e.id as EngineChoice, label: `${e.id}${e.available ? "" : " (not installed)"}`, disabled: !e.available }))]} />
          <p className="text-xs text-muted">The engine applies only to <b>Remote Browser</b> mode, where pages are rendered on the server by a real browser and streamed to you. Fast and Compatibility modes always run in your own browser's engine — NEBULA X cannot change that.</p>
          <ul className="text-xs">{engines.map((e) => <li key={e.id}>{e.available ? "✅" : "⛔"} {e.id} — {e.available ? `${e.streaming} streaming` : e.reason ?? "unavailable"}</li>)}</ul>
        </>}
        {cat === "Proxy" && <>
          <Select label="Default proxy mode" value={s.defaultMode} onChange={(v) => set({ defaultMode: v as ProxyMode })} options={MODE_OPTIONS} />
          <ul className="space-y-1 text-xs text-muted">
            <li><b className="text-fg">Fast Proxy</b> — streaming server-side rewriting. Lowest latency, best for documents, news, search, wikis.</li>
            <li><b className="text-fg">Compatibility</b> — Scramjet service-worker engine over Wisp. Better for JavaScript-heavy apps. {compatSupported() ? "" : "Not available here (needs HTTPS or localhost)."}</li>
            <li><b className="text-fg">Remote Browser</b> — a real browser on the server; most compatible, highest bandwidth.</li>
            <li><b className="text-fg">Automatic</b> — starts with the lightest mode that is known to work for the site and moves up only after a measured failure.</li>
          </ul>
          <div className="text-xs">Egress connections: {(boot?.egress ?? []).map((e) => e.label).join(", ") || "—"}</div>
        </>}
        {cat === "Privacy" && <>
          <Toggle checked={s.saveHistory} onChange={(v) => set({ saveHistory: v })} label="Save browsing history" />
          <Toggle checked={s.autoLearning} onChange={(v) => set({ autoLearning: v })} label="Learn proxy mode per site" />
          <Button variant="outline" onClick={() => patchUI({ sidebar: "privacy" })}>Open Privacy center</Button>
        </>}
        {cat === "Security" && <>
          <Toggle checked={s.httpsWarning} onChange={(v) => set({ httpsWarning: v })} label="Warn on HTTP (unencrypted) pages" />
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
            <li>Requests to private, loopback and link-local addresses are blocked (checked after DNS resolution, IP pinned to prevent rebinding).</li>
            <li>TLS certificates are always validated by the server.</li>
            <li>Each browser session gets isolated, server-side cookie jars; incognito jars are memory-only.</li>
            <li>Login protection: {boot?.authRequired ? "password required" : "none configured (set NEBULA_ACCESS_PASSWORD)"}.</li>
            <li>Content origin isolation: {boot?.contentOrigin ? boot.contentOrigin : "not configured — proxied pages share the app's origin (set NEBULA_CONTENT_ORIGIN)"}.</li>
          </ul>
        </>}
        {cat === "Downloads" && <>
          <Toggle checked={s.askDownloadLocation} onChange={(v) => set({ askDownloadLocation: v })} label="Ask where to save each file" description="Uses the File System Access API when supported; streams straight to disk." />
          <Button variant="outline" onClick={() => patchUI({ sidebar: "downloads" })}>Open Downloads</Button>
        </>}
        {cat === "Performance" && <>
          <Toggle checked={s.lowPower} onChange={(v) => set({ lowPower: v, fx: v ? "off" : s.fx === "off" ? "high" : s.fx })} label="Low power mode" description="Disables animations and blur, suspends background tabs sooner (5 min)." />
          <Select label="Animation quality" value={s.fx} onChange={(v) => set({ fx: v })} options={[{ value: "high", label: "High" }, { value: "low", label: "Low" }, { value: "off", label: "Off" }]} />
          <Toggle checked={s.memorySaver} onChange={(v) => set({ memorySaver: v })} label="Memory saver" description="Unloads background tabs after inactivity; they reload when you return." />
          <Select label="Suspend inactive tabs after" value={String(s.suspendAfterMin)} onChange={(v) => set({ suspendAfterMin: Number(v) })} options={[5, 10, 20, 30, 60, 120].map((n) => ({ value: String(n), label: `${n} minutes` }))} />
          <div className="rounded-lg border border-line p-2">
            <div className="mb-1 text-xs font-semibold">Cache management</div>
            <p className="mb-2 text-xs text-muted">The server's shared static cache holds only public files and is managed automatically (LRU, size-limited). You can clear this browser's local caches.</p>
            <Button variant="outline" onClick={async () => toast(`Cleared ${await clearCompatData()} local stores`)}>Clear local caches</Button>
          </div>
        </>}
        {cat === "Advanced" && <>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportData}>Export settings & bookmarks</Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>Import…</Button>
            <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importData(f); e.target.value = ""; }} />
            <Button variant="danger" onClick={() => { set({ ...DEFAULT_SETTINGS }); toast("Settings reset to defaults"); }}>Reset settings</Button>
          </div>
          <div className="text-xs text-muted">
            Server version {boot?.version ?? "—"} · runtime {boot?.runtimeVersion ?? "—"} · features: {Object.entries(boot?.features ?? {}).filter(([, v]) => v).map(([k]) => k).join(", ")}
          </div>
          <Button variant="ghost" onClick={async () => { try { const e = await api.metrics(); toast(`Server reachable · ${e.proxy.totals.requests} requests served`); } catch (err) { toast(`Server check failed: ${(err as Error).message}`, "error"); } }}>Check server connection</Button>
        </>}
      </div>
    </div>
  );
}
