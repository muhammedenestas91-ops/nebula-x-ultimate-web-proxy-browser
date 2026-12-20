import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useStore } from "../lib/store.ts";
import { TAB_GRID, hasPreview, tabGridLayout } from "../lib/tabGrid.ts";
import { CompatView } from "./views/CompatView.tsx";
import { FastView } from "./views/FastView.tsx";
import { NewTab } from "./views/NewTab.tsx";
import { RemoteView } from "./views/RemoteView.tsx";
import { FindBar } from "./FindBar.tsx";
import { useIsMobile } from "./Mobile.tsx";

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
  const overview = tabsOpen && isMobile;
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];

  // Size of the normal viewport, kept while the overview is open (pages keep their layout, only scaled).
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  useEffect(() => {
    const el = ref.current;
    if (!el || overview) return;
    const measure = () => setSize({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overview]);

  const grid = overview ? tabGridLayout(window.innerWidth) : null;
  let index = -1;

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
        if (!t.url) return visible && !overview ? <div key={t.id} className="absolute inset-0 overflow-auto"><NewTab tab={t} /></div> : null;
        if (t.suspended && !visible) return null;
        const View = t.effectiveMode === "remote" ? RemoteView : t.effectiveMode === "compat" ? CompatView : FastView;
        let style: CSSProperties = { visibility: visible ? "visible" : "hidden", zIndex: visible ? 1 : 0 };
        if (grid && hasPreview(t)) {
          const { x, y } = grid.pos(index);
          const s = grid.cw / size.w;
          const r = TAB_GRID.radius / s;
          style = {
            visibility: "visible", zIndex: 1, pointerEvents: "none", right: "auto", bottom: "auto", width: size.w, height: size.h,
            transformOrigin: "0 0",
            transform: `translate(calc(${x}px + var(--dx, 0px)), calc(${TAB_GRID.header + y}px - var(--ov-scroll, 0px))) scale(${s})`,
            clipPath: `inset(0 0 ${Math.max(0, size.h - grid.ph / s)}px 0 round ${r}px ${r}px 0 0)`,
          };
        }
        return (
          <div key={`${t.id}:${t.effectiveMode}`} data-preview={overview ? t.id : undefined} className="absolute inset-0" style={style} aria-hidden={overview || !visible}>
            <View tab={t} visible={visible || overview} />
          </div>
        );
      })}
      {!overview && findOpen && active.url && <div className="pointer-events-none absolute inset-0 z-30"><div className="pointer-events-auto"><FindBar tab={active} /></div></div>}
      {!overview && active.status.loading && <div className="loading-bar absolute inset-x-0 top-0 z-20 h-0.5" />}
    </div>
  );
}
