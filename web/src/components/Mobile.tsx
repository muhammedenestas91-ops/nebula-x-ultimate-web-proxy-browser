import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, Copy, EyeOff, Menu, Plus, RotateCw, Search, Share2, Star, X } from "lucide-react";
import { activate, closeTab, goBack, goForward, openTab, reload, stop, toggleBookmark } from "../lib/actions.ts";
import { patchUI, toast, useStore, type Tab } from "../lib/store.ts";
import { Omnibox } from "./Omnibox.tsx";
import { SECTIONS, SidebarPanel } from "./Sidebar.tsx";
import { MODE_COLOR } from "./TabStrip.tsx";
import { modeMenuItems } from "./Toolbar.tsx";
import { ContextMenu, Favicon, cx } from "./ui/primitives.tsx";
import { tabTitle, tr } from "../lib/i18n.ts";
import { TAB_GRID, hasPreview, tabGridLayout } from "../lib/tabGrid.ts";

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
    <div className="safe-bottom relative bg-surface px-2 pt-2 md:hidden" data-testid="mobile-bar">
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
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  // Previews (Viewport.tsx) follow this list's scroll position.
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    document.querySelector<HTMLElement>('[data-testid="viewport"]')?.style.setProperty("--ov-scroll", `${e.currentTarget.scrollTop}px`);
  };
  useEffect(() => {
    if (!open) document.querySelector<HTMLElement>('[data-testid="viewport"]')?.style.removeProperty("--ov-scroll");
  }, [open]);
  const grid = tabGridLayout(width);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex flex-col md:hidden" data-testid="mobile-tab-grid"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
        >
          <div className="flex shrink-0 items-center justify-between bg-bg px-3" style={{ height: TAB_GRID.header }}>
            <span className="text-sm font-semibold tracking-widest"><span className="text-gradient">{tabs.length}</span> {tr("TABS")}</span>
            <div className="flex gap-2">
              <button className="rounded-lg border border-line px-3 py-1.5 text-sm" onClick={() => { void openTab({ incognito: true }); close(); }}><EyeOff size={14} className="inline" /> {tr("Incognito")}</button>
              <button className="bg-gradient-brand rounded-lg px-3 py-1.5 text-sm font-medium text-white" onClick={close}>{tr("Done")}</button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
            <div className="relative" style={{ height: grid.height(tabs.length + 1) }}>
              {tabs.map((t, i) => {
                const { x, y } = grid.pos(i);
                return (
                  <SwipeCard key={t.id} id={t.id} width={grid.cw} onClose={() => closeTab(t.id)} style={{ left: x, top: y, width: grid.cw, height: grid.ch }}>
                    <div className={cx("flex h-full flex-col overflow-hidden rounded-2xl border", t.id === activeId ? "border-primary/70 ring-1 ring-primary/40" : "border-line", t.incognito && "border-accent/50")}>
                      <button className="relative block w-full shrink-0 text-left" style={{ height: grid.ph }} onClick={() => { activate(t.id); close(); }} aria-label={tabTitle(t)}>
                        {!hasPreview(t) && (
                          <span className="grid h-full w-full place-items-center bg-surface">
                            {t.incognito ? <EyeOff size={30} className="text-accent" /> : <Favicon src={t.favicon ?? t.url} size={34} incognito={t.incognito} />}
                          </span>
                        )}
                      </button>
                      <div className="flex min-w-0 flex-1 items-center gap-2 border-t border-line bg-surface pl-2.5 pr-1">
                        {t.incognito ? <EyeOff size={14} className="shrink-0 text-accent" /> : <Favicon src={t.favicon ?? t.url} size={14} incognito={t.incognito} />}
                        <button className="min-w-0 flex-1 truncate text-left text-xs" onClick={() => { activate(t.id); close(); }}>{tabTitle(t)}</button>
                        <button aria-label={tr("Close {title}", { title: tabTitle(t) })} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted" onClick={() => closeTab(t.id)}><X size={15} /></button>
                      </div>
                    </div>
                  </SwipeCard>
                );
              })}
              {(() => {
                const { x, y } = grid.pos(tabs.length);
                return <button aria-label={tr("New tab")} className="absolute grid place-items-center rounded-2xl border border-dashed border-line bg-bg text-muted" style={{ left: x, top: y, width: grid.cw, height: grid.ch }} onClick={() => { void openTab(); close(); }}><Plus size={26} /></button>;
              })()}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * A tab card that closes when swiped sideways (past about a third of its width). Vertical movement is left to
 * the list's own scrolling. The card's live preview (in the viewport) is moved along through --dx.
 */
function SwipeCard({ id, width, onClose, style, children }: { id: string; width: number; onClose: () => void; style: React.CSSProperties; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const st = useRef<{ x: number; y: number; dx: number; drag: boolean; pid: number } | null>(null);
  const moved = useRef(false);
  const preview = () => document.querySelector<HTMLElement>(`[data-preview="${CSS.escape(id)}"]`);
  const place = (dx: number, animate: boolean) => {
    const el = ref.current;
    if (!el) return;
    const fade = String(1 - Math.min(Math.abs(dx) / width, 0.8));
    const tr = animate ? "transform .2s ease, opacity .2s ease" : "none";
    el.style.transition = tr; el.style.transform = `translateX(${dx}px)`; el.style.opacity = fade;
    const p = preview();
    if (p) { p.style.transition = tr; p.style.setProperty("--dx", `${dx}px`); p.style.opacity = fade; }
  };
  const settle = () => {
    const p = preview();
    if (p) p.style.transition = "none";
  };
  const end = () => {
    const s = st.current;
    st.current = null;
    if (!s?.drag) return;
    if (Math.abs(s.dx) > width * 0.35) {
      place(Math.sign(s.dx) * window.innerWidth, true);
      window.setTimeout(onClose, 180);
    } else {
      place(0, true);
      window.setTimeout(settle, 220);
    }
  };
  return (
    <div
      ref={ref}
      className="absolute touch-pan-y select-none"
      style={style}
      data-testid="tab-card"
      onPointerDown={(e) => { if (e.button === 0) { st.current = { x: e.clientX, y: e.clientY, dx: 0, drag: false, pid: e.pointerId }; moved.current = false; } }}
      onPointerMove={(e) => {
        const s = st.current;
        if (!s || e.pointerId !== s.pid) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (!s.drag) {
          if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) { s.drag = true; moved.current = true; ref.current?.setPointerCapture(e.pointerId); }
          else if (Math.abs(dy) > 10) { st.current = null; return; }
          else return;
        }
        s.dx = dx;
        place(dx, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onClickCapture={(e) => { if (moved.current) { e.stopPropagation(); e.preventDefault(); moved.current = false; } }}
    >
      {children}
    </div>
  );
}

/** Quick actions for the page in the active tab (phones have no keyboard shortcuts or right-click menu). */
function PageActions() {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeId));
  if (!tab?.url) return null;
  const url = tab.url;
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: tab.title, url }); } catch { /* cancelled */ }
    } else {
      await navigator.clipboard.writeText(url).then(() => toast(tr("Address copied")), () => toast(tr("Could not copy the address"), "error"));
    }
  };
  const act = "flex flex-1 flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] text-muted active:bg-white/10";
  return (
    <div className="flex gap-1 border-b border-line px-3 pb-2 pt-1" data-testid="page-actions">
      <button className={act} onClick={() => void share()}><Share2 size={18} className="text-fg" />{tr("Share")}</button>
      <button className={act} onClick={() => void navigator.clipboard.writeText(url).then(() => toast(tr("Address copied")), () => toast(tr("Could not copy the address"), "error"))}><Copy size={18} className="text-fg" />{tr("Copy address")}</button>
      <button className={act} onClick={() => patchUI({ sidebar: null, findOpen: true })}><Search size={18} className="text-fg" />{tr("Find in page")}</button>
    </div>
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
            <PageActions />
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
