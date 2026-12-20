/** In-page find for same-origin documents (Compatibility frames). */
const state = new WeakMap<Window, { q: string; ranges: Range[]; index: number }>();

export function findInWindow(win: Window, q: string, step: number): { count: number; index: number } {
  const doc = win.document;
  const W = win as any;
  let st = state.get(win);
  if (!st || st.q !== q || step === 0) {
    st = { q, ranges: [], index: 0 };
    state.set(win, st);
    if (q) {
      const needle = q.toLowerCase();
      const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      let n: Node | null;
      while ((n = walker.nextNode()) && st.ranges.length < 2000) {
        const hay = (n.nodeValue ?? "").toLowerCase();
        let i = hay.indexOf(needle);
        while (i >= 0 && st.ranges.length < 2000) {
          const r = doc.createRange();
          r.setStart(n, i); r.setEnd(n, i + needle.length);
          st.ranges.push(r);
          i = hay.indexOf(needle, i + needle.length);
        }
      }
    }
  } else if (st.ranges.length) {
    st.index = (st.index + step + st.ranges.length) % st.ranges.length;
  }
  if (!st.ranges.length) { clearFind(win); return { count: 0, index: 0 }; }
  const active = st.ranges[st.index];
  if (W.CSS?.highlights && W.Highlight) {
    if (!doc.getElementById("__nx_find_style")) {
      const s = doc.createElement("style");
      s.id = "__nx_find_style";
      s.textContent = "::highlight(nx-find){background:#ffe066;color:#000}::highlight(nx-find-active){background:#ff8c00;color:#000}";
      (doc.head ?? doc.documentElement).appendChild(s);
    }
    W.CSS.highlights.set("nx-find", new W.Highlight(...st.ranges));
    W.CSS.highlights.set("nx-find-active", new W.Highlight(active));
  }
  active.startContainer.parentElement?.scrollIntoView({ block: "center" });
  return { count: st.ranges.length, index: st.index };
}

export function clearFind(win: Window) {
  state.delete(win);
  const W = win as any;
  W.CSS?.highlights?.delete("nx-find");
  W.CSS?.highlights?.delete("nx-find-active");
}
