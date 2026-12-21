import { useEffect, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useAdblockInfo } from "../../lib/adblock.ts";
import { APP_VERSION } from "../../lib/whatsnew.ts";
import { ELEGANT_TINTS } from "../../lib/tints.ts";
import { InstallButton } from "../Install.tsx";
import { Nebula } from "../ui/Nebula.tsx";
import { Logo, LogoEmblem } from "../ui/Logo.tsx";
import { flushSync } from "react-dom";
import { motion } from "motion/react";
import { Check, Cpu, EyeOff, Palette, Pencil, Plus, Settings2, ShieldAlert, Sparkles, WandSparkles, X, Zap } from "lucide-react";
import { Omnibox } from "../Omnibox.tsx";
import { locale, tr } from "../../lib/i18n.ts";
import { addTile, navigate, openTab, removeTile } from "../../lib/actions.ts";
import { SEARCH_PROVIDERS, type SearchProvider } from "../../lib/search.ts";
import { displayUrl } from "../../lib/omnibox.ts";
import { getState, patchSettings, patchUI, updateTab, useStore, type ProxyMode, type Tab, type ThemeId } from "../../lib/store.ts";
import { Water } from "../ui/Water.tsx";
import { Button, Favicon, Modal, Select, cx, timeAgo } from "../ui/primitives.tsx";

export const THEMES: { id: ThemeId; name: string; swatch: string[] }[] = [
  { id: "nebula", name: "Nebula Purple", swatch: ["#8b5cf6", "#00d4ff", "#ff0080"] },
  { id: "cyber", name: "Cyber Blue", swatch: ["#00d4ff", "#39ffb6", "#8b5cf6"] },
  { id: "amoled", name: "AMOLED Black", swatch: ["#000000", "#a78bfa", "#00d4ff"] },
  { id: "crimson", name: "Crimson Red", swatch: ["#ef4444", "#fb7185", "#f59e0b"] },
  { id: "midnight", name: "Midnight", swatch: ["#6366f1", "#38bdf8", "#f472b6"] },
  { id: "emerald", name: "Emerald Green", swatch: ["#10b981", "#a3e635", "#22d3ee"] },
  { id: "gold", name: "Royal Gold", swatch: ["#f59e0b", "#fde047", "#fb7185"] },
  { id: "ice", name: "Ice Blue", swatch: ["#7dd3fc", "#e0f2fe", "#a5b4fc"] },
  { id: "sakura", name: "Sakura Pink", swatch: ["#f472b6", "#f9a8d4", "#c084fc"] },
];
export const MODE_OPTIONS: { value: ProxyMode; label: string }[] = [
  { value: "auto", label: "Automatic" }, { value: "fast", label: "Fast Proxy" }, { value: "compat", label: "Compatibility" }, { value: "remote", label: "Remote Browser" },
];

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // tick on the minute boundary only: the display has no seconds
    let t = 0;
    const arm = () => { t = window.setTimeout(() => { setNow(new Date()); arm(); }, 60_000 - (Date.now() % 60_000) + 50); };
    arm();
    return () => window.clearTimeout(t);
  }, []);
  return now;
}

function Clock() {
  const now = useNow();
  return (
    <div className="text-center">
      <div className="nx-glow-text font-display text-4xl font-semibold tabular-nums tracking-wider text-fg sm:text-6xl">{now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</div>
      <div className="mt-1 text-xs uppercase tracking-[0.25em] text-muted sm:text-sm">{now.toLocaleDateString(locale(), { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</div>
    </div>
  );
}

function QuietClock() {
  const now = useNow();
  return (
    <p className="text-sm tracking-wide text-muted">
      <span className="tabular-nums text-fg/90">{now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</span>
      <span className="mx-2 opacity-50">·</span>{now.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" })}
    </p>
  );
}

/** The "Change" button: switches between the futuristic and the elegant style, with a cross-fade where supported. */
export function toggleStyle() {
  const next = getState().settings.style === "elegant" ? "futuristic" : "elegant";
    // Until a theme is picked by hand, the futuristic style opens in Crimson Red.
  const s = getState().settings;
  const theme = next === "futuristic" && !s.themeChosen ? { theme: "crimson" as const } : {};
  const apply = () => flushSync(() => patchSettings({ style: next, styleChosen: true, ...theme }));
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (doc.startViewTransition && getState().settings.fx !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches) doc.startViewTransition(apply);
  else apply();
}

/** Accent colours of the elegant style: small quiet swatches. */
export function TintPicker({ className }: { className?: string }) {
  const tint = useStore((s) => s.settings.elegantTint);
  return (
    <div role="radiogroup" aria-label={tr("Colour")} className={cx("flex flex-wrap items-center justify-center gap-2", className)} data-testid="tint-picker">
      {ELEGANT_TINTS.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={tint === t.id} title={tr(t.name)} aria-label={tr(t.name)}
          onClick={() => patchSettings({ elegantTint: t.id })}
          className={cx("nx-press h-6 w-6 rounded-full border transition", tint === t.id ? "scale-110 border-white/80 ring-2 ring-white/20" : "border-white/15 opacity-70 hover:opacity-100")}
          style={{ background: `radial-gradient(circle at 35% 30%, #ffffffaa, ${t.color} 45%, ${t.color})` }} />
      ))}
    </div>
  );
}

/** Blocker counter for the new tab page: what the built-in AdGuard filtering has stopped this session. */
function BlockedStat({ quiet }: { quiet?: boolean }) {
  const on = useStore((s) => s.settings.adblock);
  const info = useAdblockInfo();
  const n = info?.stats.total ?? 0;
  return (
    <button type="button" onClick={() => patchUI({ sidebar: "privacy" })} data-testid="newtab-blocked"
      className={cx("mx-auto flex items-center gap-2 rounded-full px-3 py-1 text-xs transition", quiet ? "text-muted hover:text-fg" : "nx-chip border border-line bg-surface/60 text-muted hover:text-fg")}>
      {on ? <ShieldCheck size={13} className="text-emerald-300" /> : <ShieldOff size={13} />}
      {on ? tr("{n} ads and trackers blocked this session", { n: n.toLocaleString(locale()) }) : tr("Ad blocker is off")}
    </button>
  );
}

/** Shown once per release: opens Settings → About with the list of what changed. */
function WhatsNewChip() {
  const seen = useStore((s) => s.settings.whatsNewSeen);
  if (seen === APP_VERSION) return null;
  const v = APP_VERSION.replace(/\.0$/, "");
  return (
    <div className="nx-anim-fade mx-auto flex items-center rounded-full border border-primary/40 bg-primary/10 text-xs text-fg" data-testid="whatsnew">
      <button type="button" className="flex items-center gap-1.5 py-1 pl-3 pr-1" onClick={() => { patchSettings({ whatsNewSeen: APP_VERSION }); patchUI({ sidebar: "settings", settingsCat: "About" }); }}>
        <Sparkles size={13} className="text-primary" /> {tr("New in NEBULA X {v}: see what changed", { v })}
      </button>
      <button type="button" aria-label={tr("Close")} title={tr("Close")} data-testid="whatsnew-close" onClick={() => patchSettings({ whatsNewSeen: APP_VERSION })}
        className="grid h-7 w-7 place-items-center rounded-full text-muted hover:text-fg"><X size={13} /></button>
    </div>
  );
}

function ChangeButton({ elegant }: { elegant: boolean }) {
  return (
    <div className="absolute right-3 top-3 z-10 flex items-center gap-2 sm:right-5 sm:top-5">
    <InstallButton elegant={elegant} />
    <button type="button" data-testid="change-style" onClick={toggleStyle} title={tr("Switch style")} aria-label={tr("Switch style")}
      className={cx("flex items-center gap-2 rounded-full px-4 py-2 text-sm transition",
        elegant ? "border border-white/15 bg-white/[0.06] text-fg hover:bg-white/[0.12]" : "nx-chip border border-primary/50 bg-surface/80 font-display text-xs tracking-[0.2em] text-fg shadow-[0_0_22px_-6px_var(--nx-primary)] hover:border-secondary")}>
      <WandSparkles size={15} className={elegant ? "text-primary" : "text-secondary"} /> Change
    </button>
    </div>
  );
}

/** Thin-line version of the NEBULA X logo for the elegant style. */
function Mark() {
  return <Logo line className="h-16 w-16 text-fg/90" />;
}


function EngineChip({ p, active, onPick, quiet }: { p: SearchProvider; active: boolean; onPick(): void; quiet?: boolean }) {
  return (
    <button
      type="button" role="radio" aria-checked={active} data-testid={`engine-${p.id}`} onClick={onPick} title={tr("Search with {name}", { name: p.name })}
      className={cx("nx-chip flex shrink-0 items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-xs font-medium",
        quiet ? (active ? "border-white/30 bg-black/45 text-fg" : "border-white/10 bg-black/35 text-fg/75 hover:text-fg") : active ? "text-fg" : "border-line bg-surface-2/70 text-muted hover:text-fg")}
      style={active && !quiet ? { borderColor: p.color, background: `color-mix(in srgb, ${p.color} 20%, transparent)`, boxShadow: `0 0 18px -4px ${p.color}, inset 0 0 12px -6px ${p.color}` } : undefined}
    >
      <span className="grid h-6 w-6 place-items-center rounded-full bg-white/95"><Favicon src={p.icon} size={15} fallback={{ label: p.name, color: p.color }} /></span>
      {p.name}
      {active && <Check size={13} style={{ color: p.color }} />}
    </button>
  );
}

function IncognitoNote({ quiet }: { quiet?: boolean }) {
  return (
    <div className={cx("flex max-w-xl items-start gap-3 rounded-xl border p-3 text-sm text-fg", quiet ? "nx-quiet" : "border-accent/30 bg-accent/10")}>
      <EyeOff size={18} className="mt-0.5 shrink-0 text-accent" />
      <div>
        <b>{tr("Incognito tab.")}</b> {tr("History, tabs and downloads are not saved, and this tab gets its own temporary cookie jar that is deleted when the last incognito tab closes.")}
        <span className="mt-1 block text-muted">{tr("Incognito is not anonymity: websites still see this server's IP address, your account logins still identify you, and the server operator's network can observe traffic.")}</span>
      </div>
    </div>
  );
}

function EngineChips({ quiet }: { quiet?: boolean }) {
  const engine = useStore((s) => s.settings.searchEngine);
  return (
    <div role="radiogroup" aria-label={tr("Search engine")} className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-20 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0">
      {SEARCH_PROVIDERS.map((p) => <EngineChip key={p.id} p={p} quiet={quiet} active={engine === p.id} onPick={() => patchSettings({ searchEngine: p.id })} />)}
    </div>
  );
}

function ModeSelect({ tab }: { tab: Tab }) {
  return (
    <label className="flex items-center gap-2">
      <Cpu size={14} className="text-secondary" /><span className="uppercase tracking-widest">{tr("Mode")}</span>
      <Select label={tr("Default proxy mode")} value={tab.mode} onChange={(v) => { patchSettings({ defaultMode: v }); updateTab(tab.id, { mode: v }); }} options={MODE_OPTIONS.map((o) => ({ ...o, label: tr(o.label) }))} />
    </label>
  );
}

function Tiles({ tab, panel }: { tab: Tab; panel: string }) {
  const tiles = useStore((s) => s.tiles);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: "", url: "" });
  return (
    <section className="w-full">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted">{tr("Quick access")}</h2>
        <div className="flex gap-1">
          <Button onClick={() => setAdding(true)} className="text-xs"><Plus size={13} /> {tr("Add")}</Button>
          <Button onClick={() => setEditing((e) => !e)} className={cx("text-xs", editing && "bg-primary/25")}><Pencil size={13} /> {editing ? tr("Done") : tr("Edit")}</Button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        {tiles.map((t, i) => (
          <motion.div key={t.id} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: Math.min(i, 10) * 0.03 }} className="relative">
            <button type="button" data-testid="tile" onClick={() => !editing && navigate(tab.id, t.url)} onAuxClick={(e) => e.button === 1 && void openTab({ url: t.url, background: true })}
              className={cx(panel, "group flex w-full flex-col items-center gap-2 rounded-2xl px-2 py-4 transition hover:-translate-y-0.5 hover:border-primary/60")}>
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/90 shadow-[0_0_18px_-6px_var(--nx-primary)] ring-1 ring-white/10 transition group-hover:ring-2 group-hover:ring-primary/70"><Favicon src={`${new URL(t.url).origin}/favicon.ico`} size={24} fallback={{ label: t.title || t.url }} /></span>
              <span className="w-full truncate text-center text-xs text-fg">{t.title}</span>
            </button>
            {editing && <button type="button" aria-label={tr("Remove {title}", { title: t.title })} onClick={() => removeTile(t.id)} className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-white shadow"><X size={13} /></button>}
          </motion.div>
        ))}
      </div>
      {adding && (
        <Modal title={tr("Add quick access tile")} onClose={() => setAdding(false)}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addTile(form.title, form.url); setForm({ title: "", url: "" }); setAdding(false); }}>
            <input autoFocus placeholder={tr("Name (optional)")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
            <input placeholder="example.com" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
            <div className="flex justify-end gap-2"><Button onClick={() => setAdding(false)}>{tr("Cancel")}</Button><Button variant="primary" type="submit">{tr("Add tile")}</Button></div>
          </form>
        </Modal>
      )}
    </section>
  );
}

function Lists({ tab, panel }: { tab: Tab; panel: string }) {
  const bookmarks = useStore((s) => s.bookmarks);
  const history = useStore((s) => s.history);
  const recent = tab.incognito ? [] : history.filter((h) => !h.title.endsWith("— search")).slice(0, 8);
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
      <section className={cx(panel, "min-w-0 rounded-2xl p-4")}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">{tr("Bookmarks")}</h2>
        {bookmarks.length === 0 && <p className="text-sm text-muted">{tr("No bookmarks yet. Press Ctrl+D on any page.")}</p>}
        <ul className="space-y-0.5">
          {bookmarks.slice(0, 8).map((b) => (
            <li key={b.id}><button type="button" onClick={() => navigate(tab.id, b.url)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5"><Favicon src={b.favicon} /><span className="min-w-0 flex-1 truncate">{b.title}</span></button></li>
          ))}
        </ul>
        {bookmarks.length > 8 && <button className="mt-1 text-xs text-secondary" onClick={() => patchUI({ sidebar: "bookmarks" })}>{tr("All bookmarks →")}</button>}
      </section>
      <section className={cx(panel, "min-w-0 rounded-2xl p-4")}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">{tr("Recently visited")}</h2>
        {recent.length === 0 && <p className="text-sm text-muted">{tab.incognito ? tr("Not shown in incognito.") : tr("Nothing yet.")}</p>}
        <ul className="space-y-0.5">
          {recent.map((h) => (
            <li key={h.url}><button type="button" onClick={() => navigate(tab.id, h.url)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5"><Favicon src={h.favicon} /><span className="min-w-0 flex-1 truncate">{h.title || displayUrl(h.url)}</span><span className="shrink-0 text-[11px] text-muted">{timeAgo(h.lastVisit)}</span></button></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Footer() {
  return (
    <>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => void openTab({ incognito: true })}><EyeOff size={14} /> {tr("New incognito tab")}</Button>
        <Button onClick={() => patchUI({ sidebar: "settings" })}><Settings2 size={14} /> {tr("Settings")}</Button>
        <Button onClick={() => patchUI({ sidebar: "performance" })}><Zap size={14} /> {tr("Performance")}</Button>
        <Button onClick={() => patchUI({ sidebar: "privacy" })}><ShieldAlert size={14} /> {tr("Privacy center")}</Button>
      </div>
      <p className="flex items-center gap-1.5 text-center text-[11px] text-muted"><Sparkles size={12} className="shrink-0" /> {tr("Address bar suggestions come only from your local history, bookmarks and tabs — no queries are sent while you type.")}</p>
    </>
  );
}

export function NewTab({ tab }: { tab: Tab }) {
  const style = useStore((s) => s.settings.style);
  return style === "elegant" ? <ElegantNewTab tab={tab} /> : <FuturisticNewTab tab={tab} />;
}

function FuturisticNewTab({ tab }: { tab: Tab }) {
  const settings = useStore((s) => s.settings);
  const focusKey = useStore((s) => s.ui.omniboxFocus);
  const still = settings.lowPower || settings.fx === "off";
  const sheet = useStore((s) => !!s.ui.sidebar);
  const covered = sheet && typeof window !== "undefined" && window.innerWidth < 768;
  return (
    <div className="starfield relative h-full overflow-hidden" data-testid="newtab" data-style="futuristic">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <Nebula theme={settings.theme} still={still} paused={covered} />
      </div>
      <ChangeButton elegant={false} />
      <div className="absolute inset-0 overflow-y-auto">
      <div className="relative mx-auto flex min-h-full max-w-4xl flex-col items-center gap-6 px-4 pb-24 pt-[7vh] sm:gap-8 sm:px-5 sm:pt-[8vh]">
        {settings.showClock && <Clock />}
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="flex flex-col items-center gap-3">
          <LogoEmblem />
          <h1 className="font-display text-3xl font-bold tracking-[0.22em] sm:text-4xl"><span className="text-gradient">NEBULA X</span></h1>
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-[0.4em] text-muted sm:text-xs"><span className="h-px w-6 bg-gradient-to-r from-transparent to-secondary" />{tr("Hypercore Edition")}<span className="h-px w-6 bg-gradient-to-l from-transparent to-secondary" /></p>
        </motion.div>

        {tab.incognito && <IncognitoNote />}

        <div className="w-full max-w-2xl">
          <div className="nx-hud"><div className="nx-frame"><div className="bg-surface"><Omnibox tab={tab} variant="hero" autoFocusKey={focusKey} /></div></div></div>
          <EngineChips />
          <div className="mt-2 flex flex-col items-center gap-2"><BlockedStat /><WhatsNewChip /></div>
          <div className="nx-panel neon-border mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-3 rounded-2xl px-4 py-3 text-xs text-muted">
            <ModeSelect tab={tab} />
            <div className="flex items-center gap-2">
              <Palette size={14} className="text-accent" /><span className="uppercase tracking-widest">{tr("Theme")}</span>
              <div className="flex flex-wrap justify-center gap-1.5">
                {THEMES.map((t) => (
                  <button key={t.id} type="button" title={tr(t.name)} aria-label={tr("Theme {name}", { name: tr(t.name) })} onClick={() => patchSettings({ theme: t.id, themeChosen: true })}
                    className={cx("nx-chip h-7 w-7 rounded-full border-2", settings.theme === t.id ? "border-white shadow-[0_0_14px_-2px_var(--nx-primary)]" : "border-transparent opacity-60 hover:opacity-100")}
                    style={{ background: `linear-gradient(135deg, ${t.swatch.join(",")})` }} />
                ))}
              </div>
            </div>
          </div>
        </div>

        <Tiles tab={tab} panel="nx-panel neon-border" />
        <Lists tab={tab} panel="nx-panel neon-border" />
        <Footer />
      </div>
      </div>
    </div>
  );
}

function ElegantNewTab({ tab }: { tab: Tab }) {
  const settings = useStore((s) => s.settings);
  const focusKey = useStore((s) => s.ui.omniboxFocus);
  const still = settings.lowPower || settings.fx === "off";
  // On a phone the section sheet covers the water: stop drawing it meanwhile.
  const sheet = useStore((s) => !!s.ui.sidebar);
  const covered = sheet && typeof window !== "undefined" && window.innerWidth < 768;
  return (
    <div className="relative h-full overflow-hidden bg-[#06080c]" data-testid="newtab" data-style="elegant">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_80%_at_45%_60%,#122030,#06080c_70%)]">
        <Water still={still} paused={covered} tint={settings.elegantTint} />
      </div>
      <div className="absolute left-4 top-3 z-10 select-none sm:left-6 sm:top-4"><span className="flex items-center gap-2"><Logo line className="h-7 w-7 text-fg/85" /><span className="nx-serif text-[2rem] italic leading-none text-fg">Nebula</span></span></div>
      <ChangeButton elegant />
      <div className="absolute inset-0 overflow-y-auto">
        <div className="relative mx-auto flex min-h-full max-w-3xl flex-col items-center gap-6 px-5 pb-24 pt-[16vh] sm:pt-[20vh]">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: "easeOut" }} className="flex flex-col items-center gap-4 text-center">
            <Mark />
            <h1 className="nx-serif text-[2.75rem] leading-tight text-fg sm:text-6xl">{tr("Where to next?")}</h1>
            {settings.showClock && <QuietClock />}
          </motion.div>
          {tab.incognito && <IncognitoNote quiet />}
          <div className="w-full max-w-2xl">
            <Omnibox tab={tab} variant="hero" skin="pill" autoFocusKey={focusKey} />
            <EngineChips quiet />
            <div className="mt-2 flex flex-col items-center gap-2"><BlockedStat quiet /><WhatsNewChip /></div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs text-muted"><ModeSelect tab={tab} /><TintPicker /></div>
          </div>
          <div className="mt-[8vh] w-full space-y-6">
            <Tiles tab={tab} panel="nx-quiet" />
            <Lists tab={tab} panel="nx-quiet" />
            <Footer />
          </div>
        </div>
      </div>
    </div>
  );
}
