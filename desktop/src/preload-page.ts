/**
 * Runs in every tab's main frame, in Electron's isolated world: the page's own scripts can neither see nor call it.
 * Page tools (dark colours, reading mode, element picker) and the browser keys a page did not use.
 */
import { contextBridge, ipcRenderer } from "electron";
// @ts-expect-error plain JavaScript module shared with the Android app
import { createPageTools, forwardBrowserKeys } from "../../native/pagetools.js";
// @ts-expect-error plain JavaScript module shared with the Android app
import { nxScriptlets } from "../../native/scriptlets.js";

const post = (m: unknown) => ipcRenderer.send("nx:page", m);
let init: { dark: boolean; lang: string; gpc: boolean; scriptlets?: string[][] } = { dark: false, lang: "tr", gpc: false };
try { init = ipcRenderer.sendSync("nx:page-init"); } catch { /* keep the defaults */ }

if (Array.isArray(init.scriptlets) && init.scriptlets.length) {
  // Ad-blocking scriptlets (YouTube's video ads and the like) in the page's own world, before its scripts run.
  try { contextBridge.executeInMainWorld({ func: nxScriptlets, args: [init.scriptlets] }); } catch { /* older engine */ }
}

if (init.gpc) {
  // Global Privacy Control as the page sees it (the Sec-GPC header is added by the app to every request).
  try {
    contextBridge.executeInMainWorld({
      func: () => { try { Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true, configurable: true, enumerable: true }); } catch { /* already defined */ } },
    });
  } catch { /* older engine */ }
}

const tools = createPageTools(post);
tools.setLang(init.lang);
if (init.dark) tools.dark(true);
forwardBrowserKeys(post, { reserved: false });

ipcRenderer.on("nx:tool", (_e, m: { cmd: string; on?: boolean; lang?: string }) => {
  if (m.cmd === "dark") tools.dark(!!m.on);
  else if (m.cmd === "reader") tools.reader(m.lang);
  else if (m.cmd === "pick") tools.pick(m.lang);
});
