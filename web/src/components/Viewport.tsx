import { useStore } from "../lib/store.ts";
import { CompatView } from "./views/CompatView.tsx";
import { FastView } from "./views/FastView.tsx";
import { NewTab } from "./views/NewTab.tsx";
import { RemoteView } from "./views/RemoteView.tsx";
import { FindBar } from "./FindBar.tsx";

/**
 * Renders every live tab. Background tabs stay mounted (hidden) so switching
 * is instant and state survives; suspended tabs (memory saver) are unmounted
 * and reload when activated.
 */
export function Viewport() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const findOpen = useStore((s) => s.ui.findOpen);
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden" data-testid="viewport">
      {tabs.map((t) => {
        const visible = t.id === active.id;
        if (!t.url) return visible ? <div key={t.id} className="absolute inset-0 overflow-auto"><NewTab tab={t} /></div> : null;
        if (t.suspended && !visible) return null;
        const View = t.effectiveMode === "remote" ? RemoteView : t.effectiveMode === "compat" ? CompatView : FastView;
        return (
          <div key={`${t.id}:${t.effectiveMode}`} className="absolute inset-0" style={{ visibility: visible ? "visible" : "hidden", zIndex: visible ? 1 : 0 }} aria-hidden={!visible}>
            <View tab={t} visible={visible} />
          </div>
        );
      })}
      {findOpen && active.url && <div className="pointer-events-none absolute inset-0 z-30"><div className="pointer-events-auto"><FindBar tab={active} /></div></div>}
      {active.status.loading && <div className="loading-bar absolute inset-x-0 top-0 z-20 h-0.5" />}
    </div>
  );
}
