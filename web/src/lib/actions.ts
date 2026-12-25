import { api } from "./api.ts";
import { resolveMode, recordOutcome } from "./auto.ts";
import { parseInput, hostOf } from "./omnibox.ts";
import {
  getState, setState, updateTab, patchUI, newTab, uid, toast, activeTab, GROUP_COLORS,
  type Tab, type EffectiveMode, type ProxyMode, type EngineChoice, type HistoryEntry,
} from "./store.ts";
import { tr } from "./i18n.ts";
import { IS_NATIVE } from "./native.ts";

// ---------------- view command bus ----------------
export interface ViewHandle {
  back?(): void; forward?(): void; reload(): void; stop(): void;
  find(q: string, step: number): void; findClear(): void; zoom(f: number): void;
  print?(): void; reader?(): void; dark?(on: boolean): void; mute?(on: boolean): void; pick?(): void;
}
const views = new Map<string, ViewHandle>();
export function registerView(tabId: string, h: ViewHandle) { views.set(tabId, h); return () => { if (views.get(tabId) === h) views.delete(tabId); }; }
export const viewFor = (tabId: string) => views.get(tabId);

// ---------------- proxy URL helpers ----------------
export function capFor(tab: Pick<Tab, "incognito">): string | null {
  const s = getState();
  return tab.incognito ? s.incognitoCap : s.boot?.cap ?? null;
}
export function fastProxyUrl(cap: string, url: string): string {
  const u = new URL(url);
  const origin = getState().boot?.contentOrigin ?? "";
  return `${origin}/fp/${cap}/${u.protocol.slice(0, -1)}/${u.host}${u.pathname}${u.search}${u.hash}`;
}
export function downloadProxyUrl(cap: string, url: string): string {
  return fastProxyUrl(cap, url).replace("/fp/", "/fd/");
}

// ---------------- tabs ----------------
let incognitoPending: Promise<void> | null = null;
/** One incognito context at a time, even when two incognito tabs are asked for at once. */
function ensureIncognitoCap(): Promise<void> {
  if (getState().incognitoCap) return Promise.resolve();
  incognitoPending ??= api.incognito()
    .then(({ cap }) => { setState((s) => ({ ...s, incognitoCap: cap })); })
    .finally(() => { incognitoPending = null; });
  return incognitoPending;
}

/**
 * The server forgot this tab's browsing context (e.g. it restarted). Fetch a
 * fresh one and reopen the same address once. Throttled per tab so a server
 * that keeps forgetting cannot cause a reload loop.
 */
const lastRecovery = new Map<string, number>();
export async function recoverExpiredContext(tabId: string): Promise<boolean> {
  const now = Date.now();
  if (now - (lastRecovery.get(tabId) ?? 0) < 30_000) return false;
  lastRecovery.set(tabId, now);
  const tab = getState().tabs.find((t) => t.id === tabId);
  if (!tab?.url) return false;
  try {
    if (tab.incognito) {
      const { cap } = await api.incognito();
      setState((s) => ({ ...s, incognitoCap: cap }));
    } else {
      const boot = await api.bootstrap();
      setState((s) => ({ ...s, boot }));
    }
  } catch { return false; }
  navigate(tabId, tab.url, { keepHistory: true, reason: "context-renewed" });
  return true;
}

export async function openTab(opts: { url?: string | null; incognito?: boolean; background?: boolean; mode?: ProxyMode; engine?: EngineChoice; afterId?: string; adopt?: string } = {}) {
  if (opts.incognito) {
    try { await ensureIncognitoCap(); } catch { toast(tr("Could not create an incognito context on the server"), "error"); return null; }
  }
  const s = getState();
  const tab = newTab({ incognito: !!opts.incognito, mode: opts.mode ?? s.settings.defaultMode, engine: opts.engine ?? s.settings.defaultEngine, title: opts.incognito ? "Incognito Tab" : "New Tab", ...(IS_NATIVE && opts.adopt ? { nativeAdopt: opts.adopt } : {}) }, s.settings);
  setState((st) => {
    const tabs = st.tabs.slice();
    const anchor = tabs.findIndex((t) => t.id === (opts.afterId ?? st.activeId));
    let at = anchor >= 0 ? anchor + 1 : tabs.length;
    while (at < tabs.length && tabs[at].pinned) at++;
    tabs.splice(at, 0, tab);
    return { ...st, tabs, activeId: opts.background ? st.activeId : tab.id };
  });
  if (opts.url) navigate(tab.id, opts.url);
  else if (!opts.background) patchUI({ omniboxFocus: Date.now() });
  return tab.id;
}

export function activate(id: string) {
  setState((s) => ({
    ...s, activeId: id,
    tabs: s.tabs.map((t) => {
      if (t.id !== id) return t;
      const woke: Partial<Tab> = { lastActive: Date.now(), suspended: false };
      // restored / suspended tab: (re)load it with a freshly resolved mode
      if (t.url && (t.suspended || !t.effectiveMode)) {
        const r = t.effectiveMode ? { mode: t.effectiveMode, reason: t.modeReason } : resolveMode(t.mode, t.url, t.incognito);
        Object.assign(woke, { effectiveMode: r.mode, modeReason: r.reason, status: { loading: true, error: null }, timing: { navStart: performance.now() } });
      }
      return { ...t, ...woke };
    }),
  }));
}

export function closeTab(id: string) {
  const s = getState();
  const idx = s.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = s.tabs[idx];
  const remaining = s.tabs.filter((t) => t.id !== id);
  const closed = tab.incognito || !tab.url ? s.closed : [{ url: tab.url, title: tab.title, mode: tab.mode, engine: tab.engine, history: tab.history, closedAt: Date.now() }, ...s.closed].slice(0, 25);
  if (!remaining.length) remaining.push(newTab({}, s.settings));
  let activeId = s.activeId;
  if (activeId === id) {
    const neighbor = s.tabs[idx + 1] ?? s.tabs[idx - 1];
    activeId = neighbor && neighbor.id !== id ? neighbor.id : remaining[0].id;
  }
  setState((st) => ({ ...st, tabs: remaining, activeId, closed }));
  // Last incognito tab closed: destroy the incognito context (cookies) on the server.
  if (tab.incognito && !remaining.some((t) => t.incognito) && s.incognitoCap) {
    const cap = s.incognitoCap;
    setState((st) => ({ ...st, incognitoCap: null }));
    api.dropContext(cap).catch(() => {});
  }
}

export function closeOtherTabs(id: string) { for (const t of getState().tabs) if (t.id !== id && !t.pinned) closeTab(t.id); }
export function closeTabsToRight(id: string) {
  const tabs = getState().tabs;
  const i = tabs.findIndex((t) => t.id === id);
  for (const t of tabs.slice(i + 1)) if (!t.pinned) closeTab(t.id);
}

export function reopenClosed() {
  const s = getState();
  const [last, ...rest] = s.closed;
  if (!last) { toast(tr("No recently closed tabs")); return; }
  setState((st) => ({ ...st, closed: rest }));
  void openTab({ mode: last.mode, engine: last.engine }).then((id) => {
    if (!id) return;
    updateTab(id, { history: last.history });
    if (last.url) navigate(id, last.url, { keepHistory: true });
  });
}

export function duplicateTab(id: string) {
  const t = getState().tabs.find((x) => x.id === id);
  if (!t) return;
  void openTab({ incognito: t.incognito, mode: t.mode, engine: t.engine, afterId: id }).then((nid) => {
    if (!nid) return;
    updateTab(nid, { history: t.history, zoom: t.zoom, groupId: t.groupId });
    if (t.url) navigate(nid, t.url, { keepHistory: true });
  });
}

export function togglePin(id: string) {
  setState((s) => {
    const tabs = s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned, groupId: null } : t));
    tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    return { ...s, tabs };
  });
}

export function moveTab(id: string, toIndex: number) {
  setState((s) => {
    const tabs = s.tabs.slice();
    const from = tabs.findIndex((t) => t.id === id);
    if (from < 0) return s;
    const [t] = tabs.splice(from, 1);
    const pinnedCount = tabs.filter((x) => x.pinned).length;
    const idx = t.pinned ? Math.min(toIndex, pinnedCount) : Math.max(pinnedCount, Math.min(toIndex, tabs.length));
    tabs.splice(idx, 0, t);
    return { ...s, tabs };
  });
}

export function cycleTab(dir: 1 | -1) {
  const s = getState();
  const i = s.tabs.findIndex((t) => t.id === s.activeId);
  activate(s.tabs[(i + dir + s.tabs.length) % s.tabs.length].id);
}

// ---------------- groups ----------------
export function createGroup(tabIds: string[], name = "Group") {
  const g = { id: uid("grp"), name, color: GROUP_COLORS[getState().groups.length % GROUP_COLORS.length], collapsed: false };
  setState((s) => ({ ...s, groups: [...s.groups, g], tabs: s.tabs.map((t) => (tabIds.includes(t.id) && !t.pinned ? { ...t, groupId: g.id } : t)) }));
  return g.id;
}
export function setTabGroup(tabId: string, groupId: string | null) { updateTab(tabId, { groupId }); pruneGroups(); }
export function updateGroup(id: string, patch: Partial<{ name: string; color: string; collapsed: boolean }>) {
  setState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));
}
export function ungroup(id: string) {
  setState((s) => ({ ...s, groups: s.groups.filter((g) => g.id !== id), tabs: s.tabs.map((t) => (t.groupId === id ? { ...t, groupId: null } : t)) }));
}
function pruneGroups() {
  setState((s) => {
    const used = new Set(s.tabs.map((t) => t.groupId));
    const groups = s.groups.filter((g) => used.has(g.id));
    return groups.length === s.groups.length ? s : { ...s, groups };
  });
}

// ---------------- navigation ----------------
export function navigate(tabId: string, input: string, opts: { mode?: EffectiveMode; keepHistory?: boolean; reason?: string } = {}) {
  const s = getState();
  const tab = s.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const parsed = parseInput(input, s.settings.searchEngine);
  if (!parsed) return;
  const url = parsed.url;
  const { mode, reason } = opts.mode ? { mode: opts.mode, reason: opts.reason ?? tr("switched") } : resolveMode(tab.mode, url, tab.incognito);
  updateTab(tabId, (t) => {
    // Reloading the same entry in another mode keeps the whole history and the position in it (forward pages too).
    const keep = !!opts.keepHistory && t.history.entries[t.history.index] === url;
    const entries = keep ? t.history.entries : [...t.history.entries.slice(0, t.history.index + 1), url];
    const at = keep ? t.history.index : entries.length - 1;
    const drop = Math.max(0, entries.length - 100);
    return {
      url, effectiveMode: mode, modeReason: reason, title: hostOf(url) || url, favicon: null,
      status: { loading: true, error: null, cls: undefined, challenge: false, notice: null },
      history: { entries: entries.slice(drop), index: Math.max(0, at - drop) },
      navNonce: t.navNonce + 1, navKind: "push", timing: { navStart: performance.now() }, suspended: false,
      autoEscalated: opts.mode ? t.autoEscalated : false, pendingNav: true,
    };
  });
  if (parsed.kind === "search" && !tab.incognito && s.settings.saveHistory) addHistory({ url, title: `${parsed.query} — search`, favicon: null });
}

function historyStep(tabId: string, delta: number) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  // The apps' pages keep their own history (with the page's own in-page steps): ask the page to step.
  if (IS_NATIVE && t.url && viewFor(tabId) && (delta < 0 ? t.canBack : t.canFwd)) { (delta < 0 ? viewFor(tabId)?.back : viewFor(tabId)?.forward)?.(); return; }
  if (t.effectiveMode === "remote") { (delta < 0 ? viewFor(tabId)?.back : viewFor(tabId)?.forward)?.(); return; }
  // On the New Tab page after "Home", Back returns to the page that was open, not the one before it.
  const index = !t.url && delta < 0 ? t.history.index : t.history.index + delta;
  const url = t.history.entries[index];
  if (!url) return;
  const { mode, reason } = resolveMode(t.mode, url, t.incognito);
  updateTab(tabId, { url, effectiveMode: mode, modeReason: reason, history: { ...t.history, index }, navNonce: t.navNonce + 1, navKind: "history", status: { loading: true, error: null }, timing: { navStart: performance.now() }, pendingNav: true });
}
export const goBack = (tabId: string) => historyStep(tabId, -1);
export const goForward = (tabId: string) => historyStep(tabId, 1);

export function reload(tabId: string) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t?.url) return;
  const v = viewFor(tabId);
  updateTab(tabId, { status: { ...t.status, loading: true, error: null }, timing: { navStart: performance.now() } });
  if (v) v.reload();
  else updateTab(tabId, { navNonce: t.navNonce + 1, navKind: "reload" });
}
export function stop(tabId: string) {
  viewFor(tabId)?.stop();
  updateTab(tabId, (t) => ({ status: { ...t.status, loading: false } }));
}
export function goHome(tabId: string) {
  const home = getState().settings.homepage;
  if (home && home !== "newtab") navigate(tabId, home);
  else updateTab(tabId, (t) => ({ url: null, title: t.incognito ? "Incognito Tab" : "New Tab", favicon: null, effectiveMode: null, status: { loading: false }, history: { entries: [...t.history.entries.slice(0, t.history.index + 1)], index: t.history.index } }));
}

export function setTabMode(tabId: string, mode: ProxyMode) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  updateTab(tabId, { mode });
  if (t.url) navigate(tabId, t.url, { keepHistory: true });
}
export function setTabEngine(tabId: string, engine: EngineChoice) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  updateTab(tabId, { engine });
  if (t.url && t.effectiveMode === "remote") navigate(tabId, t.url, { keepHistory: true, mode: "remote", reason: tr("engine changed to {engine}", { engine }) });
}

/** Called by views when the page reports where it actually is. */
export function onPageNav(tabId: string, info: { url: string; title?: string; favicon?: string | null }) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  const cur = t.history.entries[t.history.index];
  let history = t.history;
  if (t.pendingNav) {
    // first report after we navigated: replace (covers redirects) instead of pushing
    const entries = t.history.entries.slice();
    entries[t.history.index] = info.url;
    history = { entries, index: t.history.index };
  } else if (info.url !== cur) {
    const entries = [...t.history.entries.slice(0, t.history.index + 1), info.url].slice(-100);
    history = { entries, index: entries.length - 1 };
  }
  updateTab(tabId, {
    url: info.url, title: info.title || t.title, favicon: info.favicon !== undefined ? info.favicon : t.favicon, history, pendingNav: false,
  });
  if (!t.incognito && getState().settings.saveHistory) addHistory({ url: info.url, title: info.title || hostOf(info.url), favicon: info.favicon ?? null });
}

export function onPageLoaded(tabId: string, ok: boolean, timing?: { ttfb?: number; dcl?: number; load?: number }) {
  const t = getState().tabs.find((x) => x.id === tabId);
  if (!t) return;
  const measured = t.timing?.navStart ? Math.round(performance.now() - t.timing.navStart) : null;
  updateTab(tabId, { status: { ...t.status, loading: false }, timing: { ...t.timing, ...timing, measuredLoadMs: measured ?? t.timing?.measuredLoadMs } });
  if (t.url && t.effectiveMode) recordOutcome(t.url, t.effectiveMode, ok, timing?.load ?? measured, t.incognito);
}

// ---------------- history / bookmarks / tiles ----------------
export function addHistory(e: { url: string; title: string; favicon: string | null }) {
  setState((s) => {
    const i = s.history.findIndex((h) => h.url === e.url);
    let history: HistoryEntry[];
    if (i >= 0) {
      const h = s.history[i];
      history = [{ ...h, title: e.title || h.title, favicon: e.favicon ?? h.favicon, visits: h.visits + 1, lastVisit: Date.now() }, ...s.history.slice(0, i), ...s.history.slice(i + 1)];
    } else history = [{ ...e, visits: 1, lastVisit: Date.now() }, ...s.history].slice(0, 3000);
    return { ...s, history };
  });
}
export function removeHistory(url: string) { setState((s) => ({ ...s, history: s.history.filter((h) => h.url !== url) })); }
export function clearHistory(sinceMs?: number) {
  setState((s) => ({ ...s, history: sinceMs ? s.history.filter((h) => h.lastVisit < Date.now() - sinceMs) : [] }));
}

export function isBookmarked(url: string | null) { return !!url && getState().bookmarks.some((b) => b.url === url); }
export function toggleBookmark(tab: Tab) {
  if (!tab.url) return;
  if (isBookmarked(tab.url)) {
    setState((s) => ({ ...s, bookmarks: s.bookmarks.filter((b) => b.url !== tab.url) }));
    toast(tr("Bookmark removed"));
  } else {
    setState((s) => ({ ...s, bookmarks: [{ id: uid("bm"), url: tab.url!, title: tab.title, favicon: tab.favicon, folder: "Bookmarks", createdAt: Date.now() }, ...s.bookmarks] }));
    toast(tr("Bookmarked"));
  }
}
export function removeBookmark(id: string) { setState((s) => ({ ...s, bookmarks: s.bookmarks.filter((b) => b.id !== id) })); }
export function updateBookmark(id: string, patch: { title?: string; url?: string; folder?: string }) {
  setState((s) => ({ ...s, bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
}

export function addTile(title: string, url: string) {
  const p = parseInput(url, "google");
  if (!p || p.kind !== "url") { toast(tr("Enter a valid web address"), "warn"); return; }
  setState((s) => ({ ...s, tiles: [...s.tiles, { id: uid("tile"), title: title || hostOf(p.url), url: p.url }].slice(0, 24) }));
}
export function removeTile(id: string) { setState((s) => ({ ...s, tiles: s.tiles.filter((t) => t.id !== id) })); }

export const current = () => activeTab();
