import { compatSupported } from "./auto.ts";

/* Compatibility engine: Scramjet 2.1 + scramjet-controller 0.1 + Epoxy (TLS in
 * the browser) over this server's Wisp endpoint. Loaded lazily, the first time a
 * tab actually needs it, so Fast-mode users never download ~2.5 MB of engine. */

declare global {
  interface Window { $scramjetController?: any }
}

export interface ScramjetFrame { go(url: string): void; back(): void; forward(): void; reload(): void; prefix: string; element: HTMLIFrameElement }

let controllerPromise: Promise<any> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-nx-src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.dataset.nxSrc = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

async function activeWorker(reg: ServiceWorkerRegistration): Promise<ServiceWorker> {
  if (reg.active) return reg.active;
  const sw = reg.installing ?? reg.waiting;
  if (!sw) throw new Error("Service worker did not install");
  await new Promise<void>((resolve) => {
    sw.addEventListener("statechange", () => { if (sw.state === "activated") resolve(); });
  });
  return reg.active ?? sw;
}

export function getController(): Promise<any> {
  if (!compatSupported()) return Promise.reject(new Error("Compatibility mode needs Service Workers (HTTPS or localhost)."));
  controllerPromise ??= (async () => {
    const t0 = performance.now();
    await loadScript("/scramjet/scramjet.js");
    await loadScript("/controller/controller.api.js");
    const epoxyPath = "/epoxy/index.mjs";
    const { default: EpoxyTransport } = await import(/* @vite-ignore */ epoxyPath);
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    const sw = await activeWorker(reg);
    const wisp = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/wisp/`;
    const transport = new EpoxyTransport({ wisp });
    await transport.init();
    const controller = new window.$scramjetController!.Controller({ serviceworker: sw, transport });
    await controller.wait();
    (controller as any).__initMs = Math.round(performance.now() - t0);
    return controller;
  })().catch((e) => { controllerPromise = null; throw e; });
  return controllerPromise;
}

/** Current target URL shown in a Scramjet frame (codec = encodeURIComponent). */
export function frameUrl(frame: ScramjetFrame): string | null {
  try {
    const href = frame.element.contentWindow?.location.href;
    if (!href) return null;
    const prefix = new URL(frame.prefix, location.href).href;
    if (!href.startsWith(prefix)) return null;
    return decodeURIComponent(href.slice(prefix.length));
  } catch { return null; }
}
