import { useSyncExternalStore } from "react";

/**
 * "Install NEBULA X": the browser's own install prompt (Chrome, Edge, Samsung Internet, Chrome on
 * Android) when it offers one; otherwise the steps for that browser. Nothing is downloaded from
 * elsewhere: the installed app is this same site in its own window.
 */
type PromptEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: PromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as PromptEvent; emit(); });
  window.addEventListener("appinstalled", () => { deferred = null; installed = true; emit(); });
}

export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
    || /; wv\)/.test(navigator.userAgent); // installed PWA, iOS home screen, or the Android app
}

export type InstallKind = "prompt" | "ios" | "safari" | "firefox" | "other";
export function installKind(): InstallKind {
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua)) return "safari";
  return "other";
}

/** Shows the browser's install prompt. Returns false when the browser offers none (show the steps instead). */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null; emit();
  await e.prompt();
  const { outcome } = await e.userChoice.catch(() => ({ outcome: "dismissed" as const }));
  if (outcome === "accepted") { installed = true; emit(); }
  return true;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
/** Whether to offer the install button: not when already running as an installed app. */
export function useInstallable(): boolean {
  return useSyncExternalStore(subscribe, () => !installed && !isStandalone());
}
