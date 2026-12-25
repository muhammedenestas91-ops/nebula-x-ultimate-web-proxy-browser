/**
 * Preload of the NEBULA X interface (nebula://app): the only bridge between the interface and the app.
 * Pages never get this script; they run in other views, in other sessions.
 */
import { contextBridge, ipcRenderer } from "electron";

const handlers: Array<(e: unknown) => void> = [];
ipcRenderer.on("nx:event", (_e, ev: unknown) => { for (const h of handlers) h(ev); });

contextBridge.exposeInMainWorld("nxNative", {
  platform: "electron",
  invoke: (cmd: string, args?: unknown) => ipcRenderer.invoke("nx:invoke", cmd, args ?? null),
  on: (cb: (e: unknown) => void) => { if (typeof cb === "function") handlers.push(cb); },
});
