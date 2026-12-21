import { printPage, toggleReader } from "./pagetools.ts";
import { getState, patchSettings, patchUI, activeTab, updateTab } from "./store.ts";
import { openTab, closeTab, reopenClosed, reload, goBack, goForward, cycleTab, toggleBookmark, viewFor, activate } from "./actions.ts";

export interface KeyLike { key: string; ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean }

export function setZoom(delta: number | "reset") {
  const t = activeTab();
  const steps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  let z = 1;
  if (delta !== "reset") {
    const i = steps.findIndex((s) => s >= t.zoom - 0.001);
    z = steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? 5 : i) + delta))];
  }
  updateTab(t.id, { zoom: z });
  viewFor(t.id)?.zoom(z);
  const host = siteKey(t.url);
  if (host) {
    const all = { ...(getState().settings.siteZoom ?? {}) };
    if (z === 1) delete all[host]; else all[host] = z;
    patchSettings({ siteZoom: all });
  }
}

function siteKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

/** The zoom a site was last set to (1 when never changed). */
export function zoomForSite(url: string | null | undefined): number {
  const h = siteKey(url);
  return (h && getState().settings.siteZoom?.[h]) || 1;
}

export function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}

/** Returns true if the key combination was a NEBULA X browser shortcut. */
export function dispatchShortcut(k: KeyLike): boolean {
  const mod = !!(k.ctrl || k.meta);
  const key = k.key.toLowerCase();
  const t = activeTab();
  if (mod && k.shift && key === "t") { reopenClosed(); return true; }
  if (mod && k.shift && key === "n") { void openTab({ incognito: true }); return true; }
  if (mod && k.shift && key === "b") { patchSettings({ bookmarksBar: !getState().settings.bookmarksBar }); return true; }
  if (mod && k.shift && key === "a") { patchUI({ tabSearchOpen: true }); return true; }
  if (mod && key === "t") { void openTab(); return true; }
  if (mod && key === "w") { closeTab(t.id); return true; }
  if (mod && key === "l") { patchUI({ omniboxFocus: Date.now() }); return true; }
  if (mod && key === "f") { patchUI({ findOpen: true }); return true; }
  if ((mod && key === "r") || key === "f5") { reload(t.id); return true; }
  if (mod && key === "d") { toggleBookmark(t); return true; }
  if (mod && key === "h") { patchUI({ sidebar: getState().ui.sidebar === "history" ? null : "history" }); return true; }
  if (mod && key === "j") { patchUI({ sidebar: getState().ui.sidebar === "downloads" ? null : "downloads" }); return true; }
  if (mod && key === "tab") { cycleTab(k.shift ? -1 : 1); return true; }
  if (mod && !k.shift && /^[1-9]$/.test(key)) {
    // Ctrl+1…8 jump to that tab, Ctrl+9 to the last one, as in other browsers.
    const tabs = getState().tabs;
    const target = key === "9" ? tabs[tabs.length - 1] : tabs[Number(key) - 1];
    if (target) activate(target.id);
    return true;
  }
  if (mod && (key === "=" || key === "+")) { setZoom(1); return true; }
  if (mod && key === "-") { setZoom(-1); return true; }
  if (mod && key === "0") { setZoom("reset"); return true; }
  if (k.alt && key === "arrowleft") { goBack(t.id); return true; }
  if (k.alt && key === "arrowright") { goForward(t.id); return true; }
  if (key === "f11") { toggleFullscreen(); return true; }
  if (mod && key === "p") { printPage(t); return true; }
  if (key === "f9") { toggleReader(t); return true; }
  return false;
}

export function installGlobalShortcuts() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const onKey = (e: KeyboardEvent) => {
    // In text fields Alt+arrows move by word, and on a Mac Ctrl+letters are editing keys (Ctrl+H, Ctrl+D, …).
    const t = e.target as HTMLElement | null;
    const editable = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (editable && (e.altKey || (mac && e.ctrlKey && !e.metaKey))) return;
    if (dispatchShortcut({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
