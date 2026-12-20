import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, EyeOff, Menu, Plus, RotateCw, Star, X } from "lucide-react";
import { activate, closeTab, goBack, goForward, openTab, reload, stop, toggleBookmark } from "../lib/actions.ts";
import { patchUI, useStore, type Tab } from "../lib/store.ts";
import { Omnibox } from "./Omnibox.tsx";
import { SECTIONS, SidebarPanel } from "./Sidebar.tsx";
import { MODE_COLOR } from "./TabStrip.tsx";
import { modeMenuItems } from "./Toolbar.tsx";
import { ContextMenu, Favicon, cx } from "./ui/primitives.tsx";
import { tabTitle, tr } from "../lib/i18n.ts";

export function useIsMobile() {
  const q = "(max-width: 767px)";
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}

const MODE_SHORT: Record<string, string> = { auto: "Auto", fast: "Fast", compat: "Compat", remote: "Remote" };

/** Bottom address bar + navigation, reachable with one thumb. */
export function MobileBar({ tab }: { tab: Tab }) {
  const count = useStore((s) => s.tabs.length);
  const focusKey = useStore((s) => s.ui.omniboxFocus);
  const bookmarked = useStore((s) => !!tab.url && s.bookmarks.some((b) => b.url === tab.url));
  const [modeMenu, setModeMenu] = useState<{ x: number; y: number } | null>(null);
  const canBack = tab.effectiveMode === "remote" ? !!tab.url : tab.history.index > 0;
  const canFwd = tab.effectiveMode === "remote" ? !!tab.url : tab.history.index < tab.history.entries.length - 1;
  const btn = "grid h-11 w-11 place-items-center rounded-xl text-fg active:bg-white/10 disabled:opacity-30";
  return (
    <div className="safe-bottom relative bg-surface/95 px-2 pt-2 backdrop-blur md:hidden" data-testid="mobile-bar">
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent opacity-80" />
      {tab.status.loading && <div aria-hidden className="loading-bar absolute inset-x-0 top-0 h-0.5" />}
      <div className="flex items-center gap-1.5">
        <button
          aria-label={tr("Proxy mode")} className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2/80 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted active:bg-white/10"
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setModeMenu({ x: r.left, y: r.top - 330 }); }}
        >
          {tab.incognito
            ? <EyeOff size={16} className="text-accent" />
            : <><span className="h-2 w-2 rounded-full" style={{ background: tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "var(--nx-muted)", boxShadow: `0 0 8px ${tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "transparent"}` }} />{tr(MODE_SHORT[tab.effectiveMode ?? tab.mode] ?? "Auto")}</>}
        </button>
        <div className="min-w-0 flex-1"><Omnibox tab={tab} variant="mobile" autoFocusKey={focusKey} /></div>
        {tab.status.loading
          ? <button aria-label={tr("Stop")} className={btn} onClick={() => stop(tab.id)}><X size={18} /></button>
          : <button aria-label={tr("Reload")} className={btn} disabled={!tab.url} onClick={() => reload(tab.id)}><RotateCw size={17} /></button>}
      </div>
      <nav className="mt-1 flex items-center justify-between pb-1" aria-label={tr("Browser navigation")}>
        <button aria-label={tr("Back")} className={btn} disabled={!canBack} onClick={() => goBack(tab.id)}><ArrowLeft size={20} /></button>
        <button aria-label={tr("Forward")} className={btn} disabled={!canFwd} onClick={() => goForward(tab.id)}><ArrowRight size={20} /></button>
        <button aria-label={tr("New tab")} className={btn} onClick={() => void openTab()}><Plus size={22} /></button>
        <button aria-label={tr("Bookmark")} className={btn} disabled={!tab.url} onClick={() => toggleBookmark(tab)}><Star size={19} className={bookmarked ? "fill-amber-300 text-amber-300" : ""} /></button>
        <button aria-label={tr("Tabs ({n})", { n: count })} data-testid="mobile-tabs" className={btn} onClick={() => patchUI({ mobileTabsOpen: true })}>
          <span className="grid h-6 min-w-6 place-items-center rounded-md border-2 border-primary px-0.5 text-[11px] font-bold text-fg shadow-[0_0_10px_-2px_var(--nx-primary)]">{count > 99 ? "99+" : count}</span>
        </button>
        <button aria-label={tr("Menu")} data-testid="mobile-menu" className={btn} onClick={() => patchUI({ sidebar: "home" })}><Menu size={20} /></button>
      </nav>
      {modeMenu && <ContextMenu x={modeMenu.x} y={Math.max(8, modeMenu.y)} items={modeMenuItems(tab)} onClose={() => setModeMenu(null)} />}
    </div>
  );
}

/** Touch tab switcher (grid of cards). */
export function MobileTabs() {
  const open = useStore((s) => s.ui.mobileTabsOpen);
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const close = () => patchUI({ mobileTabsOpen: false });
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex flex-col bg-bg/95 backdrop-blur md:hidden" data-testid="mobile-tab-grid"
          initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 40 }} transition={{ duration: 0.18 }}
        >
          <div className="flex items-center justify-between p-3">
            <span className="font-display text-sm font-semibold tracking-widest"><span className="text-gradient">{tabs.length}</span> {tr("TABS")}</span>
            <div className="flex gap-2">
              <button className="rounded-lg border border-line px-3 py-1.5 text-sm" onClick={() => { void openTab({ incognito: true }); close(); }}><EyeOff size={14} className="inline" /> {tr("Incognito")}</button>
              <button className="bg-gradient-brand rounded-lg px-3 py-1.5 text-sm font-medium text-white" onClick={close}>{tr("Done")}</button>
            </div>
          </div>
          <div className="grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto p-3">
            {tabs.map((t) => (
              <div key={t.id} className={cx("relative flex h-36 flex-col rounded-2xl border p-3", t.id === activeId ? "neon-border bg-primary/10" : "border-line bg-surface", t.incognito && "border-accent/50")}>
                <button className="flex min-h-0 flex-1 flex-col items-start gap-2 text-left" onClick={() => { activate(t.id); close(); }}>
                  {t.incognito ? <EyeOff size={20} className="text-accent" /> : <Favicon src={t.favicon ?? t.url} size={20} incognito={t.incognito} />}
                  <span className="line-clamp-3 text-sm">{tabTitle(t)}</span>
                  {t.url && <span className="w-full truncate text-xs text-muted">{new URL(t.url).host}</span>}
                </button>
                <button aria-label={tr("Close {title}", { title: tabTitle(t) })} className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/40" onClick={() => closeTab(t.id)}><X size={15} /></button>
              </div>
            ))}
            <button className="grid h-36 place-items-center rounded-2xl border border-dashed border-line text-muted" onClick={() => { void openTab(); close(); }}><Plus size={26} /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Bottom sheet that hosts the sidebar sections on small screens (bottom navigation). */
export function MobileSheet() {
  const section = useStore((s) => s.ui.sidebar);
  return (
    <AnimatePresence>
      {section && (
        <motion.div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/50 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => patchUI({ sidebar: null })}>
          <motion.div
            className="safe-bottom flex max-h-[88vh] flex-col rounded-t-3xl border-t border-line bg-surface" data-testid="mobile-sheet"
            initial={{ y: 60 }} animate={{ y: 0 }} exit={{ y: 60 }} transition={{ duration: 0.18 }} onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-white/20" />
            <div className="min-h-0 flex-1 overflow-y-auto p-3"><SidebarPanel section={section} /></div>
            <nav className="no-scrollbar flex gap-1 overflow-x-auto border-t border-line p-2" aria-label={tr("Sections")}>
              {SECTIONS.map((s) => (
                <button key={s.id} onClick={() => patchUI({ sidebar: s.id })} className={cx("flex min-w-16 flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px]", section === s.id ? "bg-primary/20 text-fg" : "text-muted")}>
                  {s.icon}{tr(s.label)}
                </button>
              ))}
            </nav>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
