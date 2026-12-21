import { useState } from "react";
import { MousePointerClick, ShieldBan, ShieldCheck, ShieldOff, X } from "lucide-react";
import { pageToolsAvailable, pickElement } from "../../lib/pagetools.ts";
import { api } from "../../lib/api.ts";
import { countFor, hostOfUrl, isAllowed, refreshAdblockInfo, toggleSite, useAdblockInfo } from "../../lib/adblock.ts";
import { reload } from "../../lib/actions.ts";
import { activeTab, patchSettings, patchUI, toast, useStore } from "../../lib/store.ts";
import { locale, tr } from "../../lib/i18n.ts";
import { Button, Toggle, cx } from "../ui/primitives.tsx";

/** Privacy center section for the built-in blocker (AdGuard filter lists). */
export function AdblockSection() {
  const enabled = useStore((s) => s.settings.adblock);
  const allow = useStore((s) => s.settings.adblockAllow);
  const tab = useStore((s) => activeTab(s));
  const info = useAdblockInfo();
  const host = hostOfUrl(tab.url);
  const siteOff = isAllowed(host);
  const st = info?.status;
  const here = countFor(info, tab.url);
  const n = (v: number) => v.toLocaleString(locale());

  const setEnabled = (v: boolean) => {
    patchSettings({ adblock: v });
    toast(v ? tr("Ad blocker on") : tr("Ad blocker off"));
    if (tab.url) setTimeout(() => reload(tab.id), 300);
  };
  const toggleHere = () => {
    if (!host) return;
    toggleSite(host);
    toast(siteOff ? tr("Blocking turned back on for {host}", { host }) : tr("Blocking turned off for {host}", { host }));
    setTimeout(() => reload(tab.id), 300);
  };

  return (
    <section className={cx("rounded-xl border p-3", enabled ? "border-emerald-400/40 bg-emerald-400/[0.04]" : "border-line")} data-testid="adblock-section">
      <div className="mb-1 flex items-center gap-2 font-semibold">
        {enabled ? <ShieldCheck size={15} className="text-emerald-300" /> : <ShieldOff size={15} className="text-muted" />}
        {tr("Ad & tracker blocker")}
        <span className="ml-auto rounded-full border border-line px-2 py-0.5 text-[10px] font-normal text-muted">AdGuard</span>
      </div>
      <p className="mb-2 text-xs text-muted">
        {tr("Built in and runs on the server with AdGuard's filter lists (Base, Turkish and DNS filter), updated daily. It blocks ad and tracker requests and hides ad slots in Fast mode, and cuts connections to ad servers in Compatibility mode.")}
      </p>
      <Toggle checked={enabled} onChange={setEnabled} label={tr("Block ads and trackers")} />
      {enabled && (
        <div className="mt-2 space-y-2">
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-lg border border-line bg-black/20 p-2">
              <div className="text-lg font-semibold tabular-nums text-fg" data-testid="adblock-here">{n(here)}</div>
              <div className="text-[11px] text-muted">{tr("blocked on this site")}</div>
            </div>
            <div className="rounded-lg border border-line bg-black/20 p-2">
              <div className="text-lg font-semibold tabular-nums text-fg" data-testid="adblock-total">{n(info?.stats.total ?? 0)}</div>
              <div className="text-[11px] text-muted">{tr("blocked this session")}</div>
            </div>
          </div>
          {host && (
            <Button variant="outline" className="w-full" onClick={toggleHere} data-testid="adblock-site">
              {siteOff ? <ShieldCheck size={13} /> : <ShieldBan size={13} />}
              {siteOff ? tr("Turn blocking back on for {host}", { host }) : tr("Turn off on {host}", { host })}
            </Button>
          )}
          <p className="text-[11px] text-muted">
            {!st ? tr("Checking…") : st.available
              ? tr("{net} network and {css} hiding rules from {lists} lists · updated {time}", { net: n(st.networkRules), css: n(st.cosmeticRules), lists: st.lists, time: st.updatedAt ? new Date(st.updatedAt).toLocaleString(locale(), { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "—" })
              : st.loading ? tr("Downloading the filter lists…") : tr("Filter lists could not be loaded on the server; nothing is blocked right now.")}
          </p>
          {allow.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold text-muted">{tr("Turned off on these sites")}</div>
              <div className="flex flex-wrap gap-1.5">
                {allow.map((h) => (
                  <span key={h} className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs">
                    {h}
                    <button aria-label={tr("Remove {host}", { host: h })} onClick={() => toggleSite(h)} className="text-muted hover:text-fg"><X size={11} /></button>
                  </span>
                ))}
              </div>
            </div>
          )}
          {tab.url && (
            <Button variant="outline" className="w-full" disabled={!pageToolsAvailable(tab)} data-testid="adblock-pick"
              onClick={() => { if (window.matchMedia("(max-width: 767px)").matches) patchUI({ sidebar: null }); pickElement(tab); }}>
              <MousePointerClick size={13} /> {tr("Hide an element on this page…")}
            </Button>
          )}
          <OwnRules />
          <button className="text-[11px] text-muted underline-offset-2 hover:underline" onClick={async () => { await api.adblockResetStats().catch(() => {}); refreshAdblockInfo(); }}>{tr("Reset counters")}</button>
        </div>
      )}
    </section>
  );
}

/** "My rules": the user's own filter rules (AdGuard syntax), including the ones the element picker made. */
function OwnRules() {
  const rules = useStore((s) => s.settings.adblockRules ?? []);
  const [text, setText] = useState<string | null>(null);
  const value = text ?? rules.join("\n");
  const save = () => {
    const next = value.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 500);
    patchSettings({ adblockRules: next });
    setText(null);
    toast(tr("Rules saved. Reload the page to see them."));
  };
  return (
    <details className="rounded-lg border border-line p-2 text-xs" data-testid="adblock-rules">
      <summary className="cursor-pointer select-none font-semibold text-fg/90">{tr("My rules")} ({rules.length})</summary>
      <p className="my-1.5 text-muted">{tr("One rule per line, AdGuard syntax: ||ads.example.com^ blocks a host, example.com##.banner hides an element on a site.")}</p>
      <textarea value={value} onChange={(e) => setText(e.target.value)} rows={5} spellCheck={false} aria-label={tr("My rules")}
        className="w-full resize-y rounded-md border border-line bg-black/30 p-2 font-mono text-[11px] text-fg outline-none focus:border-primary/60" />
      <div className="mt-1.5 flex justify-end gap-2">
        {text !== null && <Button variant="ghost" onClick={() => setText(null)}>{tr("Cancel")}</Button>}
        <Button variant="primary" onClick={save} disabled={text === null}>{tr("Save")}</Button>
      </div>
    </details>
  );
}

/** Toolbar shield: how many requests were blocked on the current site; opens the privacy center. */
export function AdblockBadge({ url, onOpen, className }: { url: string | null; onOpen(): void; className?: string }) {
  const enabled = useStore((s) => s.settings.adblock);
  const info = useAdblockInfo();
  const count = countFor(info, url);
  const off = !enabled || isAllowed(hostOfUrl(url));
  const label = off ? tr("Ad blocker is off here") : tr("{n} ads and trackers blocked on this site", { n: count });
  return (
    <button onClick={onOpen} aria-label={label} title={label} data-testid="adblock-badge"
      className={cx("relative inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-white/10", className)}>
      {off ? <ShieldOff size={16} className="text-muted" /> : <ShieldCheck size={16} className={count ? "text-emerald-300" : "text-fg/80"} />}
      {!off && count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-emerald-500 px-1 text-center text-[9px] font-bold leading-4 text-black">{count > 99 ? "99+" : count}</span>
      )}
    </button>
  );
}
