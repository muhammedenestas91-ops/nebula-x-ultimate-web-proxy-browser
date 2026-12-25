import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useStore } from "../lib/store.ts";
import { TAB_GRID, hasPreview, tabGridLayout } from "../lib/tabGrid.ts";
import { CompatView } from "./views/CompatView.tsx";
import { FastView } from "./views/FastView.tsx";
import { NewTab } from "./views/NewTab.tsx";
import { LazyRemoteView } from "../lib/lazy.ts";
import { FindBar } from "./FindBar.tsx";
import { useIsMobile } from "./Mobile.tsx";
import { cx } from "./ui/primitives.tsx";
import { LoadBoundary } from "./ui/LoadBoundary.tsx";
import { IS_NATIVE } from "../lib/native.ts";
import { NativeView } from "./views/NativeView.tsx";

function motionAllowed() {
  return document.documentElement.dataset.fx !== "off" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Renders every live tab. Background tabs stay mounted (hidden) so switching
 * is instant and state survives; suspended tabs (memory saver) are unmounted
 * and reload when activated.
 *
 * Phone tab overview: the same mounted pages are shown, scaled down, inside the overview's cards (live
 * previews). Nothing is reloaded or moved in the DOM: the viewport covers the screen under the overview and
 * each page is only transformed into its card. Scrolling and swipe-to-close move the previews through CSS
 * variables (--ov-scroll on the viewport, --dx on a preview) that the overview sets directly.
 */
export function Viewport() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const findOpen = useStore((s) => s.ui.findOpen);
  const tabsOpen = useStore((s) => s.ui.mobileTabsOpen);
  const isMobile = useIsMobile();
  // In the apps the pages are native views: the overview shows pictures of them instead (Mobile.tsx).
  const overview = tabsOpen && isMobile && !IS_NATIVE;
  const hidePages = IS_NATIVE && tabsOpen && isMobile;
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];

  // Size of the normal viewport, kept while the overview is open (pages keep their layout, only scaled).
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  useEffect(() => {
    const el = ref.current;
    if (!el || overview) return;
    const measure = () => {
      setSize({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
      const b = el.getBoundingClientRect();
      offset.current = { left: b.left, top: b.top };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overview]);

  const grid = overview ? tabGridLayout(window.innerWidth) : null;
  let index = -1;

  // Motion: the open page shrinks into its card when the overview opens and grows back from the chosen
  // card when it closes (transform / clip-path only, via the Web Animations API, so nothing re-renders).
  const els = useRef(new Map<string, HTMLDivElement>());
  const cards = useRef(new Map<string, { x: number; y: number; s: number; clip: number; r: number }>());
  const offset = useRef({ left: 0, top: 0 });
  const wasOverview = useRef(overview);
  const lastActive = useRef(active.id);
  useLayoutEffect(() => {
    const vp = ref.current;
    const opening = overview && !wasOverview.current;
    const closing = !overview && wasOverview.current;
    const switched = lastActive.current !== active.id;
    wasOverview.current = overview;
    lastActive.current = active.id;
    if (!vp || !motionAllowed()) return;
    const el = els.current.get(active.id);
    const ease = "cubic-bezier(.2,.8,.2,1)";
    if (opening && el) {
      el.animate([{ transform: `translate(${offset.current.left}px, ${offset.current.top}px) scale(1)`, clipPath: "inset(0px 0px 0px 0px round 0px 0px 0px 0px)" }], { duration: 300, easing: ease });
    } else if (closing && el) {
      const c = cards.current.get(active.id);
      if (!c) return;
      const r = vp.getBoundingClientRect();
      const scroll = parseFloat(vp.style.getPropertyValue("--ov-scroll")) || 0;
      el.animate([
        { transform: `translate(${c.x - r.left}px, ${c.y - scroll - r.top}px) scale(${c.s})`, clipPath: `inset(0px 0px ${c.clip}px 0px round ${c.r}px ${c.r}px 0px 0px)` },
        { transform: "translate(0px, 0px) scale(1)", clipPath: "inset(0px 0px 0px 0px round 0px 0px 0px 0px)" },
      ], { duration: 300, easing: ease });
    } else if (switched && !overview && el) {
      el.animate([{ opacity: 0.35, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  }, [overview, active.id]);

  return (
    <div
      ref={ref}
      className={overview ? "fixed inset-0 z-[49] overflow-hidden bg-bg" : "relative min-h-0 flex-1 overflow-hidden"}
      data-testid="viewport"
      data-overview={overview || undefined}
    >
      {tabs.map((t) => {
        index++;
        const visible = t.id === active.id;
        if (!t.url) return visible && !overview ? <div key={t.id} className="nx-anim-fade absolute inset-0 overflow-auto"><NewTab tab={t} /></div> : null;
        if (t.suspended && !visible) return null;
        const View = IS_NATIVE ? NativeView : t.effectiveMode === "remote" ? LazyRemoteView : t.effectiveMode === "compat" ? CompatView : FastView;
        let style: CSSProperties = { visibility: visible ? "visible" : "hidden", zIndex: visible ? 1 : 0 };
        if (grid && hasPreview(t)) {
          const { x, y } = grid.pos(index);
          const s = grid.cw / size.w;
          const r = TAB_GRID.radius / s;
          const clip = Math.max(0, size.h - grid.ph / s);
          cards.current.set(t.id, { x, y: TAB_GRID.header + y, s, clip, r });
          style = {
            visibility: "visible", zIndex: 1, pointerEvents: "none", right: "auto", bottom: "auto", width: size.w, height: size.h,
            transformOrigin: "0 0",
            transform: `translate(calc(${x}px + var(--dx, 0px)), calc(${TAB_GRID.header + y}px - var(--ov-scroll, 0px))) scale(${s})`,
            clipPath: `inset(0 0 ${clip}px 0 round ${r}px ${r}px 0 0)`,
            ["--d" as string]: `${Math.min(index, 8) * 35}ms`,
          };
        }
        return (
          <div key={`${t.id}:${t.effectiveMode}`} ref={(n) => { if (n) els.current.set(t.id, n); else els.current.delete(t.id); }}
            data-preview={overview ? t.id : undefined} className={cx("absolute inset-0", overview && !visible && "nx-anim-card")} style={style} aria-hidden={overview || !visible}>
            <LoadBoundary><View tab={t} visible={(visible || overview) && !hidePages} /></LoadBoundary>
          </div>
        );
      })}
      {!overview && !IS_NATIVE && findOpen && active.url && <div className="pointer-events-none absolute inset-0 z-30"><div className="pointer-events-auto"><FindBar tab={active} /></div></div>}
      {!overview && active.status.loading && <div className="loading-bar absolute inset-x-0 top-0 z-20 h-0.5" />}
    </div>
  );
}
