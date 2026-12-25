/**
 * NEBULA X desktop browser (Windows / Linux), main process.
 *
 * The window holds the NEBULA X interface (the same React app as the website, built with `--mode native`) and one
 * Chromium view per open tab. Pages open directly, without the proxy: the interface tells the app where the page
 * area is ("layout") and the app places the active tab's view exactly there. The ad and tracker blocker, HTTPS
 * upgrade, third-party cookie blocking, the pop-up blocker, downloads, permissions and the context menu run here.
 *
 * Security: pages run sandboxed with context isolation and no Node.js; the interface lives in its own session and
 * origin (nebula://app) and is the only web content that can send commands to the app.
 */
import {
  app, BaseWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, protocol, session, shell, WebContentsView,
  type BrowserWindowConstructorOptions, type ContextMenuParams, type MenuItemConstructorOptions, type Session, type WebContents,
} from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDomain } from "tldts";
import { AdblockService, DEFAULT_LISTS } from "../../server/src/adblock/service.ts";
import type { ResourceType } from "../../server/src/adblock/engine.ts";
import { setLang, t } from "./strings.ts";

// ---------------------------------------------------------------- setup before the app is ready
const UI_HOST = "app";
const UI_URL = `nebula://${UI_HOST}/index.html`;
const SID = "app";
const PERSIST = "persist:nx";
const INCOGNITO = "nx-incognito";
const UI_PARTITION = "persist:nx-ui";
const IS_WIN = process.platform === "win32";

protocol.registerSchemesAsPrivileged([{ scheme: "nebula", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
// The standard Chromium user agent of this engine and OS (without the "Electron/…" and app tokens some sites reject).
app.userAgentFallback = app.userAgentFallback.replace(/\s(?:Electron|nebula-x-browser|NEBULAX|NEBULA X)\/\S+/gi, "");
Menu.setApplicationMenu(null);

// Tests and portable use can keep the profile somewhere else.
if (process.env.NEBULA_USER_DATA) app.setPath("userData", process.env.NEBULA_USER_DATA);
if (process.env.NEBULA_DOWNLOADS) app.setPath("downloads", process.env.NEBULA_DOWNLOADS);
if (!app.requestSingleInstanceLock()) app.exit(0);

const userData = app.getPath("userData");
const logFile = path.join(userData, "nebula.log");
function log(msg: string) {
  try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`); } catch { /* read-only profile */ }
  if (process.env.NEBULA_DEBUG) console.log(msg);
}

// ---------------------------------------------------------------- preferences the interface sends
interface Prefs { httpsUpgrade: boolean; block3pCookies: boolean; gpc: boolean; clearOnExit: boolean; language: "tr" | "en"; searchEngine: string; askDownloadLocation: boolean }
const prefsFile = path.join(userData, "prefs.json");
const prefs: Prefs = { httpsUpgrade: true, block3pCookies: true, gpc: true, clearOnExit: false, language: "tr", searchEngine: "google", askDownloadLocation: false };
try { Object.assign(prefs, JSON.parse(fs.readFileSync(prefsFile, "utf8"))); } catch { /* first start */ }
setLang(prefs.language);
function savePrefs() { try { fs.writeFileSync(prefsFile, JSON.stringify(prefs)); } catch { /* ignore */ } }

// ---------------------------------------------------------------- ad blocker
const adblock = new AdblockService({
  enabled: true,
  lists: process.env.NEBULA_ADBLOCK_LISTS ? process.env.NEBULA_ADBLOCK_LISTS.split(",").filter(Boolean) : DEFAULT_LISTS,
  dataDir: userData,
  log,
});

const TYPE: Record<string, ResourceType> = {
  subFrame: "subdocument", stylesheet: "stylesheet", script: "script", image: "image", font: "font", object: "object",
  xhr: "xmlhttprequest", ping: "ping", cspReport: "ping", media: "media", webSocket: "websocket", other: "other",
};

// ---------------------------------------------------------------- state
let win: BaseWindow | null = null;
let ui: WebContentsView | null = null;
let uiReady = false;
const pendingUrls: string[] = [];

interface PageTab {
  id: string;
  view: WebContentsView;
  incognito: boolean;
  blocked: number;
  blockedTimer: NodeJS.Timeout | null;
  dark: boolean;
  lastInput: number;
  upgraded: { from: string; to: string } | null;
  error: { code: string; message: string } | null;
  zoom: number;
}
const tabs = new Map<string, PageTab>();
const byWc = new Map<number, PageTab>();
/** Pages a site opened with window.open / target=_blank, waiting for the interface to give them a tab. */
const adoptable = new Map<string, { view: WebContentsView; timer: NodeJS.Timeout }>();
let layout: { tabId: string | null; hole: { x: number; y: number; w: number; h: number } | null; overlays: unknown[]; fullscreen: boolean } = { tabId: null, hole: null, overlays: [], fullscreen: false };

function toUI(type: string, data: Record<string, unknown> = {}) {
  if (ui && uiReady && !ui.webContents.isDestroyed()) ui.webContents.send("nx:event", { type, ...data });
}

const hostOf = (u: string | null | undefined): string => { try { return new URL(u ?? "").hostname; } catch { return ""; } };
const siteOf = (h: string): string => getDomain(h, { allowPrivateDomains: true }) ?? h;
const isLocalHost = (h: string) => h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".home.arpa") || h.endsWith(".internal") || /^[\d.]+$/.test(h) || h.includes(":") || !h.includes(".");

// ---------------------------------------------------------------- sessions
const httpOnly = new Set<string>(); // sites without HTTPS (the upgrade fell back to HTTP once)
const granted = new Map<string, Set<string>>(); // origin -> permissions allowed for this run
const permWaiting = new Map<string, (allow: boolean) => void>();
let permSeq = 0;

function topHostFor(details: { webContentsId?: number; frame?: Electron.WebFrameMain | null; referrer?: string }): string | null {
  try {
    const top = details.frame?.top?.url;
    if (top && /^https?:/.test(top)) return hostOf(top);
  } catch { /* the frame is gone */ }
  const tab = details.webContentsId !== undefined ? byWc.get(details.webContentsId) : undefined;
  if (tab) { const h = hostOf(tab.view.webContents.getURL()); if (h) return h; }
  return details.referrer ? hostOf(details.referrer) || null : null;
}

function noteBlocked(tab: PageTab | undefined) {
  if (!tab) return;
  tab.blocked++;
  if (tab.blockedTimer) return;
  tab.blockedTimer = setTimeout(() => { tab.blockedTimer = null; toUI("tab.blocked", { id: tab.id, count: tab.blocked }); }, 250);
}

function setupSession(ses: Session, incognito: boolean) {
  ses.setUserAgent(app.userAgentFallback);
  ses.setSpellCheckerLanguages(["tr", "en-US"].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));

  ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (d, cb) => {
    const tab = d.webContentsId !== undefined ? byWc.get(d.webContentsId) : undefined;
    if (d.resourceType === "mainFrame") {
      // HTTPS upgrade: plain-HTTP addresses open over HTTPS first (not for local addresses, ports or sites that had none).
      if (prefs.httpsUpgrade && d.method === "GET" && d.url.startsWith("http://")) {
        try {
          const u = new URL(d.url);
          if (!u.port && !isLocalHost(u.hostname) && !httpOnly.has(u.hostname)) {
            u.protocol = "https:";
            if (tab) tab.upgraded = { from: d.url, to: u.href };
            cb({ redirectURL: u.href });
            return;
          }
        } catch { /* not a URL */ }
      }
      cb({});
      return;
    }
    const type = TYPE[d.resourceType] ?? "other";
    let target: URL;
    try { target = new URL(d.url); } catch { cb({}); return; }
    const pageHost = topHostFor(d);
    const hit = adblock.check(SID, target, type, pageHost);
    if (hit) { noteBlocked(tab); cb({ cancel: true }); return; }
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (d, cb) => {
    const h = d.requestHeaders;
    if (prefs.gpc) h["Sec-GPC"] = "1";
    if (prefs.block3pCookies && d.resourceType !== "mainFrame" && h.Cookie) {
      const top = topHostFor(d);
      if (top && siteOf(hostOf(d.url)) !== siteOf(top)) delete h.Cookie;
    }
    cb({ requestHeaders: h });
  });

  ses.webRequest.onHeadersReceived({ urls: ["http://*/*", "https://*/*"] }, (d, cb) => {
    if (!prefs.block3pCookies || d.resourceType === "mainFrame" || !d.responseHeaders) { cb({}); return; }
    const top = topHostFor(d);
    if (!top || siteOf(hostOf(d.url)) === siteOf(top)) { cb({}); return; }
    const headers = { ...d.responseHeaders };
    let changed = false;
    for (const k of Object.keys(headers)) if (k.toLowerCase() === "set-cookie") { delete headers[k]; changed = true; }
    cb(changed ? { responseHeaders: headers } : {});
  });

  // ---------- permissions: asked in the interface, remembered there per site ----------
  const AUTO_ALLOW = new Set(["fullscreen", "pointerLock", "keyboardLock", "clipboard-sanitized-write", "speaker-selection", "fileSystem", "window-placement"]);
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (AUTO_ALLOW.has(permission)) { callback(true); return; }
    if (permission === "openExternal") { void askExternal(wc, (details as { externalURL?: string }).externalURL ?? "").then(callback); return; }
    const tab = byWc.get(wc.id);
    const origin = (() => { try { return new URL(details.requestingUrl).origin; } catch { return ""; } })();
    let perms: string[] = [];
    if (permission === "geolocation" || permission === "notifications") perms = [permission];
    else if (permission === "media") {
      const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      if (types.includes("video")) perms.push("camera");
      if (types.includes("audio")) perms.push("microphone");
    }
    if (!tab || !perms.length) { callback(false); return; }
    const ask = (i: number) => {
      if (i >= perms.length) { const set = granted.get(origin) ?? new Set(); perms.forEach((p) => set.add(p)); granted.set(origin, set); callback(true); return; }
      const reqId = `p${++permSeq}`;
      permWaiting.set(reqId, (allow) => { if (allow) ask(i + 1); else callback(false); });
      toUI("perm.request", { tabId: tab.id, reqId, perm: perms[i] });
    };
    ask(0);
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    if (AUTO_ALLOW.has(permission)) return true;
    const set = granted.get(origin);
    if (!set) return false;
    if (permission === "media") return set.has("camera") || set.has("microphone");
    return set.has(permission);
  });

  // ---------- downloads ----------
  ses.on("will-download", (_e, item, wc) => {
    const id = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const dir = app.getPath("downloads");
    if (!prefs.askDownloadLocation) item.setSavePath(uniquePath(dir, item.getFilename()));
    else item.setSaveDialogOptions({ defaultPath: path.join(dir, item.getFilename()) });
    let lastBytes = 0;
    let lastAt = Date.now();
    let speed = 0;
    const send = (state: string, error?: string) => {
      const now = Date.now();
      const rec = item.getReceivedBytes();
      if (now - lastAt >= 500) { speed = Math.round(((rec - lastBytes) * 1000) / (now - lastAt)); lastBytes = rec; lastAt = now; }
      const total = item.getTotalBytes() || null;
      toUI("download", {
        item: {
          id, url: item.getURL(), filename: path.basename(item.getSavePath() || item.getFilename()), size: total, received: rec, speedBps: speed,
          etaSec: total && speed > 0 ? Math.round((total - rec) / speed) : null, state, error, incognito, path: item.getSavePath(),
        },
      });
    };
    downloads.set(id, item);
    send("active");
    item.on("updated", (_ev, state) => send(state === "interrupted" ? "active" : "active"));
    item.once("done", (_ev, state) => {
      if (state === "completed") send("done");
      else if (state === "cancelled") send("canceled");
      else send("failed", t("The download was interrupted."));
    });
    void wc;
  });
}

const downloads = new Map<string, Electron.DownloadItem>();

function uniquePath(dir: string, name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 200) || "download";
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length);
  let p = path.join(dir, safe);
  for (let i = 1; fs.existsSync(p) && i < 1000; i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

async function askExternal(wc: WebContents, url: string): Promise<boolean> {
  if (!win || !url) return false;
  let shown = url;
  try { const u = new URL(url); shown = u.protocol + (u.host ? "//" + u.host : u.pathname.slice(0, 60)); } catch { /* keep */ }
  const r = await dialog.showMessageBox(win, {
    type: "question", buttons: [t("Open"), t("Cancel")], defaultId: 1, cancelId: 1, noLink: true,
    title: t("Open external application?"), message: t("Open external application?"), detail: t("This page wants to open {url} in another application.", { url: shown }),
  });
  void wc;
  return r.response === 0;
}

// ---------------------------------------------------------------- tabs
const PAGE_PREFS = (incognito: boolean): Electron.WebPreferences => ({
  partition: incognito ? INCOGNITO : PERSIST,
  preload: path.join(__dirname, "preload-page.js"),
  sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false,
  spellcheck: true, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: "document-user-activation-required",
  disableBlinkFeatures: "",
});

function errorKind(code: number): string {
  if (code === -105 || code === -137) return "dns";
  if (code === -7 || code === -118) return "timeout";
  if (code <= -200 && code > -300) return "tls";
  if (code === -106) return "offline";
  return "connect";
}

const UPGRADE_FALLBACK = new Set([-100, -101, -102, -104, -107, -109, -113, -118, -7, -200, -201, -202, -203, -204, -205, -206, -207, -208, -210, -213, -324, -337]);

function createTab(id: string, url: string | null, incognito: boolean, opts: { zoom?: number; dark?: boolean; muted?: boolean; adopt?: string }): PageTab {
  let view: WebContentsView;
  const pending = opts.adopt ? adoptable.get(opts.adopt) : undefined;
  if (pending) { adoptable.delete(opts.adopt!); clearTimeout(pending.timer); view = pending.view; }
  else view = new WebContentsView({ webPreferences: PAGE_PREFS(incognito) });
  const wc = view.webContents;
  const tab: PageTab = { id, view, incognito, blocked: 0, blockedTimer: null, dark: !!opts.dark, lastInput: 0, upgraded: null, error: null, zoom: opts.zoom ?? 1 };
  tabs.set(id, tab);
  byWc.set(wc.id, tab);
  view.setBackgroundColor("#ffffff");
  view.setVisible(false);
  win!.contentView.addChildView(view);
  wireTab(tab);
  if (opts.muted) wc.setAudioMuted(true);
  if (!pending && url) void loadInTab(tab, url);
  applyLayout();
  return tab;
}

function loadInTab(tab: PageTab, url: string) {
  tab.error = null;
  return tab.view.webContents.loadURL(url).catch(() => { /* reported through did-fail-load */ });
}

function sendState(tab: PageTab, extra: Record<string, unknown> = {}) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  toUI("tab.state", { id: tab.id, canBack: wc.navigationHistory.canGoBack(), canFwd: wc.navigationHistory.canGoForward(), ...extra });
}

function wireTab(tab: PageTab) {
  const wc = tab.view.webContents;
  wc.setZoomFactor(tab.zoom);
  wc.on("did-start-loading", () => sendState(tab, { loading: true }));
  wc.on("did-stop-loading", () => sendState(tab, { loading: false, error: tab.error }));
  wc.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) tab.error = null; });
  wc.on("did-navigate", (_e, url) => {
    tab.upgraded = null;
    tab.lastInput = 0; // a click on the previous page does not let this one open pop-ups
    tab.blocked = 0;
    toUI("tab.blocked", { id: tab.id, count: 0 });
    sendState(tab, { url, title: wc.getTitle() });
  });
  wc.on("did-navigate-in-page", (_e, url, isMainFrame) => { if (isMainFrame) sendState(tab, { url, title: wc.getTitle() }); });
  wc.on("page-title-updated", (_e, title) => sendState(tab, { title }));
  wc.on("page-favicon-updated", (_e, icons) => sendState(tab, { favicon: icons[0] ?? null }));
  wc.on("did-fail-load", (_e, code, desc, validatedURL, isMainFrame) => {
    log(`load failed ${code} ${desc} ${validatedURL} upgraded=${tab.upgraded?.to ?? "-"}`);
    if (!isMainFrame || code === -3) return; // -3: aborted (a new navigation replaced it)
    // HTTPS upgrade failed: the site has no working HTTPS, open the HTTP address once (with a notice).
    if (tab.upgraded && validatedURL === tab.upgraded.to && UPGRADE_FALLBACK.has(code)) {
      const from = tab.upgraded.from;
      httpOnly.add(hostOf(from));
      tab.upgraded = null;
      toUI("toast", { text: t("This site has no HTTPS version, so it was opened over HTTP (not encrypted)."), kind: "warn" });
      void loadInTab(tab, from);
      return;
    }
    tab.error = { code: errorKind(code), message: `${desc} (${code})` };
    showErrorPage(tab, validatedURL, desc, code);
  });
  wc.on("render-process-gone", (_e, d) => {
    if (d.reason === "clean-exit") return;
    tab.error = { code: "crashed", message: t("The page stopped working (the page's process ended). Reload to try again.") };
    sendState(tab, { loading: false, error: tab.error });
  });
  wc.on("audio-state-changed", (e) => toUI("tab.audible", { id: tab.id, audible: e.audible }));
  wc.on("found-in-page", (_e, r) => toUI("tab.found", { count: r.matches, index: Math.max(0, r.activeMatchOrdinal - 1) }));
  wc.on("enter-html-full-screen", () => { win?.setFullScreen(true); toUI("fullscreen", { on: true }); });
  wc.on("leave-html-full-screen", () => { win?.setFullScreen(false); toUI("fullscreen", { on: false }); });
  wc.on("input-event", (_e, input) => {
    if (input.type === "mouseDown" || input.type === "keyDown" || input.type === "rawKeyDown" || input.type === "touchStart" || input.type === "gestureTap") tab.lastInput = Date.now();
  });
  wc.on("before-input-event", (e, input) => { if (handleReservedKey(input, tab)) e.preventDefault(); });
  wc.on("context-menu", (_e, p) => showContextMenu(tab, p));
  wc.on("will-attach-webview", (e) => e.preventDefault());
  wc.on("certificate-error", (e, _url, _err, _cert, cb) => { e.preventDefault(); cb(false); }); // never proceed past a bad certificate
  wc.setWindowOpenHandler((d) => openHandler(tab, d));
}

/** Chromium leaves an empty page when a page fails to load: show a readable one in its place (the address stays). */
function showErrorPage(tab: PageTab, url: string, desc: string, code: number) {
  const kind = errorKind(code);
  const tr = prefs.language === "tr";
  const title = tr ? "Bu sayfaya ulaşılamıyor" : "This page can't be reached";
  const why: Record<string, [string, string]> = {
    dns: ["Sitenin adresi bulunamadı. Adresi kontrol edin.", "The site's address could not be found. Check the address."],
    timeout: ["Site çok uzun süre yanıt vermedi.", "The site took too long to respond."],
    tls: ["Sitenin güvenlik sertifikası doğrulanamadı; güvenliğiniz için bağlantı açılmadı.", "The site's certificate could not be verified; the connection was not opened, for your safety."],
    offline: ["İnternet bağlantısı yok.", "You are offline."],
    connect: ["Siteye bağlanılamadı.", "Could not connect to the site."],
  };
  const text = (why[kind] ?? why.connect)[tr ? 0 : 1];
  const host = hostOf(url);
  const js = `(()=>{const d=document;d.open();d.write('<!doctype html><meta charset=utf-8><meta name=color-scheme content="dark light"><title></title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b12;color:#e8e6f0;font:15px/1.5 system-ui,sans-serif}main{max-width:520px;padding:32px}h1{font-size:22px;margin:0 0 8px}p{color:#a9a6b8;margin:0 0 6px}code{color:#7d7a8c;font-size:12px}button{margin-top:18px;background:#e11d48;color:#fff;border:0;border-radius:10px;padding:9px 18px;font:600 14px system-ui;cursor:pointer}</style><main><h1></h1><p id=t></p><p id=h></p><code></code><br><button></button></main>');d.close();d.title=${JSON.stringify(host || title)};d.querySelector('h1').textContent=${JSON.stringify(title)};d.getElementById('t').textContent=${JSON.stringify(text)};d.getElementById('h').textContent=${JSON.stringify(host)};d.querySelector('code').textContent=${JSON.stringify(`${desc} (${code})`)};const b=d.querySelector('button');b.textContent=${JSON.stringify(tr ? "Yeniden dene" : "Try again")};b.onclick=()=>location.replace(${JSON.stringify(url)});})()`;
  tab.view.webContents.executeJavaScript(js).catch(() => { /* the error page cannot run scripts: the banner still explains */ });
}

function openHandler(tab: PageTab, d: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse {
  if (!/^(https?|about|blob|data|file):/i.test(d.url) && d.url !== "") {
    void askExternal(tab.view.webContents, d.url).then((ok) => { if (ok) void shell.openExternal(d.url); });
    return { action: "deny" };
  }
  // Pop-up blocker: a page can open a new window or tab only right after the user clicked or typed in it.
  if (Date.now() - tab.lastInput > 1500) {
    toUI("toast", { text: t("Pop-up blocked on {host}", { host: hostOf(tab.view.webContents.getURL()) || "" }), kind: "warn" });
    return { action: "deny" };
  }
  if (d.disposition === "new-window") {
    // A real pop-up (sign-in windows and the like): its own small window, keeping the link to the page that opened it.
    const feat = Object.fromEntries(d.features.split(",").map((kv) => kv.split("=").map((s) => s.trim())));
    const w = Math.min(Math.max(Number(feat.width) || 520, 320), 1400);
    const h = Math.min(Math.max(Number(feat.height) || 640, 240), 1000);
    const over: BrowserWindowConstructorOptions = { width: w, height: h, autoHideMenuBar: true, backgroundColor: "#ffffff", icon: iconPath(), webPreferences: { ...PAGE_PREFS(tab.incognito) } };
    return { action: "allow", overrideBrowserWindowOptions: over };
  }
  return {
    action: "allow",
    outlivesOpener: true,
    createWindow: (options) => {
      const key = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const view = new WebContentsView({ webPreferences: options.webPreferences, webContents: (options as { webContents?: WebContents }).webContents });
      const timer = setTimeout(() => { adoptable.delete(key); if (!view.webContents.isDestroyed()) view.webContents.close(); }, 15_000);
      adoptable.set(key, { view, timer });
      toUI("tab.open", { url: d.url || "about:blank", openerId: tab.id, background: d.disposition === "background-tab", incognito: tab.incognito, adopt: key });
      return view.webContents;
    },
  };
}

function setupPopup(child: Electron.BrowserWindow, opener: PageTab) {
  const wc = child.webContents;
  const update = () => { if (!child.isDestroyed()) child.setTitle(`${hostOf(wc.getURL())} — ${wc.getTitle()}`); };
  wc.on("page-title-updated", (e) => { e.preventDefault(); update(); });
  wc.on("did-navigate", update);
  wc.on("context-menu", (_e, p) => showContextMenu({ ...opener, view: { webContents: wc } as unknown as WebContentsView }, p));
  wc.on("certificate-error", (e, _u, _er, _c, cb) => { e.preventDefault(); cb(false); });
  wc.setWindowOpenHandler((d) => openHandler(opener, d));
}

function closeTab(id: string) {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id);
  byWc.delete(tab.view.webContents.id);
  if (tab.blockedTimer) clearTimeout(tab.blockedTimer);
  win?.contentView.removeChildView(tab.view);
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  // Incognito: everything is deleted when the last incognito tab closes.
  if (tab.incognito && ![...tabs.values()].some((x) => x.incognito)) void dropIncognito();
  applyLayout();
}

async function dropIncognito() {
  const ses = session.fromPartition(INCOGNITO);
  await ses.clearStorageData();
  await ses.clearCache();
  await ses.clearAuthCache();
}

// ---------------------------------------------------------------- where the active page goes
function applyLayout() {
  if (!win || !ui) return;
  const [W, H] = win.getContentSize();
  ui.setBounds({ x: 0, y: 0, width: W, height: H });
  const active = layout.tabId ? tabs.get(layout.tabId) : undefined;
  for (const tab of tabs.values()) {
    if (tab === active && layout.hole) {
      const { x, y, w, h } = layout.hole;
      tab.view.setBounds({ x, y, width: Math.max(1, Math.min(w, W - x)), height: Math.max(1, Math.min(h, H - y)) });
      tab.view.setVisible(true);
    } else tab.view.setVisible(false);
  }
  // Menus, dialogs and suggestion lists over the page area: lift the interface above the page while they are open.
  const children = win.contentView.children;
  const uiOnTop = layout.overlays.length > 0 || !active;
  const top = children[children.length - 1];
  if (uiOnTop && top !== ui) win.contentView.addChildView(ui);
  else if (!uiOnTop && active && top !== active.view) win.contentView.addChildView(active.view);
}

// ---------------------------------------------------------------- keyboard
/** Browser keys that work even while a page has the keyboard (pages cannot take them, as in other browsers). */
function handleReservedKey(input: Electron.Input, tab: PageTab): boolean {
  if (input.type !== "keyDown") return false;
  const mod = input.control || input.meta;
  const k = input.key.toLowerCase();
  if (k === "f12" || (mod && input.shift && k === "i")) { tab.view.webContents.toggleDevTools(); return true; }
  const reserved = (mod && !input.alt && ["t", "w", "r", "tab", "l", "n", "1", "2", "3", "4", "5", "6", "7", "8", "9", "pageup", "pagedown"].includes(k))
    || (mod && input.shift && ["t", "n", "delete"].includes(k)) || ["f5", "f6", "f11"].includes(k) || (input.alt && !mod && (k === "arrowleft" || k === "arrowright" || k === "home"));
  if (!reserved) return false;
  toUI("key", { key: input.key, ctrl: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
  return true;
}

// ---------------------------------------------------------------- context menu
function showContextMenu(tab: PageTab, p: ContextMenuParams) {
  const wc = tab.view.webContents;
  const items: MenuItemConstructorOptions[] = [];
  const sep = () => { if (items.length && items[items.length - 1].type !== "separator") items.push({ type: "separator" }); };
  if (p.misspelledWord) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    items.push({ label: t("Add to dictionary"), click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }
  if (p.linkURL && /^https?:/i.test(p.linkURL)) {
    items.push({ label: t("Open link in new tab"), click: () => toUI("tab.open", { url: p.linkURL, openerId: tab.id, background: true, incognito: tab.incognito }) });
    if (!tab.incognito) items.push({ label: t("Open link in incognito tab"), click: () => toUI("tab.open", { url: p.linkURL, openerId: tab.id, background: false, incognito: true }) });
    items.push({ label: t("Copy link address"), click: () => clipboard.writeText(p.linkURL) });
    items.push({ label: t("Save link as…"), click: () => wc.downloadURL(p.linkURL) });
    sep();
  }
  if (p.mediaType === "image" && p.srcURL) {
    if (/^https?:/i.test(p.srcURL)) items.push({ label: t("Open image in new tab"), click: () => toUI("tab.open", { url: p.srcURL, openerId: tab.id, background: true, incognito: tab.incognito }) });
    items.push({ label: t("Save image as…"), click: () => wc.downloadURL(p.srcURL) });
    items.push({ label: t("Copy image"), click: () => wc.copyImageAt(p.x, p.y) });
    items.push({ label: t("Copy image address"), click: () => clipboard.writeText(p.srcURL) });
    sep();
  }
  if ((p.mediaType === "video" || p.mediaType === "audio") && p.srcURL && /^https?:/i.test(p.srcURL)) {
    items.push({ label: t("Save video as…"), click: () => wc.downloadURL(p.srcURL) });
    sep();
  }
  if (p.isEditable) {
    items.push({ label: t("Undo"), enabled: p.editFlags.canUndo, click: () => wc.undo() });
    items.push({ label: t("Redo"), enabled: p.editFlags.canRedo, click: () => wc.redo() });
    sep();
    items.push({ label: t("Cut"), enabled: p.editFlags.canCut, click: () => wc.cut() });
    items.push({ label: t("Copy"), enabled: p.editFlags.canCopy, click: () => wc.copy() });
    items.push({ label: t("Paste"), enabled: p.editFlags.canPaste, click: () => wc.paste() });
    items.push({ label: t("Select all"), click: () => wc.selectAll() });
    sep();
  } else if (p.selectionText.trim()) {
    const q = p.selectionText.trim().replace(/\s+/g, " ");
    items.push({ label: t("Copy"), click: () => wc.copy() });
    items.push({ label: t("Search the web for “{q}”", { q: q.length > 32 ? q.slice(0, 32) + "…" : q }), click: () => toUI("open-url", { url: q.slice(0, 500) }) });
    sep();
  }
  if (!p.linkURL && !p.isEditable && !p.selectionText.trim() && p.mediaType === "none") {
    items.push({ label: t("Back"), enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
    items.push({ label: t("Forward"), enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
    items.push({ label: t("Reload"), click: () => wc.reload() });
    sep();
    items.push({ label: t("Save page as…"), click: () => void savePage(wc) });
    items.push({ label: t("Print…"), click: () => wc.print() });
    if (/^https?:/i.test(wc.getURL())) items.push({ label: t("View page source"), click: () => toUI("tab.open", { url: "view-source:" + wc.getURL(), openerId: tab.id, background: false, incognito: tab.incognito }) });
    sep();
  }
  items.push({ label: t("Inspect"), click: () => wc.inspectElement(p.x, p.y) });
  Menu.buildFromTemplate(items).popup({ window: win ?? undefined });
}

async function savePage(wc: WebContents) {
  if (!win) return;
  const name = (wc.getTitle() || hostOf(wc.getURL()) || "page").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120);
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("downloads"), `${name}.html`), filters: [{ name: "HTML", extensions: ["html", "htm"] }] });
  if (!r.canceled && r.filePath) await wc.savePage(r.filePath, "HTMLComplete").catch(() => toUI("toast", { text: t("Could not save the page"), kind: "error" }));
}

// ---------------------------------------------------------------- commands from the interface
type Args = Record<string, unknown> | null;
const str = (v: unknown) => (typeof v === "string" ? v : "");

async function cookiesOf(incognito: boolean) {
  const list = await session.fromPartition(incognito ? INCOGNITO : PERSIST).cookies.get({});
  const by = new Map<string, number>();
  for (const c of list) { const d = (c.domain ?? "").replace(/^\./, ""); by.set(d, (by.get(d) ?? 0) + 1); }
  return { total: list.length, domains: [...by].map(([domain, count]) => ({ domain, count })).sort((a, b) => b.count - a.count) };
}

async function clearCookies(incognito: boolean, domain: string | null) {
  const ses = session.fromPartition(incognito ? INCOGNITO : PERSIST);
  if (!domain) { await ses.clearStorageData({ storages: ["cookies"] }); return; }
  const d = domain.replace(/^\./, "");
  for (const c of await ses.cookies.get({})) {
    const cd = (c.domain ?? "").replace(/^\./, "");
    if (cd !== d && !cd.endsWith("." + d)) continue;
    await ses.cookies.remove(`${c.secure ? "https" : "http"}://${cd}${c.path ?? "/"}`, c.name).catch(() => {});
  }
  await ses.clearStorageData({ origin: `https://${d}`, storages: ["localstorage", "indexdb", "serviceworkers", "cachestorage"] }).catch(() => {});
}

function metrics() {
  const uiPid = ui?.webContents.getOSProcessId();
  const procs = app.getAppMetrics().map((m) => ({ type: m.pid === uiPid ? "Interface" : m.type, cpuPercent: m.cpu.percentCPUUsage, memoryBytes: (m.memory.workingSetSize ?? 0) * 1024 }));
  return {
    at: Date.now(), processes: procs, memoryBytes: procs.reduce((a, p) => a + p.memoryBytes, 0), cpuPercent: procs.reduce((a, p) => a + p.cpuPercent, 0),
    tabs: tabs.size, liveTabs: tabs.size,
  };
}

function isDefaultBrowser(): boolean | null {
  try { return app.isDefaultProtocolClient("https") && app.isDefaultProtocolClient("http"); } catch { return null; }
}

/** Windows: registers NEBULA X as a browser for this user and opens the system page where the user picks it. */
async function setDefaultBrowser(): Promise<{ isDefault: boolean | null; message?: string }> {
  if (!IS_WIN) {
    const ok = await new Promise<boolean>((res) => execFile("xdg-settings", ["set", "default-web-browser", "nebula-x.desktop"], (e) => res(!e)));
    return ok ? { isDefault: true, message: t("NEBULA X is now the default browser.") } : { isDefault: isDefaultBrowser(), message: t("Could not change the default browser") };
  }
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const cmd = `"${exe}" "%1"`;
  const base = "HKCU\\Software\\Clients\\StartMenuInternet\\NEBULA X";
  const entries: [string, string, string][] = [
    ["HKCU\\Software\\Classes\\NebulaXURL", "", "NEBULA X URL"],
    ["HKCU\\Software\\Classes\\NebulaXURL", "URL Protocol", ""],
    ["HKCU\\Software\\Classes\\NebulaXURL\\DefaultIcon", "", `"${exe}",0`],
    ["HKCU\\Software\\Classes\\NebulaXURL\\shell\\open\\command", "", cmd],
    ["HKCU\\Software\\Classes\\NebulaXHTML", "", "NEBULA X HTML"],
    ["HKCU\\Software\\Classes\\NebulaXHTML\\DefaultIcon", "", `"${exe}",0`],
    ["HKCU\\Software\\Classes\\NebulaXHTML\\shell\\open\\command", "", cmd],
    [base, "", "NEBULA X"],
    [`${base}\\DefaultIcon`, "", `"${exe}",0`],
    [`${base}\\shell\\open\\command`, "", `"${exe}"`],
    [`${base}\\Capabilities`, "ApplicationName", "NEBULA X"],
    [`${base}\\Capabilities`, "ApplicationDescription", "NEBULA X browser"],
    [`${base}\\Capabilities\\URLAssociations`, "http", "NebulaXURL"],
    [`${base}\\Capabilities\\URLAssociations`, "https", "NebulaXURL"],
    [`${base}\\Capabilities\\FileAssociations`, ".html", "NebulaXHTML"],
    [`${base}\\Capabilities\\FileAssociations`, ".htm", "NebulaXHTML"],
    ["HKCU\\Software\\RegisteredApplications", "NEBULA X", "Software\\Clients\\StartMenuInternet\\NEBULA X\\Capabilities"],
  ];
  for (const [key, name, value] of entries) {
    const args = ["add", key, ...(name ? ["/v", name] : ["/ve"]), "/t", "REG_SZ", "/d", value, "/f"];
    await new Promise<void>((res) => execFile("reg", args, { windowsHide: true }, () => res()));
  }
  await shell.openExternal("ms-settings:defaultapps?registeredAppUser=NEBULA%20X").catch(() => {});
  return { isDefault: isDefaultBrowser(), message: t("Windows settings opened: choose NEBULA X as the web browser there.") };
}

async function command(cmd: string, a: Args): Promise<unknown> {
  const args = a ?? {};
  const tab = typeof args.id === "string" ? tabs.get(args.id) : undefined;
  const wc = tab?.view.webContents;
  switch (cmd) {
    case "app.info":
      return {
        platform: "electron", version: app.getVersion(), engine: `Chromium ${process.versions.chrome}`, os: `${os.type()} ${os.release()} (${process.arch})`,
        defaultBrowser: isDefaultBrowser(), windowControlsWidth: IS_WIN ? 138 : 0, downloadsDir: app.getPath("downloads"),
      };
    case "app.lang": prefs.language = args.lang === "en" ? "en" : "tr"; setLang(prefs.language); savePrefs(); return { ok: true };
    case "app.focusUI": ui?.webContents.focus(); return null;
    case "app.background": win?.minimize(); return null;
    case "app.metrics": return metrics();
    case "app.setDefault": return setDefaultBrowser();
    case "app.theme": {
      const bg = str(args.bg), fg = str(args.fg);
      if (IS_WIN && win && /^#[0-9a-f]{6}$/i.test(bg) && /^#[0-9a-f]{6}$/i.test(fg)) {
        try { win.setTitleBarOverlay({ color: bg, symbolColor: fg, height: Math.min(Math.max(Number(args.height) || 40, 28), 64) }); } catch { /* not supported */ }
      }
      nativeTheme.themeSource = args.light ? "light" : "dark";
      return null;
    }
    case "layout": {
      const l = args as unknown as typeof layout;
      layout = { tabId: typeof l.tabId === "string" ? l.tabId : null, hole: l.hole && typeof l.hole.x === "number" ? l.hole : null, overlays: Array.isArray(l.overlays) ? l.overlays : [], fullscreen: !!l.fullscreen };
      if (win && win.isFullScreen() !== layout.fullscreen) win.setFullScreen(layout.fullscreen);
      applyLayout();
      return null;
    }
    case "tab.create": {
      const id = str(args.id);
      if (!id || tabs.has(id)) return null;
      const url = str(args.url) || null;
      createTab(id, url, !!args.incognito, { zoom: Number(args.zoom) || 1, dark: !!args.dark, muted: !!args.muted, adopt: str(args.adopt) || undefined });
      return null;
    }
    case "tab.close": closeTab(str(args.id)); return null;
    case "tab.closeAll": for (const id of [...tabs.keys()]) closeTab(id); return null;
    case "tab.load": if (tab) void loadInTab(tab, str(args.url)); return null;
    case "tab.reload": if (wc) { tab!.error = null; wc.reload(); } return null;
    case "tab.stop": wc?.stop(); return null;
    case "tab.back": if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return null;
    case "tab.forward": if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return null;
    case "tab.zoom": if (wc) { tab!.zoom = Math.min(Math.max(Number(args.factor) || 1, 0.25), 5); wc.setZoomFactor(tab!.zoom); } return null;
    case "tab.find": {
      const q = str(args.q);
      if (!wc) return null;
      if (!q) { wc.stopFindInPage("clearSelection"); return null; }
      const step = Number(args.step) || 0;
      wc.findInPage(q, { forward: step >= 0, findNext: step === 0 });
      return null;
    }
    case "tab.findClear": wc?.stopFindInPage("clearSelection"); return null;
    case "tab.print": wc?.print(); return null;
    case "tab.devtools": wc?.openDevTools({ mode: "detach" }); return null;
    case "tab.mute": wc?.setAudioMuted(!!args.on); return null;
    case "tab.dark": if (tab) { tab.dark = !!args.on; wc!.send("nx:tool", { cmd: "dark", on: tab.dark }); } return null;
    case "tab.reader": wc?.send("nx:tool", { cmd: "reader", lang: str(args.lang) }); return null;
    case "tab.pick": wc?.send("nx:tool", { cmd: "pick", lang: str(args.lang) }); return null;
    case "tab.capture": {
      if (!wc || wc.isDestroyed()) return null;
      const img = await wc.capturePage();
      if (img.isEmpty()) return null;
      return "data:image/jpeg;base64," + img.resize({ width: 480 }).toJPEG(70).toString("base64");
    }
    case "perm.answer": {
      const w = permWaiting.get(str(args.reqId));
      permWaiting.delete(str(args.reqId));
      w?.(!!args.allow);
      return null;
    }
    case "download.start": {
      const url = str(args.url);
      if (/^(https?|data|blob):/i.test(url)) session.fromPartition(args.incognito ? INCOGNITO : PERSIST).downloadURL(url);
      return null;
    }
    case "download.cancel": downloads.get(str(args.id))?.cancel(); return null;
    case "download.open": { const p = downloads.get(str(args.id))?.getSavePath(); if (p) void shell.openPath(p); return null; }
    case "download.show": { const p = downloads.get(str(args.id))?.getSavePath(); if (p) shell.showItemInFolder(p); return null; }
    case "download.openFolder": void shell.openPath(app.getPath("downloads")); return null;
    case "privacy.settings": {
      const p = args as Partial<Prefs>;
      for (const k of ["httpsUpgrade", "block3pCookies", "gpc", "clearOnExit", "askDownloadLocation"] as const) if (typeof p[k] === "boolean") prefs[k] = p[k];
      if (p.language === "tr" || p.language === "en") { prefs.language = p.language; setLang(p.language); }
      if (typeof p.searchEngine === "string") prefs.searchEngine = p.searchEngine;
      savePrefs();
      return null;
    }
    case "privacy.cookies": return cookiesOf(!!args.incognito);
    case "privacy.clearCookies": await clearCookies(!!args.incognito, typeof args.domain === "string" ? args.domain : null); return { ok: true };
    case "privacy.clearAll":
      for (const p of [PERSIST, INCOGNITO]) { const s = session.fromPartition(p); await s.clearStorageData(); await s.clearCache(); await s.clearAuthCache(); }
      httpOnly.clear(); granted.clear();
      return { ok: true };
    case "privacy.clearCache": await session.fromPartition(PERSIST).clearCache(); await session.fromPartition(PERSIST).clearCodeCaches({}); return { ok: true };
    case "privacy.dropIncognito": await dropIncognito(); return { ok: true };
    case "adblock.set": {
      adblock.setPrefs(SID, { enabled: !!args.enabled, allow: Array.isArray(args.allow) ? args.allow.filter((x): x is string => typeof x === "string") : [], rules: Array.isArray(args.rules) ? args.rules.filter((x): x is string => typeof x === "string") : [] });
      return { ok: true, status: adblock.getStatus() };
    }
    case "adblock.info": return { status: adblock.getStatus(), stats: adblock.stats(SID) };
    case "adblock.resetStats": adblock.resetStats(SID); return { ok: true };
    default: throw new Error(`unknown command ${cmd}`);
  }
}

// ---------------------------------------------------------------- the interface's files and the favicon fetcher
const UI_DIR = path.join(__dirname, "ui");
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

async function serveUI(req: Request): Promise<Response> {
  const u = new URL(req.url);
  if (u.host !== UI_HOST) return new Response("not found", { status: 404 });
  if (u.pathname === "/__icon") return favicon(u.searchParams.get("u") ?? "", u.searchParams.get("i") === "1");
  const rel = path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, "");
  const file = path.join(UI_DIR, rel || "index.html");
  if (!file.startsWith(UI_DIR + path.sep)) return new Response("not found", { status: 404 });
  try {
    const body = await fs.promises.readFile(file);
    const headers: Record<string, string> = { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" };
    if (file.endsWith("index.html")) headers["content-security-policy"] = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; media-src 'self' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'";
    return new Response(body, { headers });
  } catch { return new Response("not found", { status: 404 }); }
}

const iconCache = new Map<string, { type: string; body: Buffer }>();
async function favicon(src: string, incognito: boolean): Promise<Response> {
  if (!/^https?:\/\//i.test(src) || src.length > 2048) return new Response(null, { status: 400 });
  const hit = iconCache.get(src);
  if (hit) return new Response(new Uint8Array(hit.body), { headers: { "content-type": hit.type, "cache-control": "max-age=86400" } });
  try {
    const r = await session.fromPartition(incognito ? INCOGNITO : PERSIST).fetch(src, { credentials: "omit", redirect: "follow", signal: AbortSignal.timeout(8000) });
    const type = (r.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!r.ok || !/^image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|gif|jpeg|webp|avif)$/.test(type)) return new Response(null, { status: 404 });
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 512 * 1024) return new Response(null, { status: 413 });
    if (!incognito) { iconCache.set(src, { type, body }); if (iconCache.size > 400) iconCache.delete(iconCache.keys().next().value!); }
    // SVG icons are shown only as <img> (no scripts run there) and with a locked-down policy.
    return new Response(new Uint8Array(body), { headers: { "content-type": type, "cache-control": "max-age=86400", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  } catch { return new Response(null, { status: 404 }); }
}

function iconPath(): string | undefined {
  const p = path.join(__dirname, IS_WIN ? "icon.ico" : "icon.png");
  return fs.existsSync(p) ? p : undefined;
}

// ---------------------------------------------------------------- window
const boundsFile = path.join(userData, "window.json");
function loadBounds(): { x?: number; y?: number; width: number; height: number; maximized?: boolean } {
  try { const b = JSON.parse(fs.readFileSync(boundsFile, "utf8")); if (b.width > 300 && b.height > 300) return b; } catch { /* first start */ }
  return { width: 1280, height: 820, maximized: false };
}
function saveBounds() {
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
  try { fs.writeFileSync(boundsFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* ignore */ }
}

function urlsFrom(argv: string[]): string[] {
  return argv.slice(1).filter((a) => /^(https?:\/\/|file:\/\/)/i.test(a) || (/\.(html?|pdf|svg)$/i.test(a) && fs.existsSync(a))).map((a) => (/^[a-z]+:\/\//i.test(a) ? a : "file:///" + path.resolve(a).replace(/\\/g, "/")));
}

function openUrl(url: string) {
  if (uiReady) toUI("open-url", { url }); else pendingUrls.push(url);
}

function createWindow() {
  const b = loadBounds();
  win = new BaseWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, minWidth: 420, minHeight: 360, show: false, backgroundColor: "#050509", icon: iconPath(), title: "NEBULA X",
    // Windows: the tab strip is the title bar; the system draws the window buttons over its right end.
    ...(IS_WIN ? { titleBarStyle: "hidden" as const, titleBarOverlay: { color: "#0b0b12", symbolColor: "#e8e6f0", height: 40 } } : {}),
  });
  if (b.maximized) win.maximize();
  ui = new WebContentsView({ webPreferences: { partition: UI_PARTITION, preload: path.join(__dirname, "preload-ui.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: false } });
  ui.setBackgroundColor("#00000000");
  win.contentView.addChildView(ui);
  const uiWc = ui.webContents;
  uiWc.on("will-navigate", (e, url) => { if (!url.startsWith(`nebula://${UI_HOST}/`)) { e.preventDefault(); if (/^https?:/i.test(url)) openUrl(url); } });
  uiWc.setWindowOpenHandler((d) => { if (/^https?:/i.test(d.url)) openUrl(d.url); return { action: "deny" }; });
  uiWc.on("render-process-gone", () => { uiReady = false; setTimeout(() => uiWc.loadURL(UI_URL), 500); });
  uiWc.on("enter-html-full-screen", () => win?.setFullScreen(true));
  uiWc.on("leave-html-full-screen", () => win?.setFullScreen(false));
  uiWc.on("before-input-event", (e, input) => {
    // The interface's own keys are handled by the interface; developer tools of the interface are not offered.
    if (input.type === "keyDown" && (input.key === "F12" || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === "i")) && !process.env.NEBULA_DEBUG) {
      e.preventDefault();
      const active = layout.tabId ? tabs.get(layout.tabId) : undefined;
      active?.view.webContents.toggleDevTools();
    }
  });
  uiWc.on("did-start-loading", () => { uiReady = false; });
  uiWc.on("dom-ready", () => { uiReady = true; for (const u of pendingUrls.splice(0)) toUI("open-url", { url: u }); });
  void uiWc.loadURL(UI_URL);
  win.on("resize", () => { applyLayout(); });
  win.on("enter-full-screen", () => toUI("fullscreen", { on: true }));
  win.on("leave-full-screen", () => toUI("fullscreen", { on: false }));
  win.on("close", saveBounds);
  win.on("closed", () => { win = null; ui = null; app.quit(); });
  // Windows: the mouse's back and forward buttons.
  win.on("app-command", (_e, c) => {
    if (c === "browser-backward") toUI("key", { key: "ArrowLeft", alt: true });
    else if (c === "browser-forward") toUI("key", { key: "ArrowRight", alt: true });
  });
  const show = () => { if (win && !win.isVisible()) win.show(); };
  uiWc.once("did-finish-load", show);
  setTimeout(show, 3000);
  applyLayout();
}

// ---------------------------------------------------------------- IPC
ipcMain.handle("nx:invoke", async (e, cmd: unknown, args: unknown) => {
  if (!ui || e.sender !== ui.webContents || typeof cmd !== "string") throw new Error("not allowed");
  return command(cmd, args && typeof args === "object" ? (args as Args) : null);
});

// Page tools (in each page's isolated world) ask for their start-up state and report what they did.
ipcMain.on("nx:page-init", (e) => {
  const tab = byWc.get(e.sender.id);
  const url = e.senderFrame?.url ?? "";
  const host = hostOf(url);
  // Scriptlets for the page that is starting (they must run before its own scripts, so they come with this reply).
  const scriptlets = tab && host && /^https?:/.test(url) ? adblock.scriptletsFor(SID, host) : [];
  e.returnValue = { dark: !!tab?.dark, lang: prefs.language, gpc: prefs.gpc, scriptlets };
  // Element hiding as a user stylesheet (pages cannot see or remove it), for the document that just started.
  if (tab && host && /^https?:/.test(url) && e.senderFrame === e.sender.mainFrame) {
    const css = adblock.cssFor(SID, host);
    if (css) e.sender.insertCSS(css, { cssOrigin: "user" }).catch(() => {});
  }
});
ipcMain.on("nx:page", (e, msg: unknown) => {
  const tab = byWc.get(e.sender.id);
  if (!tab || !msg || typeof msg !== "object" || e.senderFrame !== e.sender.mainFrame) return;
  const m = msg as Record<string, unknown>;
  if (m.type === "reader") toUI("tab.reader", { id: tab.id, on: !!m.on, none: !!m.none });
  else if (m.type === "picked" && typeof m.selector === "string") toUI("tab.picked", { id: tab.id, selector: m.selector.slice(0, 500) });
  else if (m.type === "key" && typeof m.key === "string") toUI("key", { key: m.key.slice(0, 20), ctrl: !!m.ctrl, meta: !!m.meta, shift: !!m.shift, alt: !!m.alt });
});

// ---------------------------------------------------------------- app lifecycle
app.on("second-instance", (_e, argv) => {
  for (const u of urlsFrom(argv)) openUrl(u);
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", (ev) => ev.preventDefault());
  // Pop-up windows a page opened keep the page's handlers (context menu, certificates, nested pop-ups).
  contents.on("did-create-window", (child) => {
    const opener = byWc.get(contents.id);
    if (opener) setupPopup(child, opener);
  });
});

app.on("certificate-error", (e, _wc, _url, _err, _cert, cb) => { e.preventDefault(); cb(false); });

let cleared = false;
app.on("before-quit", (e) => {
  saveBounds();
  if (!prefs.clearOnExit || cleared) return;
  e.preventDefault();
  cleared = true;
  const ses = session.fromPartition(PERSIST);
  void Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()]).finally(() => app.quit());
});

void app.whenReady().then(() => {
  log(`start ${app.getVersion()} chromium ${process.versions.chrome} ${os.type()} ${os.release()}`);
  session.fromPartition(UI_PARTITION).protocol.handle("nebula", serveUI);
  session.fromPartition(UI_PARTITION).setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "clipboard-sanitized-write" || perm === "fullscreen"));
  setupSession(session.fromPartition(PERSIST), false);
  setupSession(session.fromPartition(INCOGNITO), true);
  adblock.start();
  for (const u of urlsFrom(process.argv)) pendingUrls.push(u);
  createWindow();
});

app.on("window-all-closed", () => app.quit());
