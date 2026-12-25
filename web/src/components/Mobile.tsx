import { useEffect, useRef, useState } from "react";
import { BookOpen, MoonStar, ShieldCheck, ShieldOff } from "lucide-react";
import { darkFor, pageToolsAvailable, toggleDarkSite, toggleReader } from "../lib/pagetools.ts";
import { countFor, hostOfUrl, isAllowed, useAdblockInfo } from "../lib/adblock.ts";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { Lock, LockOpen } from "lucide-react";
import { ArrowLeft, ArrowRight, Copy, EyeOff, Menu, Plus, RotateCw, Search, Share2, Star, X } from "lucide-react";
import { activate, closeTab, goBack, goForward, openTab, reload, stop, toggleBookmark } from "../lib/actions.ts";
import { patchUI, toast, useStore, type Tab } from "../lib/store.ts";
import { Omnibox } from "./Omnibox.tsx";
import { SECTIONS, SidebarPanel } from "./Sidebar.tsx";
import { MODE_COLOR } from "./TabStrip.tsx";
import { modeMenuItems, navAvailability } from "./Toolbar.tsx";
import { IS_NATIVE } from "../lib/native.ts";
import { NativeThumb } from "./views/NativeView.tsx";
import { ContextMenu, Favicon, cx } from "./ui/primitives.tsx";
import { Logo } from "./ui/Logo.tsx";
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
  const { canBack, canFwd } = navAvailability(tab);
  const btn = "nx-press grid h-11 w-11 place-items-center rounded-xl text-fg active:bg-white/10 disabled:opacity-30";
  return (
    <div className="safe-bottom relative bg-surface px-2 pt-2 md:hidden" data-testid="mobile-bar">
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent opacity-80" />
      {tab.status.loading && <div aria-hidden className="loading-bar absolute inset-x-0 top-0 h-0.5" />}
      <div className="flex items-center gap-1.5">
        {IS_NATIVE ? (
          <button aria-label={tr("Privacy center")} data-testid="mobile-shield" onClick={() => patchUI({ sidebar: "privacy" })}
            className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2/80 active:bg-white/10">
            {tab.incognito ? <EyeOff size={16} className="text-accent" /> : tab.url && !tab.url.startsWith("https:") ? <LockOpen size={15} className="text-amber-300" /> : <Lock size={15} className={tab.url ? "text-emerald-300" : "text-muted"} />}
            {tab.url && (tab.blocked ?? 0) > 0 && (
              <span data-testid="mobile-blocked" aria-label={tr("{n} ads and trackers blocked", { n: tab.blocked ?? 0 })}
                className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-primary px-1 text-center text-[9px] font-bold leading-[18px] text-white tabular-nums shadow">{(tab.blocked ?? 0) > 99 ? "99+" : tab.blocked}</span>
            )}
          </button>
        ) : (
        <button
            aria-label={tr("Proxy mode")} className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2/80 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted active:bg-white/10"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setModeMenu({ x: r.left, y: r.top - 330 }); }}
          >
            {tab.incognito
              ? <EyeOff size={16} className="text-accent" />
              : <><span className="h-2 w-2 rounded-full" style={{ background: tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "var(--nx-muted)", boxShadow: `0 0 8px ${tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "transparent"}` }} />{tr(MODE_SHORT[tab.effectiveMode ?? tab.mode] ?? "Auto")}</>}
          </button>
        )}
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
          className={cx("fixed inset-0 z-50 flex flex-col md:hidden", IS_NATIVE && "bg-bg")} data-testid="mobile-tab-grid"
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
                  <SwipeCard key={t.id} id={t.id} width={grid.cw} onClose={() => closeTab(t.id)} style={{ left: x, top: y, width: grid.cw, height: grid.ch, ["--d" as string]: `${Math.min(i, 8) * 35}ms`, ...(t.id === activeId ? { animation: "nx-fade .3s ease-out backwards" } : null) }}>
                    <div className={cx("flex h-full flex-col overflow-hidden rounded-2xl border", t.id === activeId ? "border-primary/70 ring-1 ring-primary/40" : "border-line", t.incognito && "border-accent/50")}>
                      <button className="relative block w-full shrink-0 text-left" style={{ height: grid.ph }} onClick={() => { activate(t.id); close(); }} aria-label={tabTitle(t)}>
                        {IS_NATIVE && hasPreview(t) && <NativeThumb tab={t} />}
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
                return <button aria-label={tr("New tab")} style={{ left: x, top: y, width: grid.cw, height: grid.ch, ["--d" as string]: `${Math.min(tabs.length, 8) * 35}ms` }} className="nx-anim-card absolute grid place-items-center rounded-2xl border border-dashed border-line bg-bg text-muted" onClick={() => { void openTab(); close(); }}><Plus size={26} /></button>;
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
      className="nx-anim-card absolute touch-pan-y select-none"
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
  const adEnabled = useStore((s) => s.settings.adblock);
  useStore((s) => s.settings.darkSites);
  const adInfo = useAdblockInfo();
  if (!tab?.url) return null;
  const url = tab.url;
  const tools = pageToolsAvailable(tab);
  const dark = darkFor(url);
  const adOff = !adEnabled || isAllowed(hostOfUrl(url));
  const blocked = countFor(adInfo, url);
  const copy = () => void navigator.clipboard.writeText(url).then(() => toast(tr("Address copied")), () => toast(tr("Could not copy the address"), "error"));
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: tab.title, url }); } catch { /* cancelled */ }
    } else copy();
  };
  const act = "flex flex-1 items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.04] px-2 py-2.5 text-xs text-fg active:scale-[0.97] active:bg-white/10 transition";
  return (
    <div className="space-y-2" data-testid="page-actions">
      <div className="flex gap-2">
      <button className={act} onClick={() => void share()}><Share2 size={16} className="text-secondary" />{tr("Share")}</button>
      <button className={act} onClick={copy}><Copy size={16} className="text-secondary" />{tr("Copy")}</button>
      <button className={act} onClick={() => patchUI({ sidebar: null, findOpen: true })}><Search size={16} className="text-secondary" />{tr("Find")}</button>
      </div>
      <div className="flex gap-2">
        <button className={act} disabled={!tools} onClick={() => { patchUI({ sidebar: null }); toggleReader(tab); }} data-testid="m-reader"><BookOpen size={16} className="text-secondary" />{tr("Read")}</button>
        <button className={cx(act, dark && "border-primary/50 bg-primary/15")} disabled={!tools} onClick={() => toggleDarkSite(tab)}><MoonStar size={16} className="text-secondary" />{tr("Dark")}</button>
        <button className={act} onClick={() => patchUI({ sidebar: "privacy" })} data-testid="m-adblock">
          {adOff ? <ShieldOff size={16} className="text-muted" /> : <ShieldCheck size={16} className="text-emerald-300" />}
          {adOff ? tr("Off") : <span className="tabular-nums">{blocked}</span>}
        </button>
      </div>
    </div>
  );
}

/** Every section at a glance (no sideways scrolling, nothing cut off). */
function SectionGrid({ current }: { current: string }) {
  return (
    <nav className="grid grid-cols-3 gap-2" aria-label={tr("Sections")}>
      {SECTIONS.filter((s) => s.id !== "home").map((s) => (
        <button key={s.id} onClick={() => patchUI({ sidebar: s.id })}
          className={cx("group flex flex-col items-center gap-1.5 rounded-2xl px-1 py-2.5 text-[11px] leading-tight transition active:scale-[0.96]",
            current === s.id ? "bg-primary/15 text-fg" : "text-fg/80 active:bg-white/[0.06]")}>
          <span className={cx("grid h-11 w-11 place-items-center rounded-2xl border transition",
            current === s.id ? "border-primary/50 bg-primary/20 text-fg" : "border-white/[0.07] bg-gradient-to-b from-white/[0.07] to-white/[0.02] text-fg/90")}>{s.icon}</span>
          <span className="w-full truncate text-center">{tr(s.label)}</span>
        </button>
      ))}
    </nav>
  );
}

/** Bottom sheet that hosts the sidebar sections on small screens. Drag the top bar down to close it. */
export function MobileSheet() {
  const section = useStore((s) => s.ui.sidebar);
  const drag = useDragControls();
  const close = () => patchUI({ sidebar: null });
  const home = section === "home";
  const info = SECTIONS.find((s) => s.id === section);
  return (
    <AnimatePresence>
      {section && (
        <motion.div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
          <motion.div
            className={cx("safe-bottom relative flex max-h-[90vh] flex-col overflow-hidden rounded-t-[1.75rem] border-t border-white/10 bg-surface shadow-[0_-18px_50px_-20px_var(--nx-primary)]", !home && "h-[82vh]")}
            data-testid="mobile-sheet"
            initial={{ y: "40%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", damping: 32, stiffness: 380 }}
            drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, i) => { if (i.offset.y > 90 || i.velocity.y > 600) close(); }}
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent" />
            <div className="shrink-0 touch-none select-none px-4 pb-2 pt-2" onPointerDown={(e) => drag.start(e)}>
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
              <div className="flex h-10 items-center gap-2">
                {home ? (
                  <>
                    <Logo tile size={30} />
                    <span className="font-display text-sm font-semibold tracking-[0.25em] text-fg">NEBULA X</span>
                  </>
                ) : (
                  <>
                    <button aria-label={tr("Back")} onClick={() => patchUI({ sidebar: "home" })} className="-ml-1 grid h-9 w-9 place-items-center rounded-full text-fg active:bg-white/10"><ArrowLeft size={19} /></button>
                    <span className="text-primary">{info?.icon}</span>
                    <h2 className="text-base font-semibold text-fg">{tr(info?.label ?? "")}</h2>
                  </>
                )}
                <button aria-label={tr("Close")} onClick={close} className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-muted active:bg-white/15"><X size={17} /></button>
              </div>
            </div>
            <div key={section} className={cx("min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4", home ? "nx-anim-fade" : "nx-anim-section")}>
              {home ? (
                <div className="space-y-4">
                  <PageActions />
                  <SectionGrid current={section} />
                  <div className="h-px bg-white/[0.06]" />
                  <SidebarPanel section="home" />
                </div>
              ) : <SidebarPanel section={section} />}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
