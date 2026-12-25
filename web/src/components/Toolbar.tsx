import { useState } from "react";
import { useInstall } from "./Install.tsx";
import { useQrShare } from "./QrShare.tsx";
import { useInstallable } from "../lib/install.ts";
import {
  BookOpen, MoonStar, MousePointerClick, Printer, QrCode, ArrowLeft, ArrowRight, Bookmark, Cpu, Download, EllipsisVertical, EyeOff, Gauge, History, Home, Lock, LockOpen, Maximize, Minus,
  PanelLeft, Plus, RotateCw, Search, Settings, Shield, Star, X, Zap, Layers, MonitorSmartphone, MonitorDown,
} from "lucide-react";
import { goBack, goForward, goHome, openTab, reload, setTabEngine, setTabMode, stop, toggleBookmark } from "../lib/actions.ts";
import { modeAvailable } from "../lib/auto.ts";
import { hostOf } from "../lib/omnibox.ts";
import { setZoom, toggleFullscreen } from "../lib/shortcuts.ts";
import { getState, patchUI, useStore, type EngineChoice, type ProxyMode, type Tab } from "../lib/store.ts";
import { Omnibox } from "./Omnibox.tsx";
import { SiteInfo } from "./SiteInfo.tsx";
import { AdblockBadge } from "./panels/Adblock.tsx";
import { darkFor, pageToolsAvailable, pickElement, printPage, toggleDarkSite, toggleReader } from "../lib/pagetools.ts";
import { ContextMenu, IconButton, cx, type MenuItem } from "./ui/primitives.tsx";
import { MODE_COLOR } from "./TabStrip.tsx";
import { tr } from "../lib/i18n.ts";
import { IS_NATIVE, native } from "../lib/native.ts";
import { Code2 } from "lucide-react";

/** Back / forward availability: the apps' pages report their own history. */
export function navAvailability(tab: Tab): { canBack: boolean; canFwd: boolean } {
  if (IS_NATIVE && tab.url) return { canBack: !!tab.canBack || tab.history.index > 0, canFwd: !!tab.canFwd };
  if (tab.effectiveMode === "remote") return { canBack: !!tab.url, canFwd: !!tab.url };
  return { canBack: tab.history.index > 0, canFwd: tab.history.index < tab.history.entries.length - 1 };
}

const MODE_LABEL_EN: Record<string, string> = { auto: "Automatic", fast: "Fast Proxy", compat: "Compatibility", remote: "Remote Browser" };
/** Mode names in the current language. */
export const MODE_LABEL = new Proxy(MODE_LABEL_EN, { get: (o, k: string) => (o[k] ? tr(o[k]) : undefined) });
const MODE_ICON: Record<string, React.ReactNode> = { auto: <Gauge size={14} />, fast: <Zap size={14} />, compat: <Layers size={14} />, remote: <MonitorSmartphone size={14} /> };

export function modeMenuItems(tab: Tab): MenuItem[] {
  const engines = getState().boot?.engines ?? [];
  const items: MenuItem[] = (["auto", "fast", "compat", "remote"] as ProxyMode[]).map((m) => ({
    label: MODE_LABEL[m] + (m !== "auto" && !modeAvailable(m, tab.incognito) ? ` (${tr("unavailable")})` : ""),
    icon: MODE_ICON[m], checked: tab.mode === m, disabled: m !== "auto" && !modeAvailable(m, tab.incognito),
    onClick: () => setTabMode(tab.id, m),
  }));
  items.push({ separator: true, label: "" });
  items.push({ label: tr("Remote engine (Remote Browser mode only)"), disabled: true });
  if (!engines.some((x) => x.available)) {
    // One honest line instead of four greyed-out engines.
    const off = engines.some((x) => /disabled by configuration/i.test(x.reason ?? ""));
    items.push({ label: off ? tr("Turned off on this server (not enough memory on the current plan)") : tr("No browser is installed on this server"), icon: <Cpu size={13} />, disabled: true });
    return items;
  }
  for (const e of [{ id: "auto", available: engines.some((x) => x.available) }, ...engines] as { id: EngineChoice; available: boolean; reason?: string }[]) {
    items.push({ label: `${e.id === "auto" ? tr("Automatic") : e.id[0].toUpperCase() + e.id.slice(1)}${e.available ? "" : ` — ${tr("not installed on server")}`}`, icon: <Cpu size={13} />, checked: tab.engine === e.id, disabled: !e.available, onClick: () => setTabEngine(tab.id, e.id) });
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
  const { canBack, canFwd } = navAvailability(tab);
  const secure = tab.url?.startsWith("https:");

  const installable = useInstallable();
  const install = useInstall();
  const qr = useQrShare();
  const mainItems: MenuItem[] = [
    { label: tr("New tab"), icon: <Plus size={14} />, hint: "Ctrl+T", onClick: () => void openTab() },
    { label: tr("New incognito tab"), icon: <EyeOff size={14} />, hint: "Ctrl+Shift+N", onClick: () => void openTab({ incognito: true }) },
    { separator: true, label: "" },
    { label: tr("Zoom out ({pct}%)", { pct: Math.round(tab.zoom * 100) }), icon: <Minus size={14} />, hint: "Ctrl+-", onClick: () => setZoom(-1), disabled: !tab.url },
    { label: tr("Zoom in"), icon: <Plus size={14} />, hint: "Ctrl+=", onClick: () => setZoom(1), disabled: !tab.url },
    { label: tr("Reset zoom"), hint: "Ctrl+0", onClick: () => setZoom("reset"), disabled: tab.zoom === 1 },
    { label: tr("Find in page"), icon: <Search size={14} />, hint: "Ctrl+F", onClick: () => patchUI({ findOpen: true }), disabled: !tab.url },
    { label: tab.reader ? tr("Close reading mode") : tr("Reading mode"), icon: <BookOpen size={14} />, hint: "F9", onClick: () => toggleReader(tab), disabled: !pageToolsAvailable(tab) },
    { label: tr("Dark colours on this site"), icon: <MoonStar size={14} />, onClick: () => toggleDarkSite(tab), disabled: !pageToolsAvailable(tab), checked: darkFor(tab.url) },
    { label: tr("Hide an element on this page…"), icon: <MousePointerClick size={14} />, onClick: () => pickElement(tab), disabled: !pageToolsAvailable(tab) },
    ...(IS_NATIVE ? [] : [{ label: tr("Open on phone (QR)"), icon: <QrCode size={14} />, onClick: () => tab.url && qr.open(tab.url), disabled: !tab.url }]),
    { label: tr("Print…"), icon: <Printer size={14} />, hint: "Ctrl+P", onClick: () => printPage(tab), disabled: !pageToolsAvailable(tab) },
    { label: tr("Full screen"), icon: <Maximize size={14} />, hint: "F11", onClick: toggleFullscreen },
    ...(IS_NATIVE && native.platform === "electron" ? [{ label: tr("Developer tools"), icon: <Code2 size={14} />, hint: "F12", onClick: () => native.send("tab.devtools", { id: tab.id }), disabled: !tab.url }] : []),
    { separator: true, label: "" },
    { label: tr("History"), icon: <History size={14} />, hint: "Ctrl+H", onClick: () => patchUI({ sidebar: "history" }) },
    { label: tr("Downloads"), icon: <Download size={14} />, hint: "Ctrl+J", onClick: () => patchUI({ sidebar: "downloads" }) },
    { label: tr("Bookmarks"), icon: <Bookmark size={14} />, onClick: () => patchUI({ sidebar: "bookmarks" }) },
    { label: tr("Privacy center"), icon: <Shield size={14} />, onClick: () => patchUI({ sidebar: "privacy" }) },
    { label: tr("Performance monitor"), icon: <Gauge size={14} />, onClick: () => patchUI({ sidebar: "performance" }) },
    { label: tr("Settings"), icon: <Settings size={14} />, onClick: () => patchUI({ sidebar: "settings" }) },
    ...(installable && !IS_NATIVE ? [{ separator: true, label: "" }, { label: tr("Install NEBULA X"), icon: <MonitorDown size={14} />, onClick: () => void install.run() }] : []),
  ];

  return (
    <div className="flex h-11 items-center gap-1 px-2">
      <IconButton label={tr("Toggle sidebar")} active={!!sidebar} onClick={() => patchUI({ sidebar: sidebar ? null : "home" })} className="hidden md:inline-flex"><PanelLeft size={16} /></IconButton>
      <IconButton label={tr("Back (Alt+Left)")} data-testid="back" disabled={!canBack} onClick={() => goBack(tab.id)}><ArrowLeft size={16} /></IconButton>
      <IconButton label={tr("Forward (Alt+Right)")} data-testid="forward" disabled={!canFwd} onClick={() => goForward(tab.id)}><ArrowRight size={16} /></IconButton>
      {tab.status.loading
        ? <IconButton label={tr("Stop loading")} data-testid="stop" onClick={() => stop(tab.id)}><X size={16} /></IconButton>
        : <IconButton label={tr("Reload (Ctrl+R)")} data-testid="reload" disabled={!tab.url} onClick={() => reload(tab.id)}><RotateCw size={15} /></IconButton>}
      <IconButton label={tr("Home")} onClick={() => goHome(tab.id)}><Home size={15} /></IconButton>

      <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button" data-testid="site-info" onClick={() => setInfo((v) => !v)} disabled={!tab.url}
          title={tab.url ? (secure ? tr("Secure connection — view site information") : tr("Not secure (HTTP)")) : ""}
          className={cx("flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line px-2.5 text-xs", tab.url ? "hover:bg-white/5" : "opacity-40", secure ? "text-emerald-300" : tab.url ? "text-amber-300" : "text-muted")}
        >
          {tab.incognito ? <EyeOff size={14} className="text-accent" /> : secure || !tab.url ? <Lock size={13} /> : <LockOpen size={13} />}
          <span className="hidden max-w-28 truncate lg:inline">{tab.url ? hostOf(tab.url) : "NEBULA X"}</span>
        </button>
        <Omnibox tab={tab} autoFocusKey={focusKey} />
        {info && tab.url && <SiteInfo tab={tab} onClose={() => setInfo(false)} />}
        {!IS_NATIVE && <button
          type="button" data-testid="mode-button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, kind: "mode" }); }}
          title={`${tr("Proxy mode")}: ${MODE_LABEL[tab.mode]}${tab.effectiveMode ? ` → ${MODE_LABEL[tab.effectiveMode]} (${tab.modeReason})` : ""}`}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line px-2.5 text-xs text-fg hover:bg-white/5"
        >
          <span className="h-2 w-2 rounded-full" style={{ background: tab.effectiveMode ? MODE_COLOR[tab.effectiveMode] : "var(--nx-muted)" }} />
          <span className="hidden sm:inline">{tab.mode === "auto" ? `${tr("Auto")}${tab.effectiveMode ? ` · ${MODE_LABEL[tab.effectiveMode].split(" ")[0]}` : ""}` : MODE_LABEL[tab.mode]}</span>
        </button>}
      </div>

      {tab.zoom !== 1 && <button type="button" onClick={() => setZoom("reset")} className="rounded-md px-1.5 text-xs text-muted hover:text-fg" title={tr("Reset zoom")}>{Math.round(tab.zoom * 100)}%</button>}
      {tab.url && <IconButton label={tab.reader ? tr("Close reading mode") : tr("Reading mode (F9)")} active={!!tab.reader} data-testid="reader" disabled={!pageToolsAvailable(tab)} onClick={() => toggleReader(tab)}><BookOpen size={15} /></IconButton>}
      <AdblockBadge url={tab.url} onOpen={() => patchUI({ sidebar: sidebar === "privacy" ? null : "privacy" })} />
      <IconButton label={bookmarked ? tr("Remove bookmark (Ctrl+D)") : tr("Bookmark this page (Ctrl+D)")} data-testid="bookmark" disabled={!tab.url} onClick={() => toggleBookmark(tab)}>
        <Star size={15} className={bookmarked ? "fill-amber-300 text-amber-300" : ""} />
      </IconButton>
      <IconButton label={tr("Downloads (Ctrl+J)")} active={sidebar === "downloads"} onClick={() => patchUI({ sidebar: sidebar === "downloads" ? null : "downloads" })} className="relative">
        <Download size={15} />
        {activeDownloads > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-secondary px-1 text-[10px] font-bold text-black">{activeDownloads}</span>}
      </IconButton>
      <IconButton label={tr("Menu")} data-testid="main-menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4, kind: "main" }); }}><EllipsisVertical size={16} /></IconButton>
      {install.dialog}
      {qr.dialog}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.kind === "main" ? mainItems : modeMenuItems(tab)} onClose={() => setMenu(null)} />}
    </div>
  );
}
