import { printPage, toggleReader } from "./pagetools.ts";
import { getState, patchUI, activeTab, updateTab } from "./store.ts";
import { openTab, closeTab, reopenClosed, reload, goBack, goForward, cycleTab, toggleBookmark, viewFor } from "./actions.ts";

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
  const onKey = (e: KeyboardEvent) => {
    if (dispatchShortcut({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
