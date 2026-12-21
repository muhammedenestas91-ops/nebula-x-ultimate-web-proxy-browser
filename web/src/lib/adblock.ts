import { useEffect, useState } from "react";
import { api, type AdblockStatus } from "./api.ts";
import { activeTab, getState, patchSettings, subscribe } from "./store.ts";

export interface AdblockInfo { status: AdblockStatus; stats: { total: number; byHost: Record<string, number> } }

let info: AdblockInfo | null = null;
const listeners = new Set<(i: AdblockInfo | null) => void>();
let timer = 0;
let users = 0;

let lastPoll = 0;

async function poll(force = false) {
  const s = getState();
  if (document.hidden || !s.boot?.cap || !s.settings.adblock) return;
  // Only while a page is open (or the privacy center shows the totals), and not more than once every 5 s when idle.
  const t = activeTab(s);
  const busy = !!t.url && !!t.status.loading;
  if (!force && !t.url && s.ui.sidebar !== "privacy") return;
  if (!force && !busy && Date.now() - lastPoll < 5000) return;
  lastPoll = Date.now();
  try {
    info = await api.adblockInfo();
    listeners.forEach((l) => l(info));
  } catch { /* offline or signed out: keep the last numbers */ }
}

/** Blocker status and counters, refreshed every few seconds while something on screen shows them. */
export function useAdblockInfo(): AdblockInfo | null {
  const [v, setV] = useState(info);
  useEffect(() => {
    listeners.add(setV);
    if (users++ === 0) { void poll(true); timer = window.setInterval(() => void poll(), 2000); }
    return () => { listeners.delete(setV); if (--users === 0) window.clearInterval(timer); };
  }, []);
  return v;
}

export function refreshAdblockInfo() { void poll(true); }

/** Sends the switch and the allowed sites to the server now and whenever they change (and after a restart). */
export function startAdblockSync() {
  let last = "";
  const push = () => {
    const s = getState();
    if (!s.boot?.cap) return;
    const key = JSON.stringify([s.settings.adblock, s.settings.adblockAllow, s.settings.adblockRules, s.boot.cap]);
    if (key === last) return;
    last = key;
    void api.adblock(s.settings.adblock, s.settings.adblockAllow, s.settings.adblockRules ?? []).then(() => refreshAdblockInfo(), () => { last = ""; });
  };
  push();
  const un = subscribe(push);
  return () => { un(); };
}

export function hostOfUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

export function isAllowed(host: string | null): boolean {
  if (!host) return false;
  return getState().settings.adblockAllow.some((h) => host === h || host.endsWith("." + h));
}

/** Turns the blocker off (or back on) for one site. */
export function toggleSite(host: string) {
  const allow = getState().settings.adblockAllow;
  patchSettings({ adblockAllow: allow.includes(host) ? allow.filter((h) => h !== host) : [...allow, host] });
}

/** Blocked count for a page's site, from the counters (keyed by the page's host name). */
export function countFor(i: AdblockInfo | null, url: string | null | undefined): number {
  if (!i || !url) return 0;
  let h: string;
  try { h = new URL(url).hostname; } catch { return 0; }
  return i.stats.byHost[h] ?? 0;
}

/** Adds a rule of the user's own (the element picker uses `site##selector`). */
export function addOwnRule(rule: string) {
  const rules = getState().settings.adblockRules ?? [];
  if (!rules.includes(rule)) patchSettings({ adblockRules: [...rules, rule] });
}
