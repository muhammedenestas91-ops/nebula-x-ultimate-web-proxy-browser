/* NEBULA HYPERCORE — fast-proxy runtime shim.
 * Runs first in every proxied document. Keeps dynamic requests inside the
 * proxy and reports navigation/timing/challenge signals to the NEBULA X UI.
 * It does NOT rewrite JavaScript source (that is what Compatibility mode is for). */
(() => {
  "use strict";
  const C = self.__NX__;
  if (!C || self.__NX_RUNTIME__) return;
  Object.defineProperty(self, "__NX_RUNTIME__", { value: true });

  const PREFIX = C.prefix;
  const DL_PREFIX = PREFIX.replace(/^\/fp\//, "/fd/");
  const ORIGIN = location.origin;
  const INTERNAL = /^\/(fp|fd|fc|fw|__nx|api|rb)\//;
  const PASS = /^(#|data:|blob:|javascript:|about:|mailto:|tel:|sms:|intent:|chrome:)/i;

  let isTabRoot = true;
  try { isTabRoot = window.parent === window || !window.parent.__NX__; } catch { isTabRoot = true; }
  const post = (msg) => { if (isTabRoot && window.parent !== window) { try { window.parent.postMessage(Object.assign({ __nx: "" }, msg), "*"); } catch { /* ignore */ } } };

  function decode(href) {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== ORIGIN || !u.pathname.startsWith(PREFIX)) return null;
      const rest = u.pathname.slice(PREFIX.length) + u.search + u.hash;
      const m = /^(https?)\/([^/?#]+)(.*)$/i.exec(rest);
      if (!m) return null;
      let tail = m[3] || "/";
      if (tail[0] !== "/") tail = "/" + tail;
      return new URL(m[1] + "://" + m[2] + tail);
    } catch { return null; }
  }
  const targetLocation = () => decode(location.href) || new URL(C.url);
  const baseUrl = () => decode(document.baseURI) || targetLocation();
  const enc = (u) => PREFIX + u.protocol.slice(0, -1) + "/" + u.host + u.pathname + u.search + u.hash;

  function wsUrl(url) {
    const t = new URL(String(url), targetLocation());
    if (t.protocol === "http:") t.protocol = "ws:";
    if (t.protocol === "https:") t.protocol = "wss:";
    return (location.protocol === "https:" ? "wss://" : "ws://") + location.host + C.wsEndpoint + "?u=" + encodeURIComponent(t.href);
  }

  function rw(url, base) {
    if (url == null) return url;
    if (typeof url === "object" && url instanceof URL) url = url.href;
    const str = String(url);
    const s = str.trim();
    if (!s || PASS.test(s)) return str;
    // Already proxied (server-rewritten attribute values are root-relative /fp/<cap>/...)
    if (s.startsWith(PREFIX) || s.startsWith(DL_PREFIX)) return str;
    let u;
    try { u = new URL(s, base || baseUrl()); } catch { return str; }
    if (u.origin === ORIGIN) {
      if (u.pathname.startsWith(PREFIX) || INTERNAL.test(u.pathname)) return str;
      // Built from location.origin by page JS: belongs to the target site.
      const t = targetLocation();
      u = new URL(u.pathname + u.search + u.hash, t.origin);
    }
    if (u.protocol === "http:" || u.protocol === "https:") return enc(u);
    if (u.protocol === "ws:" || u.protocol === "wss:") return wsUrl(u.href);
    return str;
  }
  function rwSrcset(v) {
    return String(v).split(/,\s+/).map((part) => {
      const p = part.trim().split(/\s+/);
      if (!p[0]) return part;
      p[0] = rw(p[0]);
      return p.join(" ");
    }).join(", ");
  }
  const ATTR_RE = /(\s(?:src|href|action|poster|formaction|data)\s*=\s*)(["'])([^"']*)\2/gi;
  const rwHtml = (html) => String(html).replace(ATTR_RE, (m, a, q, v) => a + q + rw(v) + q).replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, v) => a + q + rwSrcset(v) + q);

  // ---------- network APIs ----------
  const _fetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      if (typeof Request !== "undefined" && input instanceof Request) {
        const nu = rw(input.url);
        if (nu !== input.url) input = new Request(nu, input);
      } else input = rw(input);
    } catch { /* fall through */ }
    return _fetch.call(this, input, init);
  };

  const _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return _open.call(this, method, rw(url), ...rest);
  };

  const _WS = window.WebSocket;
  class NXWebSocket extends _WS {
    constructor(url, protocols) {
      const target = new URL(String(url), targetLocation()).href.replace(/^http/, "ws");
      super(wsUrl(url), protocols);
      Object.defineProperty(this, "__nxUrl", { value: target });
    }
    get url() { return this.__nxUrl; }
  }
  window.WebSocket = NXWebSocket;

  if (window.EventSource) {
    const _ES = window.EventSource;
    window.EventSource = class extends _ES { constructor(url, init) { super(rw(url), init); } };
  }
  if (navigator.sendBeacon) {
    const _beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => _beacon(rw(url), data);
  }
  if (window.Worker) {
    const _Worker = window.Worker;
    window.Worker = class extends _Worker { constructor(url, opts) { super(rw(url), opts); } };
  }
  // Site service workers would take over the proxy origin: not supported in Fast mode.
  if (navigator.serviceWorker) {
    try {
      Object.defineProperty(navigator.serviceWorker, "register", {
        value: () => Promise.reject(new DOMException("Service workers are disabled in NEBULA X Fast mode", "SecurityError")),
      });
    } catch { /* ignore */ }
  }

  // ---------- history / navigation ----------
  for (const fn of ["pushState", "replaceState"]) {
    const orig = history[fn];
    history[fn] = function (state, title, url) {
      const r = orig.call(this, state, title, url == null ? url : rw(url));
      queueMicrotask(reportNav);
      return r;
    };
  }
  const _wopen = window.open;
  window.open = function (url, target, features) {
    const t = String(target || "_blank");
    if (url && /^_(self|top|parent)$/.test(t)) { location.href = rw(url); return window; }
    if (url) {
      const abs = decode(rw(url));
      if (abs) { post({ __nx: "open", url: abs.href }); return null; }
    }
    return _wopen.call(window, url ? rw(url) : url, target, features);
  };
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || e.defaultPrevented) return;
    const href = a.getAttribute("href") || "";
    if (PASS.test(href.trim())) return;
    const abs = decode(rw(href));
    if (!abs) return;
    if (a.hasAttribute("download")) {
      e.preventDefault();
      post({ __nx: "download", url: abs.href, filename: a.getAttribute("download") || "" });
      return;
    }
    const tgt = (a.getAttribute("target") || "").toLowerCase();
    if (tgt === "_blank" || e.ctrlKey || e.metaKey || e.button === 1) {
      e.preventDefault();
      post({ __nx: "open", url: abs.href, background: e.ctrlKey || e.metaKey });
    }
  }, true);
  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f && f.tagName === "FORM") {
      const act = f.getAttribute("action");
      if (act !== null && !decode(new URL(act || location.href, location.href).href)) f.setAttribute("action", rw(act || targetLocation().href));
      if (/^_(top|parent)$/i.test(f.getAttribute("target") || "")) f.setAttribute("target", "_self");
    }
  }, true);

  // ---------- DOM URL setters ----------
  const PROPS = [
    ["HTMLImageElement", "src"], ["HTMLScriptElement", "src"], ["HTMLLinkElement", "href"], ["HTMLIFrameElement", "src"],
    ["HTMLFrameElement", "src"], ["HTMLMediaElement", "src"], ["HTMLSourceElement", "src"], ["HTMLTrackElement", "src"],
    ["HTMLEmbedElement", "src"], ["HTMLObjectElement", "data"], ["HTMLFormElement", "action"], ["HTMLInputElement", "src"],
    ["HTMLVideoElement", "poster"], ["HTMLButtonElement", "formAction"], ["HTMLInputElement", "formAction"],
  ];
  for (const [cls, prop] of PROPS) {
    const proto = window[cls] && window[cls].prototype;
    const d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set) continue;
    Object.defineProperty(proto, prop, {
      configurable: true, enumerable: d.enumerable,
      get() { const v = d.get.call(this); const t = v && decode(v); return t ? t.href : v; },
      set(v) { d.set.call(this, rw(v)); },
    });
  }
  for (const cls of ["HTMLImageElement", "HTMLSourceElement"]) {
    const proto = window[cls] && window[cls].prototype;
    const d = proto && Object.getOwnPropertyDescriptor(proto, "srcset");
    if (d && d.set) Object.defineProperty(proto, "srcset", { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, rwSrcset(v)); } });
  }
  const REWRITE_ATTR = { src: 1, action: 1, formaction: 1, poster: 1, data: 1 };
  const _setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    const n = String(name).toLowerCase();
    if (n === "integrity") return;
    if (REWRITE_ATTR[n] || (n === "href" && this.tagName !== "A")) value = rw(value);
    else if (n === "srcset") value = rwSrcset(value);
    return _setAttr.call(this, name, value);
  };
  for (const [proto, prop] of [[Element.prototype, "innerHTML"], [Element.prototype, "outerHTML"]]) {
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    if (d && d.set) Object.defineProperty(proto, prop, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, this.tagName === "SCRIPT" || this.tagName === "STYLE" ? v : rwHtml(v)); } });
  }
  const _iah = Element.prototype.insertAdjacentHTML;
  Element.prototype.insertAdjacentHTML = function (pos, html) { return _iah.call(this, pos, rwHtml(html)); };
  const _write = document.write.bind(document);
  document.write = (...parts) => _write(...parts.map(rwHtml));
  const _writeln = document.writeln.bind(document);
  document.writeln = (...parts) => _writeln(...parts.map(rwHtml));

  // ---------- cookies (JS-visible jar mirror) ----------
  const jar = new Map();
  for (const part of String(C.cookies || "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0) jar.set(part.slice(0, i), part.slice(i + 1));
  }
  const cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
  if (cookieDesc) {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get() { return [...jar].map(([k, v]) => k + "=" + v).join("; "); },
      set(v) {
        const str = String(v);
        const first = str.split(";")[0];
        const i = first.indexOf("=");
        if (i > 0) {
          const k = first.slice(0, i).trim();
          const val = first.slice(i + 1).trim();
          const expired = /max-age\s*=\s*(0|-\d+)/i.test(str) || (/expires\s*=\s*([^;]+)/i.test(str) && Date.parse(/expires\s*=\s*([^;]+)/i.exec(str)[1]) < Date.now());
          if (expired) jar.delete(k); else jar.set(k, val);
        }
        _fetch(C.cookieEndpoint, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ url: targetLocation().href, cookie: str }) }).catch(() => {});
      },
    });
  }

  // ---------- reporting to the NEBULA X UI ----------
  function favicon() {
    const l = document.querySelector('link[rel~="icon"]');
    const href = l ? l.getAttribute("href") : null;
    const abs = href ? decode(rw(href)) : null;
    return abs ? abs.href : new URL("/favicon.ico", targetLocation()).href;
  }
  let lastNav = "";
  function reportNav() {
    const url = targetLocation().href;
    const sig = url + "|" + document.title;
    if (sig === lastNav) return;
    lastNav = sig;
    post({ __nx: "nav", url, title: document.title || "", favicon: favicon(), cls: C.cls });
  }
  window.addEventListener("popstate", () => queueMicrotask(reportNav));
  window.addEventListener("hashchange", () => queueMicrotask(reportNav));
  post({ __nx: "loading", state: "start", url: targetLocation().href });

  let errors = 0;
  window.addEventListener("error", (e) => { if (!e.target || e.target === window) errors++; });
  window.addEventListener("unhandledrejection", () => { errors++; });

  function detectChallenge() {
    return !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, #captcha-form, [data-sitekey], #cf-challenge-running');
  }
  function framework() {
    if (window.__NEXT_DATA__ || document.getElementById("__next")) return "next";
    if (document.getElementById("__nuxt") || window.__NUXT__) return "nuxt";
    if (document.querySelector("[ng-version]")) return "angular";
    if (document.querySelector("[data-reactroot]") || document.getElementById("root") || document.getElementById("app")) return "spa";
    return null;
  }
  document.addEventListener("DOMContentLoaded", () => {
    reportNav();
    const obs = new MutationObserver(reportNav);
    const t = document.querySelector("title");
    if (t) obs.observe(t, { childList: true, characterData: true, subtree: true });
    else if (document.head) obs.observe(document.head, { childList: true });
  });
  window.addEventListener("load", () => {
    reportNav();
    const nav = performance.getEntriesByType("navigation")[0];
    if (nav) post({ __nx: "timing", ttfb: Math.round(nav.responseStart - nav.requestStart), dcl: Math.round(nav.domContentLoadedEventEnd - nav.startTime), load: Math.round(nav.loadEventStart - nav.startTime), transfer: nav.transferSize || null });
    post({ __nx: "loading", state: "end" });
    setTimeout(() => {
      const text = document.body ? (document.body.innerText || "").trim().length : 0;
      post({ __nx: "signals", errors, framework: framework(), textLength: text, challenge: detectChallenge() || C.cls === "captcha", url: targetLocation().href });
    }, 3000);
  });

  // ---------- per-site permissions ----------
  // All proxied sites share one browser origin, so the browser's own permission
  // grants cannot tell sites apart. Sensitive APIs are mediated by NEBULA X,
  // which remembers decisions per real site and asks the user.
  const permWaiters = new Map();
  let permSeq = 0;
  function askPermission(perm) {
    if (!isTabRoot && window.parent !== window) {
      return Promise.resolve(false); // nested third-party frames: deny
    }
    return new Promise((resolve) => {
      const id = "p" + (++permSeq) + Math.random().toString(36).slice(2, 6);
      permWaiters.set(id, resolve);
      post({ __nx: "perm-request", id, perm, host: targetLocation().hostname });
      setTimeout(() => { if (permWaiters.has(id)) { permWaiters.delete(id); resolve(false); } }, 60000);
    });
  }
  const denied = (name) => new DOMException(name + " blocked by NEBULA X site permissions", "NotAllowedError");
  if (navigator.geolocation) {
    const g = navigator.geolocation;
    const _get = g.getCurrentPosition.bind(g), _watch = g.watchPosition.bind(g);
    g.getCurrentPosition = (ok, err, o) => { askPermission("geolocation").then((a) => (a ? _get(ok, err, o) : err && err({ code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1 }))); };
    g.watchPosition = (ok, err, o) => { let id = 0; askPermission("geolocation").then((a) => { if (a) id = _watch(ok, err, o); else if (err) err({ code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1 }); }); return id; };
  }
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const md = navigator.mediaDevices;
    const _gum = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => askPermission(c && c.video ? (c.audio ? "camera+microphone" : "camera") : "microphone").then((a) => (a ? _gum(c) : Promise.reject(denied("Media"))));
    if (md.getDisplayMedia) { const _gdm = md.getDisplayMedia.bind(md); md.getDisplayMedia = (c) => askPermission("screen-share").then((a) => (a ? _gdm(c) : Promise.reject(denied("Screen share")))); }
  }
  if (window.Notification && Notification.requestPermission) {
    const _req = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = (cb) => askPermission("notifications").then((a) => { const r = a ? _req() : Promise.resolve("denied"); return r.then((v) => { if (cb) cb(v); return v; }); });
  }

  // Browser shortcuts typed while the page has focus are forwarded to NEBULA X.
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const browserKey = (mod && ["t", "w", "l", "f", "r", "d", "h", "j", "tab", "=", "+", "-", "0"].includes(k)) || (mod && e.shiftKey && ["t", "n", "a"].includes(k)) || (e.altKey && (k === "arrowleft" || k === "arrowright")) || k === "f5" || k === "f11";
    if (!browserKey || !isTabRoot) return;
    e.preventDefault();
    post({ __nx: "shortcut", key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey });
  }, true);

  // ---------- commands from the UI (back/forward/stop/find/zoom) ----------
  let findRanges = [];
  let findIndex = 0;
  function clearFind() {
    findRanges = [];
    if (window.CSS && CSS.highlights) { CSS.highlights.delete("nx-find"); CSS.highlights.delete("nx-find-active"); }
  }
  function ensureFindStyle() {
    if (document.getElementById("__nx_find_style")) return;
    const s = document.createElement("style");
    s.id = "__nx_find_style";
    s.textContent = "::highlight(nx-find){background:#ffe066;color:#000}::highlight(nx-find-active){background:#ff8c00;color:#000}";
    (document.head || document.documentElement).appendChild(s);
  }
  function find(q, step) {
    if (step !== 0 && findRanges.length) {
      findIndex = (findIndex + step + findRanges.length) % findRanges.length;
    } else {
      clearFind();
      if (!q) return { count: 0, index: 0 };
      const needle = q.toLowerCase();
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      let n;
      while ((n = walker.nextNode()) && findRanges.length < 2000) {
        const hay = n.nodeValue.toLowerCase();
        let i = hay.indexOf(needle);
        while (i >= 0 && findRanges.length < 2000) {
          const r = document.createRange();
          r.setStart(n, i); r.setEnd(n, i + needle.length);
          findRanges.push(r);
          i = hay.indexOf(needle, i + needle.length);
        }
      }
      findIndex = 0;
    }
    if (!findRanges.length) return { count: 0, index: 0 };
    const active = findRanges[findIndex];
    if (window.CSS && CSS.highlights && window.Highlight) {
      ensureFindStyle();
      CSS.highlights.set("nx-find", new Highlight(...findRanges));
      CSS.highlights.set("nx-find-active", new Highlight(active));
    } else {
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(active);
    }
    const el = active.startContainer.parentElement;
    if (el) el.scrollIntoView({ block: "center", behavior: "instant" });
    return { count: findRanges.length, index: findIndex };
  }

  window.addEventListener("message", (e) => {
    if (!isTabRoot || e.source !== window.parent || !e.data || typeof e.data.__nxcmd !== "string") return;
    const d = e.data;
    switch (d.__nxcmd) {
      case "reload": location.reload(); break;
      case "stop": window.stop(); post({ __nx: "loading", state: "end" }); break;
      case "find": post({ __nx: "find-result", id: d.id, ...find(String(d.q || ""), Number(d.step || 0)) }); break;
      case "find-clear": clearFind(); break;
      case "zoom": document.documentElement.style.zoom = String(Number(d.factor) || 1); break;
      case "navigate": location.replace(rw(String(d.url))); break;
      case "info": reportNav(); break;
      case "perm-response": { const w = permWaiters.get(d.id); if (w) { permWaiters.delete(d.id); w(!!d.allow); } break; }
    }
  });
})();
