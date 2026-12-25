/**
 * Runs at document start in every page of the NEBULA X Android browser (bundled into assets/page.js by
 * scripts/android-assets.mjs and registered with WebViewCompat.addDocumentStartJavaScript).
 *
 * - Global Privacy Control: navigator.globalPrivacyControl (the app also sends the Sec-GPC header where the WebView
 *   lets it).
 * - Scriptlets from the filter lists (native/scriptlets.js), in every frame, before the page's own scripts: this is
 *   what removes YouTube's video ads, which come from the same servers as the videos and cannot be blocked by address.
 * - Element hiding from the filter lists, as one stylesheet, before the page draws.
 * - The page tools shared with the desktop app (dark colours, reading mode, element picker, sound).
 * - The page's icon for the tab strip.
 *
 * `NxPage` is the app's bridge object for this tab (WebView JavaScript interface). Browser shortcuts are handled by
 * the app itself, so a page cannot send them.
 */
import { createPageTools } from "../../../native/pagetools.js";
import { nxScriptlets } from "../../../native/scriptlets.js";

(function () {
  if (window.__nxBooted) return;
  try { Object.defineProperty(window, "__nxBooted", { value: true }); } catch { return; }
  const host = window.NxPage;
  if (!host) return;
  const top = window.top === window;
  let init = {};
  try { init = JSON.parse(host.init(String(location.href), top)) || {}; } catch { /* keep the defaults */ }

  if (Array.isArray(init.scriptlets) && init.scriptlets.length) {
    try { nxScriptlets(init.scriptlets); } catch { /* the page still loads */ }
  }
  if (init.gpc) {
    try { Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true, configurable: true, enumerable: true }); } catch { /* already defined */ }
  }
  if (!top || !/^https?:$/.test(location.protocol)) return;

  // ---------- element hiding ----------
  if (init.css) {
    const style = document.createElement("style");
    style.textContent = init.css;
    const attach = () => {
      const parent = document.head || document.documentElement;
      if (parent && !style.isConnected) parent.appendChild(style);
    };
    attach();
    // At document start the page may have no <html> element yet: add the styles the moment it appears.
    if (!style.isConnected) {
      const mo = new MutationObserver(() => { attach(); if (style.isConnected) mo.disconnect(); });
      mo.observe(document, { childList: true, subtree: true });
    }
    // Pages that rewrite <html> or <head> early would drop it: put it back once the document is parsed.
    document.addEventListener("DOMContentLoaded", attach, { once: true });
  }

  const post = (m) => { try { host.post(JSON.stringify(m)); } catch { /* the tab is gone */ } };
  const tools = createPageTools(post);
  tools.setLang(init.lang);
  if (init.dark) tools.dark(true);
  if (init.muted) tools.mute(true);

  // Commands from the app (evaluateJavascript): fixed once, so the page cannot replace them.
  const run = (m) => {
    if (!m || typeof m !== "object") return;
    if (m.cmd === "dark") tools.dark(!!m.on);
    else if (m.cmd === "mute") tools.mute(!!m.on);
    else if (m.cmd === "reader") tools.reader(m.lang);
    else if (m.cmd === "pick") tools.pick(m.lang);
    else if (m.cmd === "lang") tools.setLang(m.lang);
  };
  try { Object.defineProperty(window, "__nxTool", { value: run }); } catch { /* defined already */ }

  // ---------- the page's icon ----------
  const reportIcon = () => {
    let best = null;
    for (const l of document.querySelectorAll("link[rel][href]")) {
      const rel = l.getAttribute("rel").toLowerCase().split(/\s+/);
      if (!rel.includes("icon") && !rel.includes("apple-touch-icon")) continue;
      if (!best || (rel.includes("icon") && !best.rel.includes("icon"))) best = { href: l.href, rel };
    }
    const href = best ? best.href : location.origin + "/favicon.ico";
    if (/^https?:/i.test(href)) post({ type: "icon", url: href.slice(0, 2048) });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reportIcon, { once: true });
  else reportIcon();
})();
