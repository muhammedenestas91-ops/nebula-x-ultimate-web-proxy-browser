import { useEffect, useState } from "react";
import { closeTab, goBack, onPageLoaded, onPageNav, openTab } from "./actions.ts";
import { addOwnRule, refreshAdblockInfo } from "./adblock.ts";
import { tr } from "./i18n.ts";
import { native, type NativeEvent, type Rect } from "./native.ts";
import { darkFor } from "./pagetools.ts";
import { handlePermissionRequest } from "./permissions.ts";
import { dispatchShortcut, zoomForSite, type KeyLike } from "./shortcuts.ts";
import { activeTab, getState, patchUI, setState, subscribe, toast, updateTab, type DownloadItem } from "./store.ts";

// ---------------- page pictures for the phone tab overview ----------------
const thumbs = new Map<string, string>();
const thumbListeners = new Set<() => void>();

async function captureThumb(id: string) {
  try {
    const src = await native.call<string | null>("tab.capture", { id });
    if (!src) return;
    thumbs.set(id, src);
    thumbListeners.forEach((l) => l());
  } catch { /* the tab is gone */ }
}

export function useThumb(id: string): string | null {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    thumbListeners.add(l);
    return () => { thumbListeners.delete(l); };
  }, []);
  return thumbs.get(id) ?? null;
}

// ---------------- where the page goes: the page area and the interface drawn over it ----------------
/**
 * Elements of the interface that can lie over the page area: menus, dialogs, suggestion lists, sheets, toasts.
 * The app shows them above the page (on the desktop it lifts the interface over the page while one is open; on
 * Android touches inside them go to the interface instead of the page).
 */
const OVERLAY_SELECTOR = "[data-nx-overlay],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=status],[role=tooltip],.fixed:not(.pointer-events-none)";

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}

function clip(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}

export interface NativeLayout { tabId: string | null; hole: Rect | null; overlays: Rect[]; fullscreen: boolean }

export function computeLayout(): NativeLayout {
  const holeEl = document.querySelector<HTMLElement>("[data-nx-hole]");
  let hole = holeEl ? rectOf(holeEl) : null;
  if (hole && (hole.w < 2 || hole.h < 2)) hole = null;
  const overlays: Rect[] = [];
  if (hole) {
    for (const el of document.querySelectorAll(OVERLAY_SELECTOR)) {
      if (el === holeEl || el.contains(holeEl)) continue;
      const c = clip(rectOf(el), hole);
      if (c && getComputedStyle(el).visibility !== "hidden") overlays.push(c);
    }
  }
  return { tabId: hole ? holeEl!.dataset.nxHole ?? null : null, hole, overlays, fullscreen: getState().ui.fullscreen };
}

/** The interface's background is cut away where the page is, so the page shows through when the interface is on top. */
function setHoleClip(hole: Rect | null) {
  const root = document.documentElement;
  if (!hole) { root.style.removeProperty("--nx-hole-clip"); return; }
  const W = window.innerWidth, H = window.innerHeight;
  root.style.setProperty("--nx-hole-clip", `path(evenodd, "M0 0H${W}V${H}H0Z M${hole.x} ${hole.y}h${hole.w}v${hole.h}h-${hole.w}Z")`);
}

function startLayoutSync(): () => void {
  let last = "";
  let frame = 0;
  let follow = 0;
  const push = () => {
    frame = 0;
    const l = computeLayout();
    const key = JSON.stringify(l);
    if (key === last) return;
    last = key;
    setHoleClip(l.hole);
    native.send("layout", { ...l, width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio });
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(push);
    // Menus and sheets animate in and out: keep measuring for a moment after each change.
    follow = performance.now() + 450;
    const tick = () => { push(); if (performance.now() < follow) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  const mo = new MutationObserver(schedule);
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "data-nx-hole", "data-nx-overlay", "role", "hidden"] });
  const ro = new ResizeObserver(schedule);
  ro.observe(document.documentElement);
  window.addEventListener("resize", schedule);
  document.addEventListener("transitionend", schedule, true);
  document.addEventListener("animationend", schedule, true);
  const un = subscribe(schedule);
  // The page area itself can change size without a DOM change (side panel opened, window resized).
  let holeEl: Element | null = null;
  const watchHole = () => {
    const el = document.querySelector("[data-nx-hole]");
    if (el === holeEl) return;
    if (holeEl) ro.unobserve(holeEl);
    holeEl = el;
    if (el) ro.observe(el);
  };
  const unHole = subscribe(() => requestAnimationFrame(watchHole));
  schedule();
  return () => { mo.disconnect(); ro.disconnect(); window.removeEventListener("resize", schedule); document.removeEventListener("transitionend", schedule, true); document.removeEventListener("animationend", schedule, true); un(); unHole(); if (frame) cancelAnimationFrame(frame); };
}

/** Any CSS colour as #rrggbb (the browser normalises it), or "" when it is not a colour. */
function hexOf(color: string): string {
  const c = document.createElement("canvas").getContext("2d");
  if (!c || !color.trim()) return "";
  c.fillStyle = "#000";
  c.fillStyle = color.trim();
  return /^#[0-9a-f]{6}$/i.test(c.fillStyle) ? c.fillStyle : "";
}

// ---------------- events from the app ----------------
interface TabStateEvent extends NativeEvent { id: string; url?: string; title?: string; favicon?: string | null; loading?: boolean; canBack?: boolean; canFwd?: boolean; error?: { code: string; message: string } | null }

function hostOf(url: string | null | undefined): string {
  try { return new URL(url ?? "").hostname; } catch { return ""; }
}

function onTabState(e: TabStateEvent) {
  const t = getState().tabs.find((x) => x.id === e.id);
  if (!t) return;
  const patch: Parameters<typeof updateTab>[1] = {};
  if (typeof e.canBack === "boolean") (patch as Record<string, unknown>).canBack = e.canBack;
  if (typeof e.canFwd === "boolean") (patch as Record<string, unknown>).canFwd = e.canFwd;
  if (Object.keys(patch).length) updateTab(t.id, patch);
  if (e.url && /^(https?|file|about|data|blob):/i.test(e.url) && e.url !== "about:blank") {
    const siteChanged = hostOf(e.url) !== hostOf(t.url) || t.pendingNav;
    onPageNav(t.id, { url: e.url, title: e.title, favicon: e.favicon });
    if (siteChanged) {
      // Zoom and dark colours follow the site, as in other browsers.
      const z = zoomForSite(e.url);
      if (z !== t.zoom) updateTab(t.id, { zoom: z });
      native.send("tab.zoom", { id: t.id, factor: z });
      native.send("tab.dark", { id: t.id, on: darkFor(e.url) });
    }
  } else if (e.title || e.favicon !== undefined) {
    updateTab(t.id, (x) => ({ title: e.title || x.title, favicon: e.favicon !== undefined ? e.favicon : x.favicon }));
  }
  if (e.loading === true) updateTab(t.id, (x) => ({ status: { ...x.status, loading: true, error: null }, blocked: x.pendingNav ? 0 : x.blocked, timing: x.status.loading ? x.timing : { navStart: performance.now() } }));
  if (e.loading === false) {
    if (e.error) updateTab(t.id, (x) => ({ status: { ...x.status, error: { kind: e.error!.code, message: e.error!.message } } }));
    onPageLoaded(t.id, !e.error);
    refreshAdblockInfo();
  }
}

let pickTab: string | null = null;
export function notePick(tabId: string) { pickTab = tabId; }

function onDownload(d: Partial<DownloadItem> & { id: string; path?: string }) {
  setState((s) => {
    const i = s.downloads.findIndex((x) => x.id === d.id);
    const base: DownloadItem = i >= 0 ? s.downloads[i] : { id: d.id, url: d.url ?? "", filename: d.filename ?? "download", size: null, received: 0, speedBps: 0, etaSec: null, state: "active", startedAt: Date.now(), source: "fast", incognito: !!d.incognito };
    const next = { ...base, ...d, savedTo: "file" as const };
    if (next.state !== "active" && !next.finishedAt) next.finishedAt = Date.now();
    const downloads = i >= 0 ? s.downloads.map((x, k) => (k === i ? next : x)) : [next, ...s.downloads];
    return { ...s, downloads };
  });
  if (d.state === "done") toast(tr("Downloaded {file}", { file: d.filename ?? "" }));
  else if (d.state === "failed") toast(tr("Download failed: {msg}", { msg: d.error ?? "" }), "error");
}

/** Phone back button: closes what is open in the interface first, then goes back in the page, then leaves. */
function onBack() {
  const s = getState();
  if (s.ui.mobileTabsOpen || s.ui.sidebar || s.ui.game || s.ui.findOpen || s.ui.tabSearchOpen) {
    patchUI({ mobileTabsOpen: false, sidebar: null, game: null, findOpen: false, tabSearchOpen: false });
    return;
  }
  if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input, textarea")) { document.activeElement.blur(); return; }
  const t = activeTab(s);
  if (t.url && (t.canBack || t.history.index > 0)) { goBack(t.id); return; }
  native.send("app.background");
}

/** Wires the interface to the app: page events, settings, the page area. Returns a function that undoes it. */
export function startNativeHost(): () => void {
  document.documentElement.classList.add("nx-native", `nx-${native.platform}`);
  const wco = getState().boot?.native?.windowControlsWidth;
  if (wco) document.documentElement.style.setProperty("--nx-wco-right", `${wco}px`);
  const offs: Array<() => void> = [];
  offs.push(native.on("tab.state", (e) => onTabState(e as TabStateEvent)));
  offs.push(native.on("tab.open", (e) => {
    const opener = getState().tabs.find((t) => t.id === e.openerId);
    if (typeof e.url !== "string") return;
    void openTab({ url: e.url, background: !!e.background, incognito: typeof e.incognito === "boolean" ? e.incognito : !!opener?.incognito, afterId: opener?.id, adopt: typeof e.adopt === "string" ? e.adopt : undefined });
  }));
  // A page closed its own window (window.close() in a pop-up it opened).
  offs.push(native.on("tab.close", (e) => { if (getState().tabs.some((t) => t.id === e.id)) closeTab(String(e.id)); }));
  offs.push(native.on("open-url", (e) => { if (typeof e.url === "string") void openTab({ url: e.url }); }));
  offs.push(native.on("tab.found", (e) => patchUI({ findResult: { count: Number(e.count) || 0, index: Number(e.index) || 0 } })));
  offs.push(native.on("tab.audible", (e) => updateTab(String(e.id), { audible: !!e.audible })));
  offs.push(native.on("tab.blocked", (e) => updateTab(String(e.id), { blocked: Number(e.count) || 0 })));
  offs.push(native.on("tab.reader", (e) => {
    updateTab(String(e.id), { reader: !!e.on });
    if (e.none) toast(tr("No article text found on this page"));
  }));
  offs.push(native.on("tab.picked", (e) => {
    if (pickTab !== e.id) return;
    pickTab = null;
    const t = getState().tabs.find((x) => x.id === e.id);
    const host = hostOf(t?.url).replace(/^www\./, "");
    const sel = String(e.selector ?? "");
    if (host && sel && sel.length < 500) {
      addOwnRule(`${host}##${sel}`);
      toast(tr("Element hidden on {host}. Undo it under My rules in the Privacy center.", { host }));
    }
  }));
  offs.push(native.on("download", (e) => onDownload(e.item as DownloadItem)));
  offs.push(native.on("perm.request", (e) => {
    const t = getState().tabs.find((x) => x.id === e.tabId);
    if (!t) { native.send("perm.answer", { reqId: e.reqId, allow: false }); return; }
    // The site asking is the one this tab shows, whatever else the request says.
    handlePermissionRequest(t, String(e.reqId), String(e.perm), hostOf(t.url), (allow) => native.send("perm.answer", { reqId: e.reqId, allow }));
  }));
  offs.push(native.on("key", (e) => { dispatchShortcut(e as unknown as KeyLike); }));
  offs.push(native.on("fullscreen", (e) => patchUI({ fullscreen: !!e.on })));
  offs.push(native.on("back", () => onBack()));
  offs.push(native.on("adblock.changed", () => refreshAdblockInfo()));
  offs.push(native.on("toast", (e) => toast(String(e.text ?? ""), (e.kind as "info" | "warn" | "error") ?? "info")));

  // Settings the app applies itself.
  let lastPrefs = "";
  const pushPrefs = () => {
    const st = getState().settings;
    const prefs = { httpsUpgrade: st.httpsUpgrade, block3pCookies: st.block3pCookies, gpc: st.gpc, clearOnExit: st.clearOnExit, language: st.language, searchEngine: st.searchEngine, askDownloadLocation: st.askDownloadLocation };
    const key = JSON.stringify(prefs);
    if (key === lastPrefs) return;
    lastPrefs = key;
    native.send("privacy.settings", prefs);
  };
  pushPrefs();
  offs.push(subscribe(pushPrefs));

  // Desktop: the window buttons drawn over the tab strip take the theme's colours.
  let lastTheme = "";
  const pushTheme = () => {
    const css = getComputedStyle(document.documentElement);
    const strip = document.querySelector("[role=tablist]")?.closest("header");
    const bg = hexOf(css.getPropertyValue("--nx-bg"));
    const lum = bg ? (parseInt(bg.slice(1, 3), 16) * 299 + parseInt(bg.slice(3, 5), 16) * 587 + parseInt(bg.slice(5, 7), 16) * 114) / 1000 : 0;
    const theme = { bg, fg: hexOf(css.getPropertyValue("--nx-text")), height: strip ? Math.round(strip.getBoundingClientRect().height) || 40 : 40, light: lum > 150 };
    const key = JSON.stringify(theme);
    if (key === lastTheme || !theme.bg || !theme.fg) return;
    lastTheme = key;
    native.send("app.theme", theme);
  };
  requestAnimationFrame(pushTheme);
  offs.push(subscribe(() => requestAnimationFrame(pushTheme)));

  // Keyboard focus: the address bar, find bar and tab search need the interface focused (not the page).
  let lastFocus = "";
  let lastActive = getState().activeId;
  offs.push(subscribe(() => {
    const s = getState();
    const key = `${s.ui.omniboxFocus}|${s.ui.findOpen}|${s.ui.tabSearchOpen}|${s.ui.sidebar}`;
    if (key !== lastFocus) { lastFocus = key; native.send("app.focusUI"); }
    // The overview shows pictures of pages: take one of the page being left.
    if (s.activeId !== lastActive) { const prev = lastActive; lastActive = s.activeId; void captureThumb(prev); }
  }));
  let tabsOpen = false;
  offs.push(subscribe(() => {
    const open = getState().ui.mobileTabsOpen;
    if (open && !tabsOpen) void captureThumb(getState().activeId);
    tabsOpen = open;
  }));
  offs.push(() => { thumbs.clear(); });

  offs.push(startLayoutSync());
  return () => { for (const off of offs) off(); };
}
