import { useState } from "react";
import {
  ArrowLeft, ArrowRight, Bookmark, Cpu, Download, EllipsisVertical, EyeOff, Gauge, History, Home, Lock, LockOpen, Maximize, Minus,
  PanelLeft, Plus, RotateCw, Search, Settings, Shield, Star, X, Zap, Layers, MonitorSmartphone,
} from "lucide-react";
import { goBack, goForward, goHome, openTab, reload, setTabEngine, setTabMode, stop, toggleBookmark } from "../lib/actions.ts";
import { modeAvailable } from "../lib/auto.ts";
import { hostOf } from "../lib/omnibox.ts";
import { setZoom, toggleFullscreen } from "../lib/shortcuts.ts";
import { getState, patchUI, useStore, type EngineChoice, type ProxyMode, type Tab } from "../lib/store.ts";
import { Omnibox } from "./Omnibox.tsx";
import { SiteInfo } from "./SiteInfo.tsx";
import { ContextMenu, IconButton, cx, type MenuItem } from "./ui/primitives.tsx";
import { MODE_COLOR } from "./TabStrip.tsx";

export const MODE_LABEL: Record<string, string> = { auto: "Automatic", fast: "Fast Proxy", compat: "Compatibility", remote: "Remote Browser" };
const MODE_ICON: Record<string, React.ReactNode> = { auto: <Gauge size={14} />, fast: <Zap size={14} />, compat: <Layers size={14} />, remote: <MonitorSmartphone size={14} /> };

export function modeMenuItems(tab: Tab): MenuItem[] {
  const engines = getState().boot?.engines ?? [];
  const items: MenuItem[] = (["auto", "fast", "compat", "remote"] as ProxyMode[]).map((m) => ({
    label: MODE_LABEL[m] + (m !== "auto" && !modeAvailable(m, tab.incognito) ? " (unavailable)" : ""),
    icon: MODE_ICON[m], checked: tab.mode === m, disabled: m !== "auto" && !modeAvailable(m, tab.incognito),
    onClick: () => setTabMode(tab.id, m),
  }));
  items.push({ separator: true, label: "" });
  items.push({ label: "Remote engine (Remote Browser mode only)", disabled: true });
  for (const e of [{ id: "auto", available: engines.some((x) => x.available) }, ...engines] as { id: EngineChoice; available: boolean; reason?: string }[]) {
    items.push({ label: `${e.id === "auto" ? "Automatic" : e.id[0].toUpperCase() + e.id.slice(1)}${e.available ? "" : " — not installed on server"}`, icon: <Cpu size={13} />, checked: tab.engine === e.id, disabled: !e.available, onClick: () => setTabEngine(tab.id, e.id) });
  }
  return items;
}

export function Toolbar({ tab }: { tab: Tab }) {
  const [menu, setMenu] = useState<{ x: number; y: number; kind: "main" | "mode" } | null>(null);
  const [info, setInfo] = useState(false);
  const focusKey = useStore((s) => s.ui.omniboxFocus);
  const sidebar = useStore((s) => s.ui.sidebar);
  const activeDownloads = useStore((s) => s.downloads.filter((d) => d.state === "active" || d.state === "remote-progress").length);
  const bookmarked = useStore((s) => !!tab.url && s.bookmarks.some((b) => b.url === tab.url));
  const canBack = tab.effectiveMode === "remote" ? !!tab.url : tab.history.index > 0;
  const canFwd = tab.effectiveMode === "remote" ? !!tab.url : tab.history.index < tab.history.entries.length - 1;
  const secure = tab.url?.startsWith("https:");

  const mainItems: MenuItem[] = [
    { label: "New tab", icon: <Plus size={14} />, hint: "Ctrl+T", onClick: () => void openTab() },
    { label: "New incognito tab", icon: <EyeOff size={14} />, hint: "Ctrl+Shift+N", onClick: () => void openTab({ incognito: true }) },
    { separator: true, label: "" },
    { label: `Zoom out (${Math.round(tab.zoom * 100)}%)`, icon: <Minus size={14} />, hint: "Ctrl+-", onClick: () => setZoom(-1), disabled: !tab.url },
    { label: "Zoom in", icon: <Plus size={14} />, hint: "Ctrl+=", onClick: () => setZoom(1), disabled: !tab.url },
    { label: "Reset zoom", hint: "Ctrl+0", onClick: () => setZoom("reset"), disabled: tab.zoom === 1 },
    { label: "Find in page", icon: <Search size={14} />, hint: "Ctrl+F", onClick: () => patchUI({ findOpen: true }), disabled: !tab.url },
    { label: "Full screen", icon: <Maximize size={14} />, hint: "F11", onClick: toggleFullscreen },
    { separator: true, label: "" },
    { label: "History", icon: <History size={14} />, hint: "Ctrl+H", onClick: () => patchUI({ sidebar: "history" }) },
    { label: "Downloads", icon: <Download size={14} />, hint: "Ctrl+J", onClick: () => patchUI({ sidebar: "downloads" }) },
    { label: "Bookmarks", icon: <Bookmark size={14} />, onClick: () => patchUI({ sidebar: "bookmarks" }) },
    { label: "Privacy center", icon: <Shield size={14} />, onClick: () => patchUI({ sidebar: "privacy" }) },
    { label: "Performance monitor", icon: <Gauge size={14} />, onClick: () => patchUI({ sidebar: "performance" }) },
    { label: "Settings", icon: <Settings size={14} />, onClick: () => patchUI({ sidebar: "settings" }) },
  ];

  return (
    <div className="flex h-11 items-center gap-1 px-2">
      <IconButton label="Toggle sidebar" active={!!sidebar} onClick={() => patchUI({ sidebar: sidebar ? null : "home" })} className="hidden md:inline-flex"><PanelLeft size={16} /></IconButton>
      <IconButton label="Back (Alt+Left)" data-testid="back" disabled={!canBack} onClick={() => goBack(tab.id)}><ArrowLeft size={16} /></IconButton>
      <IconButton label="Forward (Alt+Right)" data-testid="forward" disabled={!canFwd} onClick={() => goForward(tab.id)}><ArrowRight size={16} /></IconButton>
      {tab.status.loading
        ? <IconButton label="Stop loading" data-testid="stop" onClick={() => stop(tab.id)}><X size={16} /></IconButton>
        : <IconButton label="Reload (Ctrl+R)" data-testid="reload" disabled={!tab.url} onClick={() => reload(tab.id)}><RotateCw size={15} /></IconButton>}
      <IconButton label="Home" onClick={() => goHome(tab.id)}><Home size={15} /></IconButton>

      <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button" data-testid="site-info" onClick={() => setInfo((v) => !v)} disabled={!tab.url}
          title={tab.url ? (secure ? "Secure connection — view site information" : "Not secure (HTTP)") : ""}
          className={cx("flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line px-2.5 text-xs", tab.url ? "hover:bg-white/5" : "opacity-40", secure ? "text-emerald-300" : tab.url ? "text-amber-300" : "text-muted")}
        >
          {tab.incognito ? <EyeOff size={14} className="text-accent" /> : secure || !tab.url ? <Lock size={13} /> : <LockOpen size={13} />}
          <span className="hidden max-w-28 truncate lg:inline">{tab.url ? hostOf(tab.url) : "NEBULA X"}</span>
        </button>
        <Omnibox tab={tab} autoFocusKey={focusKey} />
        {info && tab.url && <SiteInfo tab={tab} onClose={() => setInfo(false)} />}
        <button
          type="button" data-testid="mode-button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, kind: "mode" }); }}
          title={`Proxy mode: ${MODE_LABEL[tab.mode]}${tab.effectiveMode ? ` → ${MODE_LABEL[tab.effectiveMode]} (${tab.modeReason})` : ""}`}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line px-2.5 text-xs text-fg hover:bg-white/5"
        >
          <span className="h-2 w-2 rounded-full" style={{ background: tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "var(--nx-muted)" }} />
          <span className="hidden sm:inline">{tab.mode === "auto" ? `Auto${tab.effectiveMode ? ` · ${MODE_LABEL[tab.effectiveMode].split(" ")[0]}` : ""}` : MODE_LABEL[tab.mode]}</span>
        </button>
      </div>

      {tab.zoom !== 1 && <button type="button" onClick={() => setZoom("reset")} className="rounded-md px-1.5 text-xs text-muted hover:text-fg" title="Reset zoom">{Math.round(tab.zoom * 100)}%</button>}
      <IconButton label={bookmarked ? "Remove bookmark (Ctrl+D)" : "Bookmark this page (Ctrl+D)"} data-testid="bookmark" disabled={!tab.url} onClick={() => toggleBookmark(tab)}>
        <Star size={15} className={bookmarked ? "fill-amber-300 text-amber-300" : ""} />
      </IconButton>
      <IconButton label="Downloads (Ctrl+J)" active={sidebar === "downloads"} onClick={() => patchUI({ sidebar: sidebar === "downloads" ? null : "downloads" })} className="relative">
        <Download size={15} />
        {activeDownloads > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-secondary px-1 text-[10px] font-bold text-black">{activeDownloads}</span>}
      </IconButton>
      <IconButton label="Menu" data-testid="main-menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4, kind: "main" }); }}><EllipsisVertical size={16} /></IconButton>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.kind === "main" ? mainItems : modeMenuItems(tab)} onClose={() => setMenu(null)} />}
    </div>
  );
}
