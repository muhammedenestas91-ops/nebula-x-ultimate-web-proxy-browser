import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { navigate, openTab } from "../lib/actions.ts";
import { activeTab, useStore, type Bookmark } from "../lib/store.ts";
import { tr } from "../lib/i18n.ts";
import { ContextMenu, Favicon, type MenuItem } from "./ui/primitives.tsx";

const open = (b: Bookmark, newTab: boolean) => {
  const t = activeTab();
  if (newTab) void openTab({ url: b.url, incognito: t.incognito });
  else navigate(t.id, b.url);
};

/** Bookmarks bar under the toolbar (desktop): the newest bookmarks; what does not fit goes in a » menu. */
export function BookmarksBar() {
  const bookmarks = useStore((s) => s.bookmarks);
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(bookmarks.length);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  // Measure how many chips fit on one line.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const max = el.clientWidth - 48;
      let used = 0;
      let n = 0;
      for (const c of Array.from(el.querySelectorAll<HTMLElement>("[data-chip]"))) {
        used += c.offsetWidth + 4;
        if (used > max) break;
        n++;
      }
      setFit(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bookmarks]);

  if (!bookmarks.length) return null;
  const chip = (b: Bookmark, hidden: boolean) => (
    <button key={b.id} data-chip title={`${b.title}\n${b.url}`}
      className="flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg/85 hover:bg-white/10"
      style={hidden ? { visibility: "hidden", position: "absolute" } : undefined}
      onClick={(e) => open(b, e.ctrlKey || e.metaKey)}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); open(b, true); } }}
      onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: [
        { label: tr("Open"), onClick: () => open(b, false) },
        { label: tr("Open in new tab"), onClick: () => open(b, true) },
        { label: tr("Open in incognito tab"), onClick: () => void openTab({ url: b.url, incognito: true }) },
      ] }); }}>
      <Favicon src={b.favicon ?? b.url} size={14} fallback={{ label: b.title }} />
      <span className="truncate">{b.title || b.url}</span>
    </button>
  );
  const rest = bookmarks.slice(fit);
  return (
    <div ref={ref} className="relative flex h-8 items-center gap-1 overflow-hidden px-2" data-testid="bookmarks-bar">
      {bookmarks.map((b, i) => chip(b, i >= fit))}
      {rest.length > 0 && (
        <button className="ml-auto flex shrink-0 items-center gap-0.5 rounded-md px-2 py-1 text-xs text-muted hover:bg-white/10" aria-label={tr("More bookmarks")}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4, items: rest.map((b) => ({ label: b.title || b.url, onClick: () => open(b, false) })) }); }}>
          » <ChevronDown size={12} />
        </button>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
