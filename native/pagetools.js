/**
 * Page tools of the native NEBULA X apps, run inside each page: dark colours, reading mode, element picker,
 * mute and sound reporting, picture-in-picture button and browser shortcuts typed while the page has focus.
 *
 * Desktop: bundled into the page preload (Electron's isolated world: the page's own scripts cannot see or call it).
 * Android: injected into the page by the app (see android/browser).
 *
 * `post(message)` sends an event to the app. The same behaviour as the website's runtime (server/public/runtime.js),
 * without anything proxy-related.
 */

const TEXT = {
  en: { pick: "Click an element to hide it · Esc to cancel", pip: "Picture-in-picture", min: "min read", smaller: "Smaller text", larger: "Larger text", theme: "Colours", listen: "Read aloud", close: "Close reading mode" },
  tr: { pick: "Gizlemek için bir öğeye dokun · Esc: iptal", pip: "Resim içinde resim", min: "dk okuma", smaller: "Yazıyı küçült", larger: "Yazıyı büyüt", theme: "Renkler", listen: "Sesli oku", close: "Okuma modunu kapat" },
};
const words = (lang) => TEXT[String(lang || navigator.language || "en").slice(0, 2)] || TEXT.en;

export function createPageTools(post) {
  let lang = "en";

  // ---------- sound ----------
  let tabMuted = false;
  let audioTimer = 0;
  let lastAudible = false;
  const mutedByTab = new WeakSet();
  const muteEl = (m) => { if (!m.muted) { m.muted = true; mutedByTab.add(m); } };
  const reportAudio = () => {
    clearTimeout(audioTimer);
    audioTimer = setTimeout(() => {
      let audible = false;
      for (const m of document.querySelectorAll("video, audio")) {
        if (!m.paused && !m.ended && m.readyState > 2 && m.volume > 0 && (!m.muted || tabMuted)) { audible = true; break; }
      }
      if (audible !== lastAudible) { lastAudible = audible; post({ type: "audio", audible }); }
    }, 150);
  };
  for (const ev of ["play", "playing", "pause", "ended", "volumechange", "emptied"]) {
    document.addEventListener(ev, (e) => {
      const t = e.target;
      if (ev === "play" && tabMuted && t && "muted" in t) muteEl(t);
      reportAudio();
    }, true);
  }
  function setMuted(on) {
    tabMuted = on;
    for (const m of document.querySelectorAll("video, audio")) {
      if (on) muteEl(m);
      else if (mutedByTab.has(m)) { m.muted = false; mutedByTab.delete(m); }
    }
    reportAudio();
  }

  // ---------- dark colours ----------
  function setDark(on) {
    let st = document.getElementById("__nx_dark");
    if (!on) { if (st) st.remove(); return; }
    if (st) return;
    st = document.createElement("style");
    st.id = "__nx_dark";
    st.textContent = "html{filter:invert(1) hue-rotate(180deg)!important;background:#fff!important}" +
      ":is(img,video,picture,canvas,embed,object,iframe,svg image,[style*='background-image']):not(:is(picture,[style*='background-image'],video) *){filter:invert(1) hue-rotate(180deg)!important}" +
      "#__nx_reader{filter:invert(1) hue-rotate(180deg)!important}";
    const add = () => (document.head || document.documentElement).appendChild(st);
    if (document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add, { once: true });
  }

  // ---------- element picker ----------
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
    tip.textContent = words(lang).pick;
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
      post({ type: "picked", selector: sel });
    };
    const key = (e) => { if (e.key === "Escape") { stop(e); done(); } };
    addEventListener("mousemove", aim, true); addEventListener("pointerdown", down, true);
    addEventListener("click", click, true); addEventListener("keydown", key, true);
  }

  // ---------- picture-in-picture button on videos ----------
  if (document.pictureInPictureEnabled) {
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
        const label = words(lang).pip;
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

  // ---------- reading mode ----------
  function toggleReader() {
    const open = document.getElementById("__nx_reader");
    if (open) { try { speechSynthesis.cancel(); } catch { /* none */ } open.remove(); document.documentElement.style.overflow = ""; post({ type: "reader", on: false }); return; }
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
    if (!best || bestScore < 400) { post({ type: "reader", on: false, none: true }); return; }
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
    const count = (body.textContent || "").trim().split(/\s+/).length;
    const root = document.createElement("div");
    root.id = "__nx_reader";
    const sh = root.attachShadow({ mode: "closed" });
    const t = words(lang);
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
    sh.querySelector(".m").textContent = location.hostname + " · " + Math.max(1, Math.round(count / 200)) + " " + t.min;
    const btn = (cls, text, label, fn) => { const b = sh.querySelector(cls); b.textContent = text; b.title = label; b.setAttribute("aria-label", label); b.addEventListener("click", fn); return b; };
    let size = 19;
    let theme = "sepia";
    try { size = Number(localStorage.getItem("__nx_reader_fs")) || 19; theme = localStorage.getItem("__nx_reader_t") || "sepia"; } catch { /* storage blocked */ }
    const apply = () => {
      root.style.setProperty("--fs", size + "px");
      root.setAttribute("data-t", theme);
      try { localStorage.setItem("__nx_reader_fs", String(size)); localStorage.setItem("__nx_reader_t", theme); } catch { /* storage blocked */ }
    };
    btn(".sm", "A−", t.smaller, () => { size = Math.max(14, size - 2); apply(); });
    btn(".lg", "A+", t.larger, () => { size = Math.min(30, size + 2); apply(); });
    btn(".th", "◐", t.theme, () => { theme = theme === "sepia" ? "light" : theme === "light" ? "dark" : "sepia"; apply(); });
    const sp = btn(".sp", "🔊", t.listen, () => {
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
    btn(".x", "✕", t.close, toggleReader);
    apply();
    const firstH1 = body.querySelector("h1");
    if (firstH1 && (firstH1.textContent || "").trim() === title) firstH1.remove();
    sh.querySelector(".c").appendChild(body);
    document.documentElement.appendChild(root);
    document.documentElement.style.overflow = "hidden";
    post({ type: "reader", on: true });
  }

  return {
    setLang(l) { lang = l === "tr" ? "tr" : "en"; },
    dark: setDark,
    mute: setMuted,
    pick(l) { if (l) lang = l; startPicker(); },
    reader(l) { if (l) lang = l; toggleReader(); },
  };
}

const editing = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));

/**
 * Browser shortcuts that a page may use for itself (Ctrl+F in a web editor, …): they reach the browser only when the
 * page did not handle the key and the focus is not in a text field. `reserved` adds the keys browsers always keep
 * (new/close tab, reload, …) for apps that cannot take them before the page (Android).
 */
export function forwardBrowserKeys(post, { reserved = false } = {}) {
  const send = (e) => { e.preventDefault(); post({ type: "key", key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey }); };
  if (reserved) {
    window.addEventListener("keydown", (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if ((mod && !e.altKey && ["t", "w", "r", "tab", "1", "2", "3", "4", "5", "6", "7", "8", "9"].includes(k)) || (mod && e.shiftKey && (k === "t" || k === "n")) || k === "f5") send(e);
    }, true);
  }
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || editing(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if ((mod && !e.altKey && ["l", "f", "d", "h", "j", "p", "=", "+", "-", "0"].includes(k)) || (mod && e.shiftKey && (k === "a" || k === "b")) || (e.altKey && !mod && (k === "arrowleft" || k === "arrowright")) || k === "f9") send(e);
  });
}
