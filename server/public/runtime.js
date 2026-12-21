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
      if (url != null && !String(url).startsWith("/fp/")) {
        // Like a browser: a page may only put addresses of its own site into the history (the proxy path would
        // otherwise let it show any site's address and borrow that site's permissions).
        const here = targetLocation();
        let u = null;
        try { u = new URL(String(url), here.href); } catch { /* the browser reports bad URLs itself */ }
        if (u && (u.protocol === "http:" || u.protocol === "https:") && u.origin !== here.origin) {
          throw new DOMException(`Failed to execute '${fn}' on 'History': a history state object with URL '${u.href}' cannot be created in a document with origin '${here.origin}'.`, "SecurityError");
        }
      }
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
  let lastNavUrl = null;
  function reportNav() {
    const url = targetLocation().href;
    const sig = url + "|" + document.title;
    if (sig === lastNav) return;
    lastNav = sig;
    // urlChanged: a new document or a new address (not only a new title), so the UI re-applies per-site settings.
    const urlChanged = url !== lastNavUrl;
    lastNavUrl = url;
    post({ __nx: "nav", url, title: document.title || "", favicon: favicon(), cls: C.cls, urlChanged });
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
  // The checks sit on the prototypes, so calling a method through its prototype cannot skip them.
  const geoDenied = { code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1 };
  if (window.Geolocation && Geolocation.prototype.getCurrentPosition) {
    const GP = Geolocation.prototype;
    const _get = GP.getCurrentPosition, _watch = GP.watchPosition, _clear = GP.clearWatch;
    const watches = new Map();
    let watchSeq = 0;
    GP.getCurrentPosition = function (ok, err, o) { const self = this; askPermission("geolocation").then((a) => (a ? _get.call(self, ok, err, o) : err && err(geoDenied))); };
    // The page gets its id at once; the real watch starts after the answer and stops with clearWatch(id).
    GP.watchPosition = function (ok, err, o) {
      const self = this, id = ++watchSeq;
      watches.set(id, null);
      askPermission("geolocation").then((a) => {
        if (!watches.has(id)) return;
        if (a) watches.set(id, _watch.call(self, ok, err, o));
        else { watches.delete(id); if (err) err(geoDenied); }
      });
      return id;
    };
    GP.clearWatch = function (id) { const real = watches.get(id); watches.delete(id); if (real != null) _clear.call(this, real); };
  }
  if (window.MediaDevices && MediaDevices.prototype.getUserMedia) {
    const MP = MediaDevices.prototype;
    const _gum = MP.getUserMedia;
    MP.getUserMedia = function (c) { const self = this; return askPermission(c && c.video ? (c.audio ? "camera+microphone" : "camera") : "microphone").then((a) => (a ? _gum.call(self, c) : Promise.reject(denied("Media")))); };
    if (MP.getDisplayMedia) { const _gdm = MP.getDisplayMedia; MP.getDisplayMedia = function (c) { const self = this; return askPermission("screen-share").then((a) => (a ? _gdm.call(self, c) : Promise.reject(denied("Screen share")))); }; }
    // Old callback API: same path as the promise one.
    for (const k of ["webkitGetUserMedia", "getUserMedia", "mozGetUserMedia"]) {
      if (typeof Navigator.prototype[k] === "function") Navigator.prototype[k] = function (c, ok, err) { navigator.mediaDevices.getUserMedia(c).then(ok, err); };
    }
  }
  if (window.Notification && Notification.requestPermission) {
    const _req = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = (cb) => askPermission("notifications").then((a) => { const r = a ? _req() : Promise.resolve("denied"); return r.then((v) => { if (cb) cb(v); return v; }); });
  }

  // Browser shortcuts typed while the page has focus are forwarded to NEBULA X.
  // Keys that browsers keep for themselves (new/close tab, tab switching, reload, full screen) are taken at once;
  // the others only when the page did not use the key and the focus is not in a text field or an editor.
  const forward = (e) => { e.preventDefault(); post({ __nx: "shortcut", key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey }); };
  const editing = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
  window.addEventListener("keydown", (e) => {
    if (!isTabRoot) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const reserved = (mod && !e.altKey && ["t", "w", "r", "tab", "1", "2", "3", "4", "5", "6", "7", "8", "9"].includes(k)) || (mod && e.shiftKey && (k === "t" || k === "n")) || k === "f5" || k === "f11";
    if (reserved) forward(e);
  }, true);
  window.addEventListener("keydown", (e) => {
    if (!isTabRoot || e.defaultPrevented || editing(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const browserKey = (mod && !e.altKey && ["l", "f", "d", "h", "j", "p", "=", "+", "-", "0"].includes(k)) || (mod && e.shiftKey && (k === "a" || k === "b")) || (e.altKey && !mod && (k === "arrowleft" || k === "arrowright")) || k === "f9";
    if (browserKey) forward(e);
  });

  // ---------- sound: tell the tab strip when the page plays audio; mute on request ----------
  let tabMuted = false;
  let audioTimer = 0;
  let lastAudible = false;
  const reportAudio = () => {
    clearTimeout(audioTimer);
    audioTimer = setTimeout(() => {
      let audible = false;
      for (const m of document.querySelectorAll("video, audio")) {
        if (!m.paused && !m.ended && m.readyState > 2 && m.volume > 0 && (!m.muted || tabMuted)) { audible = true; break; }
      }
      if (audible !== lastAudible) { lastAudible = audible; post({ __nx: "audio", audible }); }
    }, 150);
  };
  for (const ev of ["play", "playing", "pause", "ended", "volumechange", "emptied"]) {
    document.addEventListener(ev, (e) => {
      const t = e.target;
      if (ev === "play" && tabMuted && t && "muted" in t) muteEl(t);
      reportAudio();
    }, true);
  }
  // Elements muted by the tab's mute button: unmuting restores only these, not videos the page muted itself.
  const mutedByTab = new WeakSet();
  function muteEl(m) { if (!m.muted) { m.muted = true; mutedByTab.add(m); } }
  function setMuted(on) {
    tabMuted = on;
    for (const m of document.querySelectorAll("video, audio")) {
      if (on) muteEl(m);
      else if (mutedByTab.has(m)) { m.muted = false; mutedByTab.delete(m); }
    }
    reportAudio();
  }

  // ---------- dark pages: inverts the page's colours and turns pictures and video back ----------
  function setDark(on) {
    let st = document.getElementById("__nx_dark");
    if (!on) { if (st) st.remove(); return; }
    if (st) return;
    st = document.createElement("style");
    st.id = "__nx_dark";
    st.textContent = "html{filter:invert(1) hue-rotate(180deg)!important;background:#fff!important}" +
      ":is(img,video,picture,canvas,embed,object,iframe,svg image,[style*='background-image']):not(:is(picture,[style*='background-image'],video) *){filter:invert(1) hue-rotate(180deg)!important}" +
      "#__nx_reader{filter:invert(1) hue-rotate(180deg)!important}";
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- element picker: click something on the page to hide it for good (a rule of the user's own) ----------
  const PICK_TEXT = { en: "Click an element to hide it · Esc to cancel", tr: "Gizlemek için bir öğeye dokun · Esc: iptal" };
  const simpleName = (v) => /^[A-Za-z_-][\w-]*$/.test(v) && v.length < 48;
  function selectorFor(el) {
    if (el.id && simpleName(el.id)) return "#" + el.id;
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== document.body && n !== document.documentElement && parts.length < 5) {
      if (n.id && simpleName(n.id)) { parts.unshift("#" + n.id); break; }
      let part = n.tagName.toLowerCase();
      const cls = [...n.classList].filter(simpleName).slice(0, 2);
      if (cls.length) part += "." + cls.join(".");
      else if (n.parentElement) {
        const same = [...n.parentElement.children].filter((c) => c.tagName === n.tagName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
      }
      parts.unshift(part);
      try { if (document.querySelectorAll(parts.join(" > ")).length === 1) break; } catch { /* keep going */ }
      n = n.parentElement;
    }
    return parts.join(" > ");
  }
  function hideSelector(sel) {
    let st = document.getElementById("__nx_picked");
    if (!st) { st = document.createElement("style"); st.id = "__nx_picked"; (document.head || document.documentElement).appendChild(st); }
    st.textContent += sel + "{display:none!important}\n";
  }
  function startPicker() {
    if (document.getElementById("__nx_pick")) return;
    const box = document.createElement("div");
    box.id = "__nx_pick";
    box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;outline:2px solid #ef4444;background:rgba(239,68,68,.18);border-radius:4px;transition:all .06s;left:0;top:0;width:0;height:0";
    const tip = document.createElement("div");
    tip.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;background:#111;color:#fff;font:13px/1.3 system-ui,sans-serif;padding:9px 14px;border-radius:999px;box-shadow:0 6px 24px rgba(0,0,0,.4);pointer-events:none";
    tip.textContent = PICK_TEXT[(C.lang || navigator.language || "en").slice(0, 2)] || PICK_TEXT.en;
    document.documentElement.append(box, tip);
    let target = null;
    const aim = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === document.documentElement || el === document.body) return;
      target = el;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const done = () => {
      removeEventListener("mousemove", aim, true); removeEventListener("pointerdown", down, true);
      removeEventListener("click", click, true); removeEventListener("keydown", key, true);
      box.remove(); tip.remove();
    };
    const down = (e) => { aim(e); stop(e); };
    const click = (e) => {
      stop(e);
      aim(e);
      if (!target) return;
      const sel = selectorFor(target);
      done();
      if (!sel) return;
      hideSelector(sel);
      post({ __nx: "picked", selector: sel });
    };
    const key = (e) => { if (e.key === "Escape") { stop(e); done(); } };
    addEventListener("mousemove", aim, true); addEventListener("pointerdown", down, true);
    addEventListener("click", click, true); addEventListener("keydown", key, true);
  }

  // ---------- picture-in-picture: a small button on videos (the click happens in the page, so the browser allows it) ----------
  const PIP_TEXT = { en: "Picture-in-picture", tr: "Resim içinde resim" };
  if (isTabRoot && document.pictureInPictureEnabled) {
    let pipBtn = null;
    let pipFor = null;
    let pipTimer = 0;
    const hidePip = () => { if (pipBtn) pipBtn.style.display = "none"; pipFor = null; };
    const showPip = (v) => {
      if (v.disablePictureInPicture) return;
      const r = v.getBoundingClientRect();
      if (r.width < 200 || r.height < 120) return;
      if (!pipBtn) {
        pipBtn = document.createElement("button");
        pipBtn.id = "__nx_pip";
        pipBtn.type = "button";
        pipBtn.textContent = "⧉";
        const label = PIP_TEXT[(C.lang || navigator.language || "en").slice(0, 2)] || PIP_TEXT.en;
        pipBtn.title = label;
        pipBtn.setAttribute("aria-label", label);
        pipBtn.style.cssText = "position:fixed;z-index:2147483646;width:34px;height:34px;border-radius:10px;border:0;background:rgba(0,0,0,.65);color:#fff;font:18px/34px system-ui,sans-serif;cursor:pointer;padding:0";
        pipBtn.addEventListener("click", (e) => {
          e.preventDefault(); e.stopPropagation();
          const v2 = pipFor;
          hidePip();
          if (!v2) return;
          if (document.pictureInPictureElement === v2) document.exitPictureInPicture().catch(() => {});
          else v2.requestPictureInPicture().catch(() => {});
        });
        pipBtn.addEventListener("mouseenter", () => clearTimeout(pipTimer));
        document.documentElement.appendChild(pipBtn);
      }
      pipFor = v;
      pipBtn.style.display = "block";
      pipBtn.style.left = Math.max(4, r.right - 44) + "px";
      pipBtn.style.top = Math.max(4, r.top + 10) + "px";
      clearTimeout(pipTimer);
      pipTimer = setTimeout(hidePip, 3000);
    };
    // Sites often lay their own controls over the video, so look under the pointer (at most every 150 ms).
    let lastLook = 0;
    const look = (e) => {
      const now = Date.now();
      if (now - lastLook < 150) return;
      lastLook = now;
      if (!document.querySelector("video")) return;
      const v = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el instanceof HTMLVideoElement);
      if (v) showPip(v);
    };
    document.addEventListener("pointermove", look, { capture: true, passive: true });
    document.addEventListener("pointerdown", (e) => { lastLook = 0; look(e); }, { capture: true, passive: true });
    addEventListener("scroll", hidePip, { capture: true, passive: true });
  }

  const READER_TEXT = {
    en: { min: "min read", smaller: "Smaller text", larger: "Larger text", theme: "Colours", listen: "Read aloud", close: "Close reading mode" },
    tr: { min: "dk okuma", smaller: "Yazıyı küçült", larger: "Yazıyı büyüt", theme: "Renkler", listen: "Sesli oku", close: "Okuma modunu kapat" },
  };

  // ---------- reading mode: the main text of the page, on a calm page of its own ----------
  function toggleReader() {
    const open = document.getElementById("__nx_reader");
    if (open) { try { speechSynthesis.cancel(); } catch { /* none */ } open.remove(); document.documentElement.style.overflow = ""; post({ __nx: "reader", on: false }); return; }
    let best = null;
    let bestScore = 0;
    for (const el of document.querySelectorAll("article, main, [role=main], section, div")) {
      let score = 0;
      for (const p of el.querySelectorAll(":scope > p, :scope > div > p, :scope > section > p")) {
        const n = (p.textContent || "").trim().length;
        if (n > 40) score += n;
      }
      if (el.tagName === "ARTICLE" || el.tagName === "MAIN") score *= 1.25;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    if (!best || bestScore < 400) { post({ __nx: "reader", on: false, none: true }); return; }
    const body = best.cloneNode(true);
    body.querySelectorAll("script,style,link,iframe,form,nav,aside,footer,header,button,input,select,textarea,noscript,svg,video,audio,[hidden],[aria-hidden=true],[role=navigation],[role=complementary]").forEach((n) => n.remove());
    body.querySelectorAll("*").forEach((n) => {
      for (const a of [...n.attributes]) if (/^on/i.test(a.name) || a.name === "style" || a.name === "class" || a.name === "id") n.removeAttribute(a.name);
    });
    body.querySelectorAll("img").forEach((img) => {
      const src = img.currentSrc || img.src;
      if (!src || (img.naturalWidth && img.naturalWidth < 80)) img.remove(); else { img.src = src; img.removeAttribute("srcset"); img.loading = "lazy"; }
    });
    const h1 = document.querySelector("h1");
    const title = ((h1 && h1.textContent) || document.title || "").trim();
    const words = (body.textContent || "").trim().split(/\s+/).length;
    const root = document.createElement("div");
    root.id = "__nx_reader";
    const sh = root.attachShadow({ mode: "open" });
    const tr = READER_TEXT[(C.lang || navigator.language || "en").slice(0, 2)] || READER_TEXT.en;
    sh.innerHTML = "<style>:host{all:initial;position:fixed;inset:0;z-index:2147483647;overflow:auto;--bg:#f7f3ea;--fg:#262320;--mu:#8a7f70;--ln:#d6c9b4;--cd:#ece5d6;--ac:#8b4a1e;background:var(--bg);color:var(--fg);font:var(--fs,19px)/1.7 Georgia,'Iowan Old Style','Palatino Linotype',serif}" +
      ":host([data-t=light]){--bg:#fff;--fg:#1d1d1f;--mu:#6e6e73;--ln:#d2d2d7;--cd:#f2f2f5;--ac:#0b62c4}" +
      ":host([data-t=dark]){--bg:#17181b;--fg:#e4e2dd;--mu:#9a968e;--ln:#3a3b40;--cd:#25262a;--ac:#e0a36b}" +
      ".w{max-width:680px;margin:0 auto;padding:64px 22px 96px}.m{font:13px/1.4 system-ui,sans-serif;color:var(--mu);margin-bottom:28px}" +
      "h1{font-size:1.8em;line-height:1.2;margin:0 0 10px}h2,h3{line-height:1.3}img{max-width:100%;height:auto;border-radius:8px;margin:14px 0}" +
      "a{color:var(--ac)}figure{margin:18px 0}figcaption{font-size:.75em;color:var(--mu)}blockquote{border-left:3px solid var(--ln);margin:0;padding-left:18px;color:var(--mu)}" +
      "pre,code{font-size:.8em;background:var(--cd);border-radius:6px}pre{padding:12px;overflow:auto}" +
      ".bar{position:fixed;top:12px;right:12px;display:flex;gap:6px;font:13px system-ui,sans-serif}" +
      ".bar button{background:var(--cd);color:var(--fg);border:1px solid var(--ln);border-radius:999px;min-width:36px;height:34px;padding:0 12px;cursor:pointer}" +
      ".bar button:hover{border-color:var(--mu)}.bar .x{background:var(--fg);color:var(--bg);border-color:var(--fg)}" +
      "@media (max-width:600px){.w{padding-top:72px}}</style>" +
      "<div class=bar><button class=sm></button><button class=lg></button><button class=th></button><button class=sp></button><button class=x></button></div>" +
      "<div class=w><div class=m></div><h1></h1><div class=c></div></div>";
    sh.querySelector("h1").textContent = title;
    sh.querySelector(".m").textContent = location.hostname + " · " + Math.max(1, Math.round(words / 200)) + " " + tr.min;
    const btn = (cls, text, label, fn) => { const b = sh.querySelector(cls); b.textContent = text; b.title = label; b.setAttribute("aria-label", label); b.addEventListener("click", fn); return b; };
    let size = Number(localStorage.getItem("__nx_reader_fs")) || 19;
    let theme = localStorage.getItem("__nx_reader_t") || "sepia";
    const apply = () => {
      root.style.setProperty("--fs", size + "px");
      root.setAttribute("data-t", theme);
      try { localStorage.setItem("__nx_reader_fs", String(size)); localStorage.setItem("__nx_reader_t", theme); } catch { /* storage blocked */ }
    };
    btn(".sm", "A−", tr.smaller, () => { size = Math.max(14, size - 2); apply(); });
    btn(".lg", "A+", tr.larger, () => { size = Math.min(30, size + 2); apply(); });
    btn(".th", "◐", tr.theme, () => { theme = theme === "sepia" ? "light" : theme === "light" ? "dark" : "sepia"; apply(); });
    const sp = btn(".sp", "🔊", tr.listen, () => {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (synth.speaking) { synth.cancel(); sp.textContent = "🔊"; return; }
      const u = new SpeechSynthesisUtterance(title + ". " + (body.textContent || "").replace(/\s+/g, " ").trim());
      u.lang = document.documentElement.lang || navigator.language || "en";
      u.onend = u.onerror = () => { sp.textContent = "🔊"; };
      synth.speak(u);
      sp.textContent = "⏹";
    });
    if (!window.speechSynthesis) sp.remove();
    btn(".x", "✕", tr.close, toggleReader);
    apply();
    const firstH1 = body.querySelector("h1");
    if (firstH1 && (firstH1.textContent || "").trim() === title) firstH1.remove();
    sh.querySelector(".c").appendChild(body);
    document.documentElement.appendChild(root);
    document.documentElement.style.overflow = "hidden";
    post({ __nx: "reader", on: true });
  }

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
    if (!e.isTrusted || !isTabRoot || e.source !== window.parent || !e.data || typeof e.data.__nxcmd !== "string") return;
    const d = e.data;
    switch (d.__nxcmd) {
      case "reload": location.reload(); break;
      case "stop": window.stop(); post({ __nx: "loading", state: "end" }); break;
      case "find": post({ __nx: "find-result", id: d.id, ...find(String(d.q || ""), Number(d.step || 0)) }); break;
      case "find-clear": clearFind(); break;
      case "zoom": document.documentElement.style.zoom = String(Number(d.factor) || 1); break;
      case "navigate": location.replace(rw(String(d.url))); break;
      case "print": try { window.print(); } catch { /* blocked */ } break;
      case "reader": toggleReader(); break;
      case "dark": setDark(!!d.on); break;
      case "mute": setMuted(!!d.on); break;
      case "pick": startPicker(); break;
      case "info": reportNav(); break;
      case "perm-response": { const w = permWaiters.get(d.id); if (w) { permWaiters.delete(d.id); w(!!d.allow); } break; }
    }
  });
})();
