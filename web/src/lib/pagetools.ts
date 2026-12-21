import { viewFor } from "./actions.ts";
import { tr } from "./i18n.ts";
import { activeTab, getState, patchSettings, toast, updateTab, type Tab } from "./store.ts";

function siteOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

/** Whether a page's site is set to dark colours. */
export function darkFor(url: string | null | undefined): boolean {
  const h = siteOf(url);
  return !!h && getState().settings.darkSites.includes(h);
}

/** Page tools work in Fast mode, where NEBULA X's runtime runs inside the page. */
export function pageToolsAvailable(tab: Tab): boolean {
  return !!tab.url && !!viewFor(tab.id)?.reader;
}

function unavailable(): boolean {
  if (pageToolsAvailable(activeTab())) return false;
  toast(tr("This works in Fast mode"), "warn");
  return true;
}

export function toggleReader(tab: Tab = activeTab()) {
  if (unavailable()) return;
  viewFor(tab.id)?.reader?.();
}

export function printPage(tab: Tab = activeTab()) {
  if (unavailable()) return;
  viewFor(tab.id)?.print?.();
}

export function toggleDarkSite(tab: Tab = activeTab()) {
  if (unavailable()) return;
  const h = siteOf(tab.url);
  if (!h) return;
  const list = getState().settings.darkSites;
  const on = !list.includes(h);
  patchSettings({ darkSites: on ? [...list, h] : list.filter((x) => x !== h) });
  viewFor(tab.id)?.dark?.(on);
  toast(on ? tr("Dark colours on for {host}", { host: h }) : tr("Dark colours off for {host}", { host: h }));
}

/** Mutes or unmutes a tab's sound (Fast mode pages). */
export function toggleMute(tab: Tab) {
  const on = !tab.muted;
  updateTab(tab.id, { muted: on });
  viewFor(tab.id)?.mute?.(on);
}

/** Element picker: the next click in the page hides that element on this site from now on. */
export function pickElement(tab: Tab = activeTab()) {
  if (unavailable()) return;
  viewFor(tab.id)?.pick?.();
}
