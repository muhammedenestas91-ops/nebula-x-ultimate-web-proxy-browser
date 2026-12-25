import type { ElegantTint } from "./tints.ts";
import { useRef, useSyncExternalStore } from "react";

export type ProxyMode = "auto" | "fast" | "compat" | "remote";
export type EffectiveMode = "fast" | "compat" | "remote";
export type EngineChoice = "auto" | "chromium" | "firefox" | "webkit";
export type UIStyle = "futuristic" | "elegant";
export type ThemeId = "nebula" | "cyber" | "amoled" | "crimson" | "midnight" | "emerald" | "gold" | "ice" | "sakura";
export type SidebarSection = "home" | "search" | "tabs" | "bookmarks" | "history" | "downloads" | "privacy" | "performance" | "settings" | "games";

export interface PageTiming { ttfb?: number; dcl?: number; load?: number; navStart?: number; measuredLoadMs?: number }

export interface TabStatus {
  loading: boolean;
  cls?: string;              // ok | captcha | rate_limited | forbidden ...
  challenge?: boolean;       // human verification page detected
  error?: { kind: string; message: string } | null;
  notice?: string | null;    // informational (e.g. auto-mode switch)
}

export interface Tab {
  id: string;
  url: string | null;        // null = New Tab dashboard
  title: string;
  favicon: string | null;
  mode: ProxyMode;           // user choice
  effectiveMode: EffectiveMode | null;
  modeReason: string;
  engine: EngineChoice;      // remote browser engine choice
  remoteEngine?: string;     // engine actually serving (remote mode)
  incognito: boolean;
  pinned: boolean;
  groupId: string | null;
  status: TabStatus;
  history: { entries: string[]; index: number };
  navNonce: number;
  navKind: "push" | "history" | "reload";
  zoom: number;
  /** Reading mode is showing in this tab (Fast mode). */
  reader?: boolean;
  /** The page is playing sound (reported by the page runtime, Fast mode). */
  audible?: boolean;
  /** Sound muted for this tab. */
  muted?: boolean;
  timing: PageTiming | null;
  lastActive: number;
  suspended: boolean;
  autoEscalated: boolean;
  pendingNav?: boolean;     // first page report after a navigation replaces the entry (redirects)
  /** Native apps: whether the page's own history can go back / forward. */
  canBack?: boolean;
  canFwd?: boolean;
  /** Native apps: blocked requests on the page that is open. */
  blocked?: number;
  /** Native apps: a page the site opened (window.open / target=_blank) that this tab takes over, keeping its opener. */
  nativeAdopt?: string;
  createdAt: number;
}

export interface TabGroup { id: string; name: string; color: string; collapsed: boolean }
export interface Bookmark { id: string; url: string; title: string; favicon: string | null; folder: string; createdAt: number }
export interface HistoryEntry { url: string; title: string; favicon: string | null; visits: number; lastVisit: number }
export interface Tile { id: string; title: string; url: string }
export interface DownloadItem {
  id: string; url: string; filename: string; size: number | null; received: number; speedBps: number; etaSec: number | null;
  state: "active" | "done" | "failed" | "canceled" | "remote-progress"; error?: string; startedAt: number; finishedAt?: number;
  source: "fast" | "remote"; incognito: boolean; savedTo?: "file" | "blob";
}
export interface HostProfile { preferred?: EffectiveMode; fast?: ModeStats; compat?: ModeStats; remote?: ModeStats; updatedAt: number }
export interface ModeStats { ok: number; fail: number; avgLoadMs: number | null }
export type PermDecision = "allow" | "block";
export interface PermissionRequest { id: string; tabId: string; host: string; perm: string; source: MessageEventSource | null }

export interface Settings {
  language: "tr" | "en";
  theme: ThemeId;
  /** "Change" button: the neon futuristic look or the calm night-sea look. */
  style: UIStyle;
  /** Set once the user picks a style themselves; until then the default (elegant) applies. */
  styleChosen?: boolean;
  /** Accent colour of the elegant style. */
  elegantTint: ElegantTint;
  /** Set once a theme is picked by hand; until then the default (Crimson Red) applies. */
  themeChosen?: boolean;
  fx: "high" | "low" | "off";
  searchEngine: string;
  homepage: string;           // "newtab" or a URL
  defaultMode: ProxyMode;
  defaultEngine: EngineChoice;
  saveHistory: boolean;
  restoreTabs: boolean;
  lowPower: boolean;
  memorySaver: boolean;
  suspendAfterMin: number;
  askDownloadLocation: boolean;
  httpsWarning: boolean;
  autoLearning: boolean;
  showClock: boolean;
  /** Built-in ad and tracker blocker (AdGuard filter lists). */
  adblock: boolean;
  /** Sites where the blocker is off. */
  adblockAllow: string[];
  /** The user's own filter rules ("My rules", element picker). */
  adblockRules: string[];
  /** Sites shown with dark colours (the page's colours inverted, pictures kept). */
  darkSites: string[];
  /** Zoom remembered per site, like other browsers (sites at 100% are not listed). */
  siteZoom: Record<string, number>;
  /** Bookmarks bar under the toolbar (desktop). */
  bookmarksBar: boolean;
  /** Release whose "what's new" note the user has already seen or closed. */
  whatsNewSeen: string;
  /** Native apps: open sites over HTTPS when they offer it (falls back to HTTP once, with a notice). */
  httpsUpgrade: boolean;
  /** Native apps: refuse cookies of other sites embedded in a page (third-party cookies). */
  block3pCookies: boolean;
  /** Native apps: send the Global Privacy Control signal (Sec-GPC: 1) to sites. */
  gpc: boolean;
  /** Native apps: delete cookies, cache and site data when the app closes. */
  clearOnExit: boolean;
}

export interface Bootstrap {
  version: string; authRequired: boolean; cap?: string; runtimeVersion?: string; contentOrigin: string | null;
  engines?: { id: string; available: boolean; streaming: string; reason?: string }[];
  features?: { fast: boolean; compat: boolean; remote: boolean };
  autoHints?: { compat: string[]; remote: string[] };
  egress?: { id: string; label: string; kind: string }[];
  /** Native apps only: what the app reports about itself. */
  native?: import("./native.ts").NativeAppInfo;
}

export interface UIState {
  sidebar: SidebarSection | null;
  findOpen: boolean;
  findQuery: string;
  findResult: { count: number; index: number } | null;
  omniboxFocus: number;
  tabSearchOpen: boolean;
  mobileTabsOpen: boolean;
  toast: { id: number; text: string; kind: "info" | "warn" | "error" } | null;
  permissionPrompt: PermissionRequest | null;
  dialog: { tabId: string; kind: string; message: string; defaultValue?: string } | null;
  fullscreen: boolean;
  /** The game open full screen (Games section), if any. */
  game: string | null;
  /** Settings category to show the next time the Settings panel opens. */
  settingsCat: string | null;
}

export interface ClosedTab { url: string | null; title: string; mode: ProxyMode; engine: EngineChoice; history: Tab["history"]; closedAt: number }

export interface State {
  tabs: Tab[];
  activeId: string;
  groups: TabGroup[];
  closed: ClosedTab[];
  settings: Settings;
  bookmarks: Bookmark[];
  history: HistoryEntry[];
  tiles: Tile[];
  downloads: DownloadItem[];
  hostProfiles: Record<string, HostProfile>;
  permissions: Record<string, Record<string, PermDecision>>; // host -> perm -> decision
  boot: Bootstrap | null;
  incognitoCap: string | null;
  ui: UIState;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "tr", theme: "crimson", style: "elegant", elegantTint: "moon", fx: "high", searchEngine: "google", homepage: "newtab", defaultMode: "auto", defaultEngine: "auto",
  saveHistory: true, restoreTabs: true, lowPower: false, memorySaver: true, suspendAfterMin: 20, askDownloadLocation: false,
  httpsWarning: true, autoLearning: true, showClock: true, adblock: true, adblockAllow: [], adblockRules: [], darkSites: [], siteZoom: {}, bookmarksBar: true, whatsNewSeen: "",
  httpsUpgrade: true, block3pCookies: true, gpc: true, clearOnExit: false,
};

export const DEFAULT_TILES: Tile[] = [
  { id: "t-google", title: "Google", url: "https://www.google.com/" },
  { id: "t-youtube", title: "YouTube", url: "https://www.youtube.com/" },
  { id: "t-wikipedia", title: "Wikipedia", url: "https://www.wikipedia.org/" },
  { id: "t-github", title: "GitHub", url: "https://github.com/" },
  { id: "t-reddit", title: "Reddit", url: "https://www.reddit.com/" },
  { id: "t-ddg", title: "DuckDuckGo", url: "https://duckduckgo.com/" },
];

export const GROUP_COLORS = ["#8b5cf6", "#00d4ff", "#ff0080", "#22c55e", "#f59e0b", "#ef4444", "#94a3b8"];

let counter = 0;
export const uid = (p = "id") => `${p}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

// ---------------- persistence ----------------
const KEYS = { settings: "nx.settings", bookmarks: "nx.bookmarks", history: "nx.history", tiles: "nx.tiles", downloads: "nx.downloads", hostProfiles: "nx.hostProfiles", permissions: "nx.permissions", session: "nx.session", closed: "nx.closed", groups: "nx.groups" } as const;
function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

export function newTab(partial: Partial<Tab> = {}, settings: Settings = DEFAULT_SETTINGS): Tab {
  return {
    id: uid("tab"), url: null, title: "New Tab", favicon: null, mode: settings.defaultMode, effectiveMode: null, modeReason: "",
    engine: settings.defaultEngine, incognito: false, pinned: false, groupId: null, status: { loading: false },
    history: { entries: [], index: -1 }, navNonce: 0, navKind: "push", zoom: 1, timing: null, lastActive: Date.now(),
    suspended: false, autoEscalated: false, createdAt: Date.now(), ...partial,
  };
}

function initialState(): State {
  const settings = { ...DEFAULT_SETTINGS, ...load<Partial<Settings>>(KEYS.settings, {}) };
  // Earlier versions saved "futuristic" as a default, not as a choice: show the elegant default until one is made.
  if (!settings.styleChosen) settings.style = DEFAULT_SETTINGS.style;
  if (!settings.themeChosen) settings.theme = DEFAULT_SETTINGS.theme;
  let tabs: Tab[] = [];
  if (settings.restoreTabs) {
    const saved = load<Array<Pick<Tab, "url" | "title" | "favicon" | "mode" | "engine" | "pinned" | "groupId" | "history" | "zoom">>>(KEYS.session, []);
    tabs = saved.map((t) => newTab({ ...t, suspended: !!t.url, status: { loading: false } }, settings));
  }
  if (!tabs.length) tabs = [newTab({}, settings)];
  return {
    tabs, activeId: tabs[0].id, groups: load(KEYS.groups, []), closed: load(KEYS.closed, []), settings,
    bookmarks: load(KEYS.bookmarks, []), history: load(KEYS.history, []), tiles: load(KEYS.tiles, DEFAULT_TILES),
    downloads: load<DownloadItem[]>(KEYS.downloads, []).map((d) => (d.state === "active" || d.state === "remote-progress" ? { ...d, state: "failed", error: "Interrupted (page was closed)" } : d)),
    hostProfiles: load(KEYS.hostProfiles, {}), permissions: load(KEYS.permissions, {}), boot: null, incognitoCap: null,
    ui: { sidebar: null, findOpen: false, findQuery: "", findResult: null, omniboxFocus: 0, tabSearchOpen: false, mobileTabsOpen: false, toast: null, permissionPrompt: null, dialog: null, fullscreen: false, game: null, settingsCat: null },
  };
}

// ---------------- store core ----------------
let state: State = initialState();
const listeners = new Set<() => void>();
let persistTimer: number | undefined;
let lastPersisted: Partial<Record<keyof State, unknown>> = {};

export function getState() { return state; }
export function setState(fn: (s: State) => State) {
  const next = fn(state);
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(persist, 400);
}
export function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }
function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is((a as any)[k], (b as any)[k]));
}
/** Selector hook. Results that are shallow-equal to the previous one are reused,
 *  so selectors may derive arrays/objects without causing render loops. */
export function useStore<T>(selector: (s: State) => T): T {
  const last = useRef<{ v: T } | null>(null);
  const get = () => {
    const v = selector(state);
    if (last.current && shallowEqual(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  };
  return useSyncExternalStore(subscribe, get, get);
}

let persistOff = false;
function persist() {
  if (persistOff) return;
  const s = state;
  const changed = <K extends keyof State>(k: K) => lastPersisted[k] !== s[k];
  if (changed("settings")) save(KEYS.settings, s.settings);
  if (changed("bookmarks")) save(KEYS.bookmarks, s.bookmarks);
  if (changed("history")) save(KEYS.history, s.history);
  if (changed("tiles")) save(KEYS.tiles, s.tiles);
  if (changed("hostProfiles")) save(KEYS.hostProfiles, s.hostProfiles);
  if (changed("permissions")) save(KEYS.permissions, s.permissions);
  if (changed("groups")) save(KEYS.groups, s.groups);
  if (changed("closed")) save(KEYS.closed, s.closed);
  if (changed("downloads")) save(KEYS.downloads, s.downloads.filter((d) => !d.incognito).slice(0, 200));
  if (changed("tabs")) {
    // Incognito tabs are never written to disk.
    save(KEYS.session, s.tabs.filter((t) => !t.incognito).map((t) => ({ url: t.url, title: t.title, favicon: t.favicon, mode: t.mode, engine: t.engine, pinned: t.pinned, groupId: t.groupId, history: t.history, zoom: t.zoom })));
  }
  lastPersisted = { ...s };
}
window.addEventListener("pagehide", persist);

/** "Delete everything": nothing in memory may be written back before the page reloads. */
export function clearPersistedUserData() {
  persistOff = true;
  window.clearTimeout(persistTimer);
  for (const k of Object.values(KEYS)) localStorage.removeItem(k);
}

// ---------------- helpers ----------------
export function updateTab(id: string, patch: Partial<Tab> | ((t: Tab) => Partial<Tab>)) {
  setState((s) => {
    const i = s.tabs.findIndex((t) => t.id === id);
    if (i < 0) return s;
    const t = s.tabs[i];
    const p = typeof patch === "function" ? patch(t) : patch;
    const tabs = s.tabs.slice();
    tabs[i] = { ...t, ...p };
    return { ...s, tabs };
  });
}
export function patchUI(patch: Partial<UIState>) { setState((s) => ({ ...s, ui: { ...s.ui, ...patch } })); }
export function patchSettings(patch: Partial<Settings>) { setState((s) => ({ ...s, settings: { ...s.settings, ...patch } })); }
export function activeTab(s: State = state): Tab { return s.tabs.find((t) => t.id === s.activeId) ?? s.tabs[0]; }

let toastId = 0;
export function toast(text: string, kind: "info" | "warn" | "error" = "info") {
  const id = ++toastId;
  patchUI({ toast: { id, text, kind } });
  window.setTimeout(() => { if (state.ui.toast?.id === id) patchUI({ toast: null }); }, 4200);
}
