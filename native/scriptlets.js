/**
 * Scriptlets: the small in-page defences that ad-blocking filter lists ask for with `site#%#//scriptlet('name', …)`,
 * for ads that cannot be blocked by address (YouTube's video ads come from the same servers as the videos, so they are
 * removed from the player's data instead). The filter list only chooses which of these run where and with which
 * arguments; the code is NEBULA X's own (arbitrary JavaScript from a downloaded list is never run).
 *
 * It must run in the page's own JavaScript world before the page's scripts: on Android the document-start script does
 * that, on the desktop the preload passes this function to `contextBridge.executeInMainWorld`. That is why everything
 * lives inside one self-contained function (the desktop app sends its source text, not a closure).
 *
 * @param {Array<Array<string>>} list  [name, ...args] for each scriptlet that applies to this page
 * @returns {number} how many were started
 */
export function nxScriptlets(list) {
  "use strict";
  if (!Array.isArray(list) || !list.length) return 0;
  const win = window;
  const define = Object.defineProperty;
  const getDesc = Object.getOwnPropertyDescriptor;
  const apply = Reflect.apply;
  const noop = () => {};

  // ---------------------------------------------------------------- helpers
  /** '/re/flags' → RegExp; anything else matches as a plain substring; '' matches everything. */
  const toRegExp = (s) => {
    s = s == null ? "" : String(s);
    if (s === "") return /[\s\S]?/;
    const m = /^\/(.+)\/([dgimsuy]*)$/.exec(s);
    if (m) { try { return new RegExp(m[1], m[2].replace("g", "")); } catch { return null; } }
    return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  };
  /** A leading '!' inverts the match (AdGuard's syntax). */
  const matcher = (s) => {
    s = s == null ? "" : String(s);
    const invert = s.startsWith("!");
    const re = toRegExp(invert ? s.slice(1) : s);
    if (!re) return () => false;
    return (text) => re.test(String(text)) !== invert;
  };
  const urlOf = (input) => {
    try {
      if (typeof input === "string") return new URL(input, location.href).href;
      if (input instanceof URL) return input.href;
      if (input && typeof input.url === "string") return input.url;
    } catch { /* bad address */ }
    return String(input);
  };
  /**
   * Request matching: 'text' or '/re/' against the address, or "key:value" pairs (url, method, headers, body, …).
   * '*' and '' match every request.
   */
  const requestMatcher = (spec) => {
    spec = spec == null ? "" : String(spec).trim();
    if (spec === "" || spec === "*") return () => true;
    const pairs = [];
    if (/^[a-zA-Z]+:/.test(spec) && !/^https?:/.test(spec)) {
      for (const part of spec.split(/\s+(?=[a-zA-Z]+:)/)) {
        const i = part.indexOf(":");
        pairs.push([part.slice(0, i).toLowerCase(), matcher(part.slice(i + 1))]);
      }
    } else pairs.push(["url", matcher(spec)]);
    return (req) => pairs.every(([k, test]) => test(req[k] ?? ""));
  };

  const CONSTANTS = {
    undefined: () => undefined, false: () => false, true: () => true, null: () => null,
    emptyObj: () => ({}), emptyArr: () => [], noopFunc: () => noop, noopCallbackFunc: () => () => noop,
    trueFunc: () => () => true, falseFunc: () => () => false, throwFunc: () => () => { throw new Error(); },
    noopPromiseResolve: () => () => Promise.resolve(new Response()), noopPromiseReject: () => () => Promise.reject(new Error()),
    "": () => "", emptyStr: () => "", yes: () => "yes", no: () => "no", "-1": () => -1,
  };
  /** The value set-constant may give a property (AdGuard's list); null when not allowed. */
  const constantOf = (v) => {
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, v)) return { value: CONSTANTS[v]() };
    if (/^\d+$/.test(v) && Number(v) <= 32767) return { value: Number(v) };
    return null;
  };

  /**
   * Watches `owner.a.b.c`: whenever an object appears at a step of the chain, the rest of the chain is watched on it,
   * and `leaf(base, prop)` runs on the last step. Works before the page creates the objects.
   */
  const watchChain = (owner, chain, leaf) => {
    const dot = chain.indexOf(".");
    if (dot < 0) { leaf(owner, chain); return; }
    const prop = chain.slice(0, dot), rest = chain.slice(dot + 1);
    const desc = getDesc(owner, prop);
    if (desc && !desc.configurable) {
      // Cannot be watched: follow what is already there.
      const v = owner[prop];
      if (v && (typeof v === "object" || typeof v === "function")) watchChain(v, rest, leaf);
      return;
    }
    let value = owner[prop];
    const prevSet = desc && desc.set;
    const prevGet = desc && desc.get;
    if (value && (typeof value === "object" || typeof value === "function")) watchChain(value, rest, leaf);
    try {
      define(owner, prop, {
        configurable: true,
        enumerable: desc ? desc.enumerable : true,
        get() { return prevGet ? apply(prevGet, this, []) : value; },
        set(v) {
          if (prevSet) apply(prevSet, this, [v]);
          if (v === value) return;
          value = v;
          if (v && (typeof v === "object" || typeof v === "function")) watchChain(v, rest, leaf);
        },
      });
    } catch { /* frozen object */ }
  };

  /** Deletes the dotted paths in `props` from `root` ([] = every element, [-] = drop elements that have the rest). */
  const pruner = (propsToRemove, required) => {
    const parse = (s) => String(s || "").split(/\s+/).filter((p) => p && !p.startsWith("$"));
    const removes = parse(propsToRemove).map((p) => p.split("."));
    const needs = parse(required).map((p) => p.split("."));
    if (!removes.length) return null;
    const has = (obj, path, i = 0) => {
      if (i === path.length) return true;
      if (!obj || typeof obj !== "object") return false;
      const key = path[i];
      if (key === "[]" || key === "[-]") return Object.keys(obj).some((k) => has(obj[k], path, i + 1));
      return Object.prototype.hasOwnProperty.call(obj, key) && has(obj[key], path, i + 1);
    };
    const remove = (obj, path, i = 0) => {
      if (!obj || typeof obj !== "object") return false;
      const key = path[i];
      const last = i === path.length - 1;
      if (key === "[]") {
        let done = false;
        for (const k of Object.keys(obj)) if (last ? delete obj[k] : remove(obj[k], path, i + 1)) done = true;
        return done;
      }
      if (key === "[-]") {
        if (!Array.isArray(obj)) return false;
        const before = obj.length;
        for (let k = obj.length - 1; k >= 0; k--) if (last || has(obj[k], path, i + 1)) obj.splice(k, 1);
        return obj.length !== before;
      }
      if (!Object.prototype.hasOwnProperty.call(obj, key)) return false;
      if (last) { delete obj[key]; return true; }
      return remove(obj[key], path, i + 1);
    };
    return (root) => {
      try {
        if (!root || typeof root !== "object") return false;
        if (needs.length && !needs.every((p) => has(root, p))) return false;
        let changed = false;
        for (const p of removes) if (remove(root, p)) changed = true;
        return changed;
      } catch { return false; }
    };
  };

  /** fetch() wrapper chain: each handler may answer a request itself or rewrite the answer. */
  const fetchHandlers = [];
  let fetchWrapped = false;
  const wrapFetch = (handler) => {
    fetchHandlers.push(handler);
    if (fetchWrapped || typeof win.fetch !== "function") return;
    fetchWrapped = true;
    const orig = win.fetch;
    win.fetch = new Proxy(orig, {
      apply(target, thisArg, args) {
        let req;
        try {
          const input = args[0], init = args[1] || {};
          req = { url: urlOf(input), method: String(init.method || (input && input.method) || "GET").toUpperCase(), body: init.body ?? "", headers: "" };
        } catch { return apply(target, thisArg, args); }
        for (const h of fetchHandlers) {
          const early = h.answer && h.answer(req);
          if (early) return Promise.resolve(early);
        }
        const p = apply(target, thisArg, args);
        const rewriters = fetchHandlers.filter((h) => h.rewrite && h.match(req));
        if (!rewriters.length) return p;
        return p.then(async (res) => {
          let out = res;
          for (const h of rewriters) { try { out = (await h.rewrite(out)) || out; } catch { /* keep the answer */ } }
          return out;
        });
      },
    });
  };
  const jsonResponse = (res, data) => {
    const out = new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers });
    try { define(out, "url", { value: res.url }); define(out, "type", { value: res.type }); define(out, "redirected", { value: res.redirected }); } catch { /* read-only */ }
    return out;
  };
  const bodyOf = (kind) => kind === "emptyArr" ? "[]" : kind === "emptyStr" || kind === "" ? "" : "{}";

  /** XMLHttpRequest: remember each request's method and address. */
  const xhrInfo = new WeakMap();
  let xhrOpenWrapped = false;
  const watchXhrOpen = () => {
    if (xhrOpenWrapped || typeof XMLHttpRequest !== "function") return;
    xhrOpenWrapped = true;
    const proto = XMLHttpRequest.prototype;
    proto.open = new Proxy(proto.open, {
      apply(target, xhr, args) {
        try { xhrInfo.set(xhr, { method: String(args[0] || "GET").toUpperCase(), url: urlOf(args[1]), body: "", headers: "" }); } catch { /* keep going */ }
        return apply(target, xhr, args);
      },
    });
  };

  const onReady = (fn) => {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn, { once: true }); else fn();
  };
  /** Runs `fn` now, when the document is parsed, and (unless `once`) whenever the page adds elements. */
  const keepApplying = (fn, applying) => {
    const mode = String(applying || "asap stay");
    let timer = 0;
    const run = () => { try { fn(); } catch { /* page changed under us */ } };
    if (mode.includes("asap")) run();
    onReady(run);
    if (mode.includes("complete")) win.addEventListener("load", run, { once: true });
    if (!mode.includes("stay")) return;
    const start = () => {
      if (!document.documentElement) return;
      new MutationObserver(() => { if (!timer) timer = setTimeout(() => { timer = 0; run(); }, 50); })
        .observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    };
    if (document.documentElement) start(); else onReady(start);
  };

  const COOKIE_VALUES = new Set(["true", "false", "yes", "no", "y", "n", "ok", "on", "off", "accept", "accepted", "notaccepted", "reject", "rejected", "allow", "allowed", "disallow", "deny", "enable", "enabled", "disable", "disabled", "necessary", "required", "hide", "hidden", "essential", "nonessential", "checked", "unchecked", "forbidden", "forever", ""]);
  const STORAGE_VALUES = new Set(["undefined", "false", "true", "null", "emptyArr", "emptyObj", "", "yes", "no", "on", "off", "accepted", "accept", "rejected", "reject", "allowed", "denied", "forbidden", "forever"]);
  const storageValue = (v) => v === "emptyArr" ? "[]" : v === "emptyObj" ? "{}" : v;

  // ---------------------------------------------------------------- the scriptlets
  const S = {
    "set-constant"(chain, value, stack) {
      if (!chain || stack) return false;
      const c = constantOf(value == null ? "" : String(value));
      if (!c) return false;
      watchChain(win, chain, (base, prop) => {
        const desc = getDesc(base, prop);
        if (desc && !desc.configurable) return;
        // Leaves a property alone when the page's real value is of another kind (it would break the page, not ads).
        const current = base[prop];
        if (current !== undefined && current !== null && c.value !== undefined && c.value !== null && typeof current !== typeof c.value) return;
        try { define(base, prop, { configurable: true, enumerable: true, get: () => c.value, set: noop }); } catch { /* frozen */ }
      });
      return true;
    },

    "json-prune"(props, required, stack) {
      if (stack) return false;
      const prune = pruner(props, required);
      if (!prune) return false;
      JSON.parse = new Proxy(JSON.parse, { apply(t, th, a) { const r = apply(t, th, a); prune(r); return r; } });
      if (typeof Response === "function") {
        Response.prototype.json = new Proxy(Response.prototype.json, { apply(t, th, a) { return apply(t, th, a).then((r) => { prune(r); return r; }); } });
      }
      return true;
    },

    "json-prune-fetch-response"(props, required, propsToMatch, stack) {
      if (stack) return false;
      const prune = pruner(props, required);
      if (!prune) return false;
      const match = requestMatcher(propsToMatch);
      wrapFetch({
        match,
        async rewrite(res) {
          const data = await res.clone().json().catch(() => undefined);
          return data !== undefined && prune(data) ? jsonResponse(res, data) : res;
        },
      });
      return true;
    },

    "json-prune-xhr-response"(props, required, propsToMatch, stack) {
      if (stack || typeof XMLHttpRequest !== "function") return false;
      const prune = pruner(props, required);
      if (!prune) return false;
      const match = requestMatcher(propsToMatch);
      watchXhrOpen();
      const proto = XMLHttpRequest.prototype;
      const textGet = getDesc(proto, "responseText").get, respGet = getDesc(proto, "response").get;
      const cache = new WeakMap();
      const pruned = (xhr) => {
        const info = xhrInfo.get(xhr);
        if (!info || xhr.readyState !== 4 || !match(info)) return null;
        if (cache.has(xhr)) return cache.get(xhr);
        let out = null;
        try {
          const type = xhr.responseType;
          if (type === "json") { const obj = apply(respGet, xhr, []); if (prune(obj)) out = { obj, text: null }; }
          else if (type === "" || type === "text") {
            const text = apply(textGet, xhr, []);
            const obj = JSON.parse(text);
            if (prune(obj)) { const t = JSON.stringify(obj); out = { obj: t, text: t }; }
          }
        } catch { out = null; }
        cache.set(xhr, out);
        return out;
      };
      define(proto, "responseText", { configurable: true, enumerable: true, get() { const p = pruned(this); return p && p.text !== null ? p.text : apply(textGet, this, []); } });
      define(proto, "response", { configurable: true, enumerable: true, get() { const p = pruned(this); return p ? p.obj : apply(respGet, this, []); } });
      return true;
    },

    "abort-on-property-read"(chain) {
      if (!chain) return false;
      watchChain(win, chain, (base, prop) => {
        const desc = getDesc(base, prop);
        if (desc && !desc.configurable) return;
        try { define(base, prop, { configurable: true, get() { throw new ReferenceError("nx"); }, set: noop }); } catch { /* frozen */ }
      });
      return true;
    },

    "abort-on-property-write"(chain) {
      if (!chain) return false;
      watchChain(win, chain, (base, prop) => {
        const desc = getDesc(base, prop);
        if (desc && !desc.configurable) return;
        let value = base[prop];
        try { define(base, prop, { configurable: true, get: () => value, set() { throw new ReferenceError("nx"); } }); } catch { /* frozen */ }
      });
      return true;
    },

    "abort-current-inline-script"(chain, search) {
      if (!chain) return false;
      const test = search ? matcher(search) : () => true;
      const own = document.currentScript;
      const shouldAbort = () => {
        const s = document.currentScript;
        return !!s && s !== own && !s.src && s instanceof HTMLScriptElement && test(s.textContent || "");
      };
      watchChain(win, chain, (base, prop) => {
        const desc = getDesc(base, prop);
        if (desc && !desc.configurable) return;
        let value = base[prop];
        const getter = desc && desc.get, setter = desc && desc.set;
        try {
          define(base, prop, {
            configurable: true,
            get() { if (shouldAbort()) throw new ReferenceError("nx"); return getter ? apply(getter, this, []) : value; },
            set(v) { if (shouldAbort()) throw new ReferenceError("nx"); if (setter) apply(setter, this, [v]); else value = v; },
          });
        } catch { /* frozen */ }
      });
      return true;
    },

    "prevent-fetch"(propsToMatch, responseBody, responseType) {
      const match = requestMatcher(propsToMatch);
      const body = bodyOf(responseBody == null ? "emptyObj" : String(responseBody));
      wrapFetch({
        answer(req) {
          if (!match(req)) return null;
          const res = new Response(body, { status: 200, statusText: "OK", headers: { "content-type": body.startsWith("{") || body.startsWith("[") ? "application/json" : "text/plain" } });
          try { define(res, "url", { value: req.url }); if (responseType === "opaque" || responseType === "cors") define(res, "type", { value: responseType }); } catch { /* read-only */ }
          return res;
        },
      });
      return true;
    },

    "prevent-xhr"(propsToMatch, customText) {
      if (typeof XMLHttpRequest !== "function") return false;
      const match = requestMatcher(propsToMatch);
      watchXhrOpen();
      const proto = XMLHttpRequest.prototype;
      const text = customText == null ? "" : String(customText) === "emptyObj" ? "{}" : String(customText) === "emptyArr" ? "[]" : String(customText);
      proto.send = new Proxy(proto.send, {
        apply(target, xhr, args) {
          const info = xhrInfo.get(xhr);
          if (!info || !match(info)) return apply(target, xhr, args);
          // Answered here, as an empty success, without contacting the server.
          const set = (k, v) => { try { define(xhr, k, { configurable: true, value: v }); } catch { /* read-only */ } };
          set("readyState", 4); set("status", 200); set("statusText", "OK"); set("responseURL", info.url);
          set("responseText", text); set("response", xhr.responseType === "json" ? (() => { try { return JSON.parse(text || "null"); } catch { return null; } })() : text);
          setTimeout(() => {
            for (const type of ["readystatechange", "load", "loadend"]) {
              try { xhr.dispatchEvent(new Event(type)); } catch { /* gone */ }
            }
          }, 1);
          return undefined;
        },
      });
      return true;
    },

    "prevent-window-open"(match, delay, replacement) {
      // Old form: ('0' | '1', search); new form: (search, delay, replacement).
      let test;
      if (match === "0" || match === "1") { const m = matcher(delay || ""); test = match === "1" ? (u) => !m(u) : m; }
      else test = matcher(match || "");
      const decoy = () => {
        const fake = { closed: false, opener: win, close() { this.closed = true; }, focus: noop, blur: noop, postMessage: noop, location: { href: "about:blank", assign: noop, replace: noop }, document: { write: noop, writeln: noop, close: noop, open: noop } };
        return replacement === "trueFunc" ? true : fake;
      };
      win.open = new Proxy(win.open, { apply(t, th, a) { return test(urlOf(a[0] ?? "")) ? decoy() : apply(t, th, a); } });
      return true;
    },

    "prevent-setTimeout"(match, delay) { return preventTimer("setTimeout", match, delay); },
    "prevent-setInterval"(match, delay) { return preventTimer("setInterval", match, delay); },

    "adjust-setTimeout"(match, interval, boost) { return adjustTimer("setTimeout", match, interval, boost); },
    "adjust-setInterval"(match, interval, boost) { return adjustTimer("setInterval", match, interval, boost); },

    "remove-attr"(attrs, selector, applying) {
      const names = String(attrs || "").split("|").map((a) => a.trim()).filter(Boolean);
      if (!names.length) return false;
      const sel = selector || names.map((n) => `[${CSS.escape(n)}]`).join(",");
      keepApplying(() => { for (const el of document.querySelectorAll(sel)) for (const n of names) if (el.hasAttribute(n)) el.removeAttribute(n); }, applying);
      return true;
    },

    "remove-class"(classes, selector, applying) {
      const names = String(classes || "").split("|").map((a) => a.trim()).filter(Boolean);
      if (!names.length) return false;
      const sel = selector || names.map((n) => `.${CSS.escape(n)}`).join(",");
      keepApplying(() => { for (const el of document.querySelectorAll(sel)) el.classList.remove(...names); }, applying);
      return true;
    },

    "set-cookie"(name, value, path) {
      const v = value == null ? "" : String(value);
      if (!name || !(COOKIE_VALUES.has(v.toLowerCase()) || (/^\d+$/.test(v) && Number(v) <= 32767))) return false;
      const p = path === "none" ? "" : "; path=/";
      const pair = `${encodeURIComponent(name)}=${encodeURIComponent(v)}`;
      if (!document.cookie.split(/;\s*/).includes(pair)) document.cookie = pair + p;
      return true;
    },

    "set-local-storage-item"(key, value) { return setStorage(() => win.localStorage, key, value); },
    "set-session-storage-item"(key, value) { return setStorage(() => win.sessionStorage, key, value); },
  };

  function preventTimer(kind, match, delay) {
    const test = matcher(match || "");
    const delayTest = delay == null || delay === "" ? () => true : String(delay).startsWith("!") ? (d) => String(d) !== String(delay).slice(1) : (d) => String(d) === String(delay);
    win[kind] = new Proxy(win[kind], {
      apply(t, th, a) {
        const cb = a[0];
        let text = "";
        try { text = typeof cb === "function" ? Function.prototype.toString.call(cb) : String(cb); } catch { /* opaque */ }
        if (test(text) && delayTest(a[1] ?? 0)) a = [noop, ...a.slice(1)];
        return apply(t, th, a);
      },
    });
    return true;
  }

  function adjustTimer(kind, match, interval, boost) {
    const test = matcher(match || "");
    const wanted = interval == null || interval === "" ? 1000 : Number(interval);
    let factor = boost == null || boost === "" ? 0.05 : Number(boost);
    if (!(factor > 0) || !Number.isFinite(factor)) return false;
    factor = Math.min(50, Math.max(0.001, factor));
    win[kind] = new Proxy(win[kind], {
      apply(t, th, a) {
        const cb = a[0];
        let text = "";
        try { text = typeof cb === "function" ? Function.prototype.toString.call(cb) : String(cb); } catch { /* opaque */ }
        if (test(text) && Number(a[1]) === wanted) a = [cb, Math.round(wanted * factor), ...a.slice(2)];
        return apply(t, th, a);
      },
    });
    return true;
  }

  function setStorage(store, key, value) {
    const v = value == null ? "" : String(value);
    if (!key) return false;
    try {
      const s = store();
      if (v === "$remove$") { s.removeItem(key); return true; }
      if (!(STORAGE_VALUES.has(v) || (/^\d+$/.test(v) && Number(v) <= 32767))) return false;
      s.setItem(key, storageValue(v));
      return true;
    } catch { return false; }
  }

  let started = 0;
  for (const item of list) {
    if (!Array.isArray(item) || typeof item[0] !== "string") continue;
    const run = Object.prototype.hasOwnProperty.call(S, item[0]) ? S[item[0]] : null;
    if (!run) continue;
    try { if (run(...item.slice(1).map((a) => (a == null ? "" : String(a))))) started++; } catch { /* one scriptlet failing must not stop the others */ }
  }
  return started;
}

/** Names of the scriptlets above: the filter engines keep only rules for these. */
export const SCRIPTLET_NAMES = [
  "set-constant", "json-prune", "json-prune-fetch-response", "json-prune-xhr-response", "abort-on-property-read",
  "abort-on-property-write", "abort-current-inline-script", "prevent-fetch", "prevent-xhr", "prevent-window-open",
  "prevent-setTimeout", "prevent-setInterval", "adjust-setTimeout", "adjust-setInterval", "remove-attr", "remove-class",
  "set-cookie", "set-local-storage-item", "set-session-storage-item",
];
