/**
 * Bridge to the native NEBULA X browser apps (Windows / Linux desktop and Android).
 *
 * The website build runs every page through the proxy. The native builds show the same interface, but pages open
 * directly in the platform's own browser engine (Chromium through Electron on the desktop, the system WebView on
 * Android): the app places the real page under the interface where the page area is, and the ad blocker, downloads,
 * permissions and the rest run natively. This module is the only place that talks to the app.
 *
 * Desktop: the preload script exposes `window.nxNative` (invoke + events).
 * Android: the app exposes `NxAndroid.postMessage(json)` and answers through `window.__nxNativeRecv(message)`.
 */

declare const __NX_NATIVE__: boolean;

/** True only in the interface bundled into the native apps (`vite build --mode native`). */
export const IS_NATIVE: boolean = typeof __NX_NATIVE__ !== "undefined" && __NX_NATIVE__;

export type NativePlatform = "electron" | "android";

export interface NativeEvent { type: string; [k: string]: unknown }

interface Transport {
  platform: NativePlatform;
  invoke(cmd: string, args?: unknown): Promise<unknown>;
  on(cb: (e: NativeEvent) => void): void;
}

interface AndroidHost { postMessage(json: string): void }

function androidTransport(host: AndroidHost): Transport {
  let seq = 0;
  const waiting = new Map<number, { ok(v: unknown): void; fail(e: Error): void }>();
  const handlers: Array<(e: NativeEvent) => void> = [];
  (window as unknown as { __nxNativeRecv: (m: unknown) => void }).__nxNativeRecv = (m) => {
    const msg = (typeof m === "string" ? JSON.parse(m) : m) as { id?: number; result?: unknown; error?: string; event?: NativeEvent };
    if (typeof msg.id === "number") {
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      if (msg.error) w.fail(new Error(msg.error)); else w.ok(msg.result);
    } else if (msg.event) for (const h of handlers) h(msg.event);
  };
  return {
    platform: "android",
    invoke(cmd, args) {
      const id = ++seq;
      return new Promise((ok, fail) => {
        waiting.set(id, { ok, fail });
        host.postMessage(JSON.stringify({ id, cmd, args: args ?? null }));
      });
    },
    on(cb) { handlers.push(cb); },
  };
}

function findTransport(): Transport | null {
  if (!IS_NATIVE) return null;
  const w = window as unknown as { nxNative?: Transport; NxAndroid?: AndroidHost };
  if (w.nxNative) return w.nxNative;
  if (w.NxAndroid) return androidTransport(w.NxAndroid);
  return null;
}

const transport = findTransport();
const listeners = new Map<string, Set<(e: NativeEvent) => void>>();
transport?.on((e) => {
  for (const l of listeners.get(e.type) ?? []) l(e);
  for (const l of listeners.get("*") ?? []) l(e);
});

export const native = {
  available: !!transport,
  platform: (transport?.platform ?? "electron") as NativePlatform,
  /** Sends a command to the app. Rejects when the app is not there (e.g. the bundle opened in a normal browser). */
  call<T = unknown>(cmd: string, args?: unknown): Promise<T> {
    if (!transport) return Promise.reject(new Error("native app not available"));
    return transport.invoke(cmd, args) as Promise<T>;
  },
  /** Fire-and-forget form of call(): errors are ignored. */
  send(cmd: string, args?: unknown): void {
    if (transport) transport.invoke(cmd, args).catch(() => { /* the tab may be gone already */ });
  },
  on(type: string, cb: (e: NativeEvent) => void): () => void {
    let set = listeners.get(type);
    if (!set) listeners.set(type, (set = new Set()));
    set.add(cb);
    return () => { set!.delete(cb); };
  },
};

export interface NativeAppInfo {
  platform: NativePlatform; version: string; engine: string; os: string;
  /** Desktop: whether NEBULA X is the system's default browser (null when it cannot be told). */
  defaultBrowser?: boolean | null;
  /** Desktop: width of the window buttons drawn over the right end of the tab strip. */
  windowControlsWidth?: number;
  /** Folder downloads are saved to. */
  downloadsDir?: string;
}

export interface NativeMetrics {
  at: number;
  processes: { type: string; cpuPercent: number; memoryBytes: number }[];
  memoryBytes: number;
  cpuPercent: number;
  tabs: number;
  liveTabs: number;
}

export interface Rect { x: number; y: number; w: number; h: number }
