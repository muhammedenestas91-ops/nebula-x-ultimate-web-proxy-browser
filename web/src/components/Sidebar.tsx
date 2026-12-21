import { LoadBoundary } from "./ui/LoadBoundary.tsx";
import { Bookmark, Download, Gauge, History, Home, Layers, Loader2, Search, Settings, Shield, X, Gamepad2 } from "lucide-react";
import { LazyGamesPanel, LazyPerformancePanel, LazyPrivacyPanel, LazySettingsPanel } from "../lib/lazy.ts";
import { Logo } from "./ui/Logo.tsx";
import { patchUI, useStore, type SidebarSection } from "../lib/store.ts";
import { BookmarksPanel, DownloadsPanel, HistoryPanel, HomePanel, SearchPanel, TabsPanel } from "./panels/Lists.tsx";
import { cx } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";

export const SECTIONS: { id: SidebarSection; label: string; icon: React.ReactNode }[] = [
  { id: "home", label: "Home", icon: <Home size={18} /> },
  { id: "search", label: "Search", icon: <Search size={18} /> },
  { id: "tabs", label: "Tabs", icon: <Layers size={18} /> },
  { id: "bookmarks", label: "Bookmarks", icon: <Bookmark size={18} /> },
  { id: "history", label: "History", icon: <History size={18} /> },
  { id: "downloads", label: "Downloads", icon: <Download size={18} /> },
  { id: "privacy", label: "Privacy", icon: <Shield size={18} /> },
  { id: "performance", label: "Performance", icon: <Gauge size={18} /> },
  { id: "games", label: "Games", icon: <Gamepad2 size={18} /> },
  { id: "settings", label: "Settings", icon: <Settings size={18} /> },
];

export function SidebarPanel({ section }: { section: SidebarSection }) {
  return (
    <LoadBoundary key={section} fallback={<div className="grid h-32 place-items-center text-muted" role="status" aria-label={tr("Loading")}><Loader2 size={20} className="animate-spin" /></div>}>
      <PanelFor section={section} />
    </LoadBoundary>
  );
}

function PanelFor({ section }: { section: SidebarSection }) {
  switch (section) {
    case "home": return <HomePanel />;
    case "search": return <SearchPanel />;
    case "tabs": return <TabsPanel />;
    case "bookmarks": return <BookmarksPanel />;
    case "history": return <HistoryPanel />;
    case "downloads": return <DownloadsPanel />;
    case "privacy": return <LazyPrivacyPanel />;
    case "performance": return <LazyPerformancePanel />;
    case "settings": return <LazySettingsPanel />;
    case "games": return <LazyGamesPanel />;
  }
}

/** Desktop: icon rail + collapsible panel. */
export function Sidebar() {
  const open = useStore((s) => s.ui.sidebar);
  const activeDownloads = useStore((s) => s.downloads.some((d) => d.state === "active" || d.state === "remote-progress"));
  return (
    <div className="hidden h-full md:flex">
      <nav aria-label={tr("Sidebar")} className="flex w-12 flex-col items-center gap-1 border-r border-line bg-surface/60 py-2">
        <Logo tile size={30} title="NEBULA X" className="mb-2 mt-0.5 shrink-0" />
        {SECTIONS.map((s) => (
          <button
            key={s.id} title={tr(s.label)} aria-label={tr(s.label)} data-testid={`sidebar-${s.id}`}
            onClick={() => patchUI({ sidebar: open === s.id ? null : s.id })}
            className={cx("relative grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-white/5 hover:text-fg", open === s.id && "neon-border bg-primary/15 text-fg")}
          >
            {s.icon}
            {s.id === "downloads" && activeDownloads && <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse rounded-full bg-secondary" />}
          </button>
        ))}
      </nav>
      {open && (
        <aside className="nx-anim-panel flex w-[22rem] flex-col border-r border-line bg-surface/80 backdrop-blur" data-testid="sidebar-panel">
          <div className="flex h-11 items-center justify-between border-b border-line px-4">
            <h2 className="text-sm font-semibold tracking-wide">{tr(SECTIONS.find((s) => s.id === open)?.label ?? "")}</h2>
            <button aria-label={tr("Close panel")} onClick={() => patchUI({ sidebar: null })} className="rounded p-1 text-muted hover:text-fg"><X size={16} /></button>
          </div>
          <div key={open} className="nx-anim-fade min-h-0 flex-1 overflow-y-auto p-3"><SidebarPanel section={open} /></div>
        </aside>
      )}
    </div>
  );
}
