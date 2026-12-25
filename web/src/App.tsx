import { useCallback, useEffect, useState } from "react";
import { LoadBoundary } from "./components/ui/LoadBoundary.tsx";
import { LazyGameHost, prefetchLazyParts } from "./lib/lazy.ts";
import { BookmarksBar } from "./components/BookmarksBar.tsx";
import { startAdblockSync } from "./lib/adblock.ts";
import { Minimize } from "lucide-react";
import { api } from "./lib/api.ts";
import { activate, navigate, openTab } from "./lib/actions.ts";
import { onRemotePopup } from "./lib/remote.ts";
import { installGlobalShortcuts } from "./lib/shortcuts.ts";
import { activeTab, getState, newTab, patchUI, setState, subscribe, updateTab, useStore } from "./lib/store.ts";
import { MobileBar, MobileSheet, MobileTabs, useIsMobile } from "./components/Mobile.tsx";
import { Login, PermissionPrompt, RemoteDialog, Toast } from "./components/Overlays.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { StatusBanner } from "./components/StatusBanner.tsx";
import { TabSearch, TabStrip } from "./components/TabStrip.tsx";
import { Toolbar } from "./components/Toolbar.tsx";
import { Viewport } from "./components/Viewport.tsx";
import { tr } from "./lib/i18n.ts";
import { IS_NATIVE } from "./lib/native.ts";
import { startNativeHost } from "./lib/nativeHost.ts";
import { FindBar } from "./components/FindBar.tsx";

type Phase = "loading" | "login" | "ready" | "offline";
const MAX_AUTO_RETRIES = 12;
const AUTO_RETRY_SEC = 5;
const mobileNow = () => window.matchMedia("(max-width: 767px)").matches;

export function App() {
  const [phase, setPhase] = useState<Phase>("loading");
  const bookmarksBar = useStore((s) => s.settings.bookmarksBar);
  const [bootError, setBootError] = useState<string | null>(null);
  // Automatic retries while the server is unreachable (a free host waking up takes up to about a minute).
  // Bounded: after MAX_AUTO_RETRIES only the Retry button remains.
  const [autoTry, setAutoTry] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const theme = useStore((s) => s.settings.theme);
  const uiStyle = useStore((s) => s.settings.style);
  const tint = useStore((s) => s.settings.elegantTint);
  // Every component reads strings through tr(); re-rendering App on a language change updates them all.
  const language = useStore((s) => s.settings.language);
  const fx = useStore((s) => (s.settings.lowPower ? "off" : s.settings.fx));
  const tab = useStore((s) => activeTab(s));
  const tabSearch = useStore((s) => s.ui.tabSearchOpen);
  const fullscreen = useStore((s) => s.ui.fullscreen);
  const gameOpen = useStore((s) => !!s.ui.game);
  const findOpen = useStore((s) => s.ui.findOpen);
  const mobile = useIsMobile();

  const boot = useCallback(async () => {
    try {
      const b = await api.bootstrap();
      setState((s) => ({ ...s, boot: b }));
      if (b.authRequired && !b.cap) { setPhase("login"); return; }
      setPhase("ready");
      setAutoTry(0);
      activate(getState().activeId); // load the restored active tab
      // A separate content origin may be a relay on a host that sleeps when idle: wake it now, while the user
      // is still on the New Tab page, so the first site does not wait for it. A plain no-cors GET, no data.
      if (b.contentOrigin) void fetch(`${b.contentOrigin}/__nx/runtime.js?v=${b.runtimeVersion ?? ""}`, { mode: "no-cors", credentials: "omit" }).catch(() => {});
    } catch (e) {
      setBootError((e as Error).message);
      setPhase("offline");
    }
  }, []);

  useEffect(() => { void boot(); }, [boot]);
  // The apps: pages, downloads and permissions come from the app (no server).
  useEffect(() => (IS_NATIVE && phase === "ready" ? startNativeHost() : undefined), [phase]);
  useEffect(() => (phase === "ready" ? startAdblockSync() : undefined), [phase]);
  useEffect(() => { if (phase === "ready") prefetchLazyParts(); }, [phase]);

  useEffect(() => {
    if (phase !== "offline" || autoTry >= MAX_AUTO_RETRIES) return;
    setCountdown(AUTO_RETRY_SEC);
    const tick = window.setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    const go = window.setTimeout(() => { setAutoTry((n) => n + 1); setPhase("loading"); void boot(); }, AUTO_RETRY_SEC * 1000);
    return () => { window.clearInterval(tick); window.clearTimeout(go); };
  }, [phase, autoTry, boot]);

  // Phone back button: closes the tab overview or the section sheet first instead of leaving NEBULA X.
  // (Going back inside a page is the browser's own history and keeps working as before.)
  const overlayOpen = useStore((s) => s.ui.mobileTabsOpen || (!!s.ui.sidebar && mobileNow()) || !!s.ui.game);
  useEffect(() => {
    if (!overlayOpen || IS_NATIVE) return; // the apps send their back button to the interface themselves
    history.pushState({ nxOverlay: true }, "");
    let popped = false;
    const onPop = () => { popped = true; patchUI({ mobileTabsOpen: false, sidebar: null, game: null }); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (!popped && history.state?.nxOverlay) history.back();
    };
  }, [overlayOpen]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.fx = fx;
    document.documentElement.dataset.style = uiStyle;
    document.documentElement.dataset.tint = tint;
  }, [theme, fx, uiStyle, tint]);

  useEffect(() => {
    document.documentElement.lang = language;
    // Lets the server render its own pages (e.g. a failed page inside a tab) in the same language.
    if (!IS_NATIVE) document.cookie = `nx_lang=${language}; path=/; max-age=31536000; SameSite=Lax`;
  }, [language]);
  // On a separate content origin that cookie is not sent with the tab's requests: tell the server instead.
  useEffect(() => {
    // (also used for the language of the reading mode's buttons)
    if (phase === "ready") void api.lang(language).catch(() => { /* English fallback */ });
  }, [phase, language]);

  // "?open=<address or words>" (Share → NEBULA X on Android, or a link) opens it in a new tab once.
  useEffect(() => {
    if (phase !== "ready") return;
    const params = new URLSearchParams(location.search);
    const target = params.get("open")?.trim().slice(0, 2048);
    if (!target) return;
    params.delete("open");
    history.replaceState(history.state, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
    void openTab({ url: target });
  }, [phase]);

  useEffect(() => { document.title = tab.url ? `${tab.title} — NEBULA X` : "NEBULA X"; }, [tab.title, tab.url]);

  useEffect(() => {
    if (phase !== "ready") return;
    const offKeys = installGlobalShortcuts();
    const onFs = () => patchUI({ fullscreen: !!document.fullscreenElement });
    document.addEventListener("fullscreenchange", onFs);

    // A tab's frame that landed on NEBULA X's own address (see main.tsx) is sent back to its site.
    const onEscaped = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.__nx !== "escaped" || typeof e.data.path !== "string") return;
      const frame = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-testid^="frame-"]')].find((f) => f.contentWindow === e.source);
      const id = frame?.dataset.testid?.slice("frame-".length);
      const t = getState().tabs.find((x) => x.id === id);
      if (!t?.url || !/^https?:/.test(t.url)) return;
      navigate(t.id, new URL(e.data.path, new URL(t.url).origin).href);
    };
    window.addEventListener("message", onEscaped);

    // Pages in the Remote Browser that open a popup / target=_blank get a real tab.
    const offPopup = onRemotePopup((m, cap) => {
      const s = getState();
      if (s.tabs.some((t) => t.id === m.tab)) return;
      const incognito = cap === s.incognitoCap;
      const t = newTab({ id: m.tab, url: m.url, title: m.url, incognito, mode: "remote", effectiveMode: "remote", modeReason: tr("opened by a remote page"), status: { loading: true }, history: { entries: [m.url], index: 0 } }, s.settings);
      setState((st) => {
        const tabs = st.tabs.slice();
        tabs.splice(tabs.findIndex((x) => x.id === st.activeId) + 1, 0, t);
        return { ...st, tabs, activeId: t.id };
      });
    });

    // Memory saver: unload background tabs after inactivity. Never touches pinned,
    // loading, or tabs with an active remote download.
    const sweep = window.setInterval(() => {
      const s = getState();
      if (!s.settings.memorySaver && !s.settings.lowPower) return;
      const limit = (s.settings.lowPower ? 5 : s.settings.suspendAfterMin) * 60_000;
      for (const t of s.tabs) {
        if (t.id === s.activeId || t.suspended || !t.url || t.pinned || t.status.loading) continue;
        if (Date.now() - t.lastActive > limit) updateTab(t.id, { suspended: true });
      }
    }, 30_000);

    // Track when the user leaves a tab (for suspension timing).
    let prev = getState().activeId;
    const unsub = subscribe(() => {
      const cur = getState().activeId;
      if (cur !== prev) { const left = prev; prev = cur; updateTab(left, { lastActive: Date.now() }); }
    });

    return () => { offKeys(); document.removeEventListener("fullscreenchange", onFs); window.removeEventListener("message", onEscaped); offPopup(); window.clearInterval(sweep); unsub(); };
  }, [phase]);

  if (phase === "loading") {
    return <div className="starfield grid h-full place-items-center"><div className="text-gradient animate-pulse text-3xl font-black tracking-[0.3em]">NEBULA X</div></div>;
  }
  if (phase === "login") return <Login onDone={() => { setPhase("loading"); void boot(); }} />;
  if (phase === "offline") {
    // 404/405 or an HTML page instead of JSON: only the static UI files are deployed here
    const staticHost = bootError === "404" || bootError === "405" || /json|unexpected token/i.test(bootError ?? "");
    return (
      <div className="starfield grid h-full place-items-center p-6 text-center">
        <div className="glass neon-border max-w-md rounded-2xl p-6">
          <h1 className="text-gradient mb-2 text-2xl font-black">NEBULA X</h1>
          {staticHost
            ? <p className="mb-3 text-sm text-muted">{tr("The NEBULA X server is not running at this address.")}</p>
            : <p className="mb-3 text-sm text-muted">{tr("The NEBULA X server could not be reached ({err}).", { err: String(bootError) })}</p>}
          {staticHost && (
            <p className="mb-4 text-left text-xs text-muted" data-testid="static-host-notice">
              {tr("This address only serves the interface files (static hosting such as Netlify, GitHub Pages or Vercel static). The proxy engine is a long-running Node.js server with WebSockets and a server-side browser, which static hosts cannot run. Deploy the full project to a server that runs Docker or Node.js (Google Cloud Run, Render, Railway, Fly.io or a VPS) and open that address instead.")}
            </p>
          )}
          {!staticHost && autoTry < MAX_AUTO_RETRIES && (
            <p className="mb-3 text-xs text-muted" data-testid="auto-retry">{tr("The server may be waking up. Retrying in {s} s (attempt {n} of {max}).", { s: countdown, n: autoTry + 1, max: MAX_AUTO_RETRIES })}</p>
          )}
          <button className="rounded-xl bg-primary px-4 py-2 text-sm font-medium" onClick={() => { setPhase("loading"); void boot(); }}>{tr("Retry")}</button>
        </div>
      </div>
    );
  }

  return (
    <div className={IS_NATIVE ? "flex h-full text-fg" : "flex h-full bg-bg text-fg"}>
      {IS_NATIVE && <div aria-hidden className="nx-native-bg" />}
      {!fullscreen && !mobile && <Sidebar />}
      <main className="flex min-w-0 flex-1 flex-col">
        {!fullscreen && !mobile && (
          <header className="border-b border-line bg-surface/70">
            <TabStrip />
            <Toolbar tab={tab} />
            {bookmarksBar && <BookmarksBar />}
          </header>
        )}
        {!fullscreen && <StatusBanner tab={tab} />}
        {IS_NATIVE && findOpen && tab.url && !fullscreen && (
          <div className="flex justify-end border-b border-line bg-surface/70 px-3 py-1" data-testid="find-strip"><FindBar tab={tab} inline /></div>
        )}
        <Viewport />
        {!fullscreen && mobile && <MobileBar tab={tab} />}
      </main>
      {fullscreen && (
        <button onClick={() => void document.exitFullscreen()} className="glass fixed right-3 top-3 z-50 rounded-xl p-2 opacity-0 transition hover:opacity-100" aria-label={tr("Exit full screen")}>
          <Minimize size={16} />
        </button>
      )}
      {mobile && <><MobileTabs /><MobileSheet /></>}
      {tabSearch && <TabSearch />}
      <PermissionPrompt />
      <RemoteDialog />
      {gameOpen && <LoadBoundary><LazyGameHost /></LoadBoundary>}
      <Toast />
    </div>
  );
}
