import { useEffect, useRef, useState } from "react";
import { capFor, fastProxyUrl, registerView, onPageNav, onPageLoaded, openTab, navigate, recoverExpiredContext } from "../../lib/actions.ts";
import { challengeRetryUrl, escalation, looksBroken, modeAvailable, recordOutcome, setPreferred } from "../../lib/auto.ts";
import { startDownload } from "../../lib/downloads.ts";
import { getState, patchUI, toast, updateTab, type Tab } from "../../lib/store.ts";
import { darkFor } from "../../lib/pagetools.ts";
import { addOwnRule, refreshAdblockInfo } from "../../lib/adblock.ts";
import { handlePermissionRequest } from "../../lib/permissions.ts";
import { dispatchShortcut, zoomForSite } from "../../lib/shortcuts.ts";
import { tr } from "../../lib/i18n.ts";

const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation allow-orientation-lock allow-storage-access-by-user-activation";
export const FRAME_ALLOW = "fullscreen; clipboard-read; clipboard-write; geolocation; camera; microphone; autoplay; encrypted-media; picture-in-picture; display-capture; web-share";

function decodeFast(href: string, cap: string): string | null {
  try {
    const u = new URL(href);
    const prefix = `/fp/${cap}/`;
    if (!u.pathname.startsWith(prefix)) return null;
    const m = /^(https?)\/([^/?#]+)(.*)$/.exec(u.pathname.slice(prefix.length) + u.search + u.hash);
    if (!m) return null;
    return new URL(`${m[1]}://${m[2]}${m[3].startsWith("/") ? m[3] : "/" + m[3]}`).href;
  } catch { return null; }
}

/**
 * AUTOMATIC mode: a human-verification page can't be completed in Fast mode (reCAPTCHA refuses to
 * run on the proxy's own address), so reopen the page once in the Compatibility engine, where the
 * user completes the check themselves. Nothing is solved or hidden.
 */
function escalateForChallenge(t: Tab, url: string | null | undefined) {
  if (t.mode !== "auto" || t.autoEscalated || !url || !modeAvailable("compat", t.incognito)) return;
  const retry = challengeRetryUrl(url);
  if (!retry) return;
  setPreferred(retry, "compat");
  updateTab(t.id, { autoEscalated: true });
  navigate(t.id, retry, { mode: "compat", keepHistory: false, reason: tr("human verification can only be completed in Compatibility mode; switched automatically") });
  updateTab(t.id, (x) => ({ status: { ...x.status, notice: tr("AUTO: the site asked for human verification, so this page was reopened in Compatibility mode, where you can complete the check yourself.") } }));
}

function hostOf(url: string | null): string {
  try { return new URL(url ?? "").hostname; } catch { return ""; }
}

export function FastView({ tab, visible }: { tab: Tab; visible: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const cap = capFor(tab);
  const [initialSrc] = useState(() => (cap && tab.url ? fastProxyUrl(cap, tab.url) : "about:blank"));
  const firstNav = useRef(tab.navNonce);
  const shimAlive = useRef(false);
  /** Set when the user starts the element picker: a "picked" message is accepted only then (once). */
  const pickPending = useRef(false);
  /** Recent tab openings requested by the page, to stop a page from opening tabs in a loop. */
  const opens = useRef<number[]>([]);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const crossOrigin = !!getState().boot?.contentOrigin;

  const post = (msg: object) => {
    try { ref.current?.contentWindow?.postMessage(msg, crossOrigin ? getState().boot!.contentOrigin! : location.origin); } catch { /* ignore */ }
  };

  // Navigation driven by the store (address bar, back/forward, reload).
  useEffect(() => {
    if (tab.navNonce === firstNav.current) return;
    const ifr = ref.current;
    if (!ifr || !cap || !tab.url) return;
    const target = fastProxyUrl(cap, tab.url);
    const alive = shimAlive.current;
    shimAlive.current = false;
    if (tab.navKind === "reload") {
      // On a separate content origin the page reloads itself (a reload keeps a POST result, like a browser).
      if (crossOrigin && alive) { post({ __nxcmd: "reload" }); return; }
      try { ifr.contentWindow!.location.reload(); return; } catch { /* cross-origin */ }
    }
    try {
      // location.replace keeps the shared top-level history clean (per-tab history lives in the store)
      if (!crossOrigin && ifr.contentWindow) { ifr.contentWindow.location.replace(target); return; }
    } catch { /* fall back to src */ }
    ifr.src = target;
  }, [tab.navNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => registerView(tab.id, {
    reload: () => {
      if (crossOrigin && shimAlive.current) { post({ __nxcmd: "reload" }); return; }
      try { ref.current?.contentWindow?.location.reload(); } catch { if (ref.current) ref.current.src = ref.current.src; }
    },
    stop: () => post({ __nxcmd: "stop" }),
    find: (q, step) => post({ __nxcmd: "find", q, step, id: Date.now() }),
    findClear: () => post({ __nxcmd: "find-clear" }),
    zoom: (f) => post({ __nxcmd: "zoom", factor: f }),
    print: () => post({ __nxcmd: "print" }),
    reader: () => post({ __nxcmd: "reader" }),
    dark: (on) => post({ __nxcmd: "dark", on }),
    mute: (on) => post({ __nxcmd: "mute", on }),
    pick: () => { pickPending.current = true; post({ __nxcmd: "pick" }); },
  }), [tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (tab.zoom !== 1 || shimAlive.current) post({ __nxcmd: "zoom", factor: tab.zoom }); }, [tab.zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const d = e.data;
      if (!d || typeof d.__nx !== "string") return;
      const t = tabRef.current;
      shimAlive.current = true;
      // Messages come from the page's window, which the site's own scripts share: requests that act outside the
      // page (shortcuts, new tabs) count only while this tab is the one on screen.
      const onScreen = getState().activeId === t.id && !document.hidden;
      switch (d.__nx) {
        case "nav": {
          if (typeof d.url !== "string") break;
          const urlChanged = d.urlChanged !== false;
          onPageNav(t.id, { url: d.url, title: d.title, favicon: d.favicon });
          updateTab(t.id, (x) => ({ status: { ...x.status, cls: d.cls, challenge: x.status.challenge || d.cls === "captcha" } }));
          if (d.cls === "captcha") escalateForChallenge(t, d.url);
          {
            // Zoom follows the site, as in other browsers.
            const z = zoomForSite(d.url);
            if (z !== t.zoom) updateTab(t.id, { zoom: z });
            if (z !== 1) post({ __nxcmd: "zoom", factor: z });
          }
          if (!urlChanged) break; // only the title changed: the page, its sound and reading mode stay as they are
          if (darkFor(d.url)) post({ __nxcmd: "dark", on: true });
          updateTab(t.id, { reader: false, audible: false });
          if (t.muted) post({ __nxcmd: "mute", on: true });
          break;
        }
        case "picked": {
          if (!pickPending.current) break;
          pickPending.current = false;
          const host = (() => { try { return new URL(t.url ?? "").hostname.replace(/^www\./, ""); } catch { return null; } })();
          if (host && typeof d.selector === "string" && d.selector && d.selector.length < 500) {
            addOwnRule(`${host}##${d.selector}`);
            toast(tr("Element hidden on {host}. Undo it under My rules in the Privacy center.", { host }));
          }
          break;
        }
        case "audio":
          updateTab(t.id, { audible: !!d.audible });
          break;
        case "reader":
          updateTab(t.id, { reader: !!d.on });
          if (d.none) toast(tr("No article text found on this page"));
          break;
        case "loading":
          if (d.state === "start") updateTab(t.id, (x) => ({ status: { ...x.status, loading: true, error: null, challenge: false } }));
          break;
        case "timing":
          onPageLoaded(t.id, true, { ttfb: d.ttfb, dcl: d.dcl, load: d.load });
          refreshAdblockInfo();
          break;
        case "signals": {
          if (d.challenge) { updateTab(t.id, (x) => ({ status: { ...x.status, challenge: true } })); escalateForChallenge(t, t.url); }
          if (t.mode === "auto" && !t.autoEscalated && !d.challenge && t.url && looksBroken(d)) {
            const next = escalation("fast", t.incognito);
            if (next) {
              recordOutcome(t.url, "fast", false, null, t.incognito);
              updateTab(t.id, { autoEscalated: true });
              navigate(t.id, t.url, { mode: next, keepHistory: true, reason: d.framework ? tr("Fast mode measured {n} script errors on a {fw} app; switched automatically", { n: d.errors, fw: d.framework }) : tr("Fast mode measured {n} script errors; switched automatically", { n: d.errors }) });
              updateTab(t.id, (x) => ({ status: { ...x.status, notice: next === "compat" ? tr("AUTO: switched to Compatibility mode because the page did not work in Fast mode.") : tr("AUTO: switched to Remote Browser mode because the page did not work in Fast mode.") } }));
            }
          }
          break;
        }
        case "open": {
          if (!onScreen || typeof d.url !== "string") break;
          const now = Date.now();
          opens.current = opens.current.filter((x) => now - x < 10_000);
          if (opens.current.length >= 5) break; // at most 5 new tabs per 10 s from one page
          opens.current.push(now);
          void openTab({ url: d.url, incognito: t.incognito, background: !!d.background, afterId: t.id });
          break;
        }
        case "download":
          void startDownload(d.url, { incognito: t.incognito, filename: d.filename || undefined });
          break;
        case "error":
          if (d.kind === "context_expired") {
            void recoverExpiredContext(t.id).then((ok) => {
              if (!ok) updateTab(t.id, (x) => ({ status: { ...x.status, loading: false, error: { kind: d.kind, message: d.message } } }));
            });
            break;
          }
          updateTab(t.id, (x) => ({ status: { ...x.status, loading: false, error: { kind: d.kind, message: d.message } } }));
          break;
        case "find-result":
          patchUI({ findResult: { count: d.count, index: d.index } });
          break;
        case "perm-request":
          // The site asking is the one this tab shows, whatever the message claims.
          handlePermissionRequest(t, d.id, d.perm, hostOf(t.url), (allow) => post({ __nxcmd: "perm-response", id: d.id, allow }));
          break;
        case "shortcut":
          if (onScreen) dispatchShortcut(d);
          break;
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = () => {
    const t = tabRef.current;
    // Documents without the runtime (images, PDFs, error pages) still update the tab.
    if (!crossOrigin && cap) {
      try {
        const w = ref.current!.contentWindow!;
        const url = decodeFast(w.location.href, cap);
        if (url && url !== t.url) onPageNav(t.id, { url, title: w.document.title || undefined });
      } catch { /* ignore */ }
    } else if (crossOrigin && t.pendingNav && t.url) {
      // A document without the runtime on the content origin (plain text, image, PDF) cannot be read from
      // here: record the address that was opened.
      onPageNav(t.id, { url: t.url });
    }
    if (t.status.loading) onPageLoaded(t.id, !t.status.error);
  };

  if (!cap) return <div className="grid h-full place-items-center text-muted">Connecting to NEBULA X server…</div>;
  return (
    <iframe
      ref={ref}
      title={tab.title}
      src={initialSrc}
      onLoad={onLoad}
      sandbox={SANDBOX}
      allow={FRAME_ALLOW}
      allowFullScreen
      referrerPolicy="same-origin"
      data-testid={`frame-${tab.id}`}
      data-mode="fast"
      className="h-full w-full border-0 bg-white"
      style={{ visibility: visible ? "visible" : "hidden" }}
    />
  );
}
