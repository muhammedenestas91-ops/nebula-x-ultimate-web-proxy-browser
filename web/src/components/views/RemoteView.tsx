import { useEffect, useRef, useState } from "react";
import { Cpu, Loader2, WifiOff } from "lucide-react";
import { capFor, registerView, onPageNav, onPageLoaded } from "../../lib/actions.ts";
import { remoteClient } from "../../lib/remote.ts";
import { registerRemoteDownload, startDownload } from "../../lib/downloads.ts";
import { dispatchShortcut } from "../../lib/shortcuts.ts";
import { getState, patchUI, setState, updateTab, type Tab } from "../../lib/store.ts";
import { tr } from "../../lib/i18n.ts";

export function RemoteView({ tab, visible }: { tab: Tab; visible: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cap = capFor(tab);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const firstNav = useRef(tab.navNonce);
  const [frames, setFrames] = useState(0);
  const [fps, setFps] = useState(0);
  const [connected, setConnected] = useState(true);
  const [engineInfo, setEngineInfo] = useState<{ engine: string; version: string } | null>(null);
  const size = useRef({ w: 1280, h: 800 });
  const frameCount = useRef(0);
  const hadDisconnect = useRef(false);

  const client = cap ? remoteClient(cap) : null;
  const send = (m: object) => client?.send({ tab: tab.id, ...m });

  useEffect(() => {
    if (!client || !wrap.current) return;
    const r = wrap.current.getBoundingClientRect();
    size.current = { w: Math.max(320, Math.round(r.width)), h: Math.max(240, Math.round(r.height)) };
    let drawing = false;
    let pending: Blob | null = null;
    const draw = async (blob: Blob) => {
      if (drawing) { pending = blob; return; } // drop intermediate frames, keep latest
      drawing = true;
      try {
        const bmp = await createImageBitmap(blob);
        const c = canvas.current;
        if (c) {
          if (c.width !== bmp.width || c.height !== bmp.height) { c.width = bmp.width; c.height = bmp.height; }
          c.getContext("2d")!.drawImage(bmp, 0, 0);
        }
        bmp.close();
        frameCount.current++;
      } catch { /* corrupt frame */ }
      drawing = false;
      if (pending) { const p = pending; pending = null; void draw(p); }
    };
    const off = client.onTab(tab.id, (m) => {
      const t = tabRef.current;
      switch (m.t) {
        case "opened": setEngineInfo({ engine: m.engine, version: m.version }); updateTab(t.id, { remoteEngine: `${m.engine} ${m.version}` }); break;
        case "nav":
          if (m.url && m.url !== "about:blank") onPageNav(t.id, { url: m.url, title: m.title, favicon: m.favicon });
          if (m.loading) updateTab(t.id, (x) => ({ status: { ...x.status, loading: true, error: null } }));
          else {
            onPageLoaded(t.id, true, m.timing ?? undefined);
            if (m.challenge) updateTab(t.id, (x) => ({ status: { ...x.status, challenge: true } }));
          }
          break;
        case "error": updateTab(t.id, (x) => ({ status: { ...x.status, loading: false, error: { kind: "remote", message: m.message } } })); break;
        case "dialog": patchUI({ dialog: { tabId: t.id, kind: m.kind, message: m.message, defaultValue: m.defaultValue } }); break;
        case "find-result": patchUI({ findResult: { count: m.count, index: m.index } }); break;
        case "download":
          if (m.state === "remote-progress") registerRemoteDownload(m.id, m.filename, m.url ?? "", t.incognito);
          else if (m.state === "remote-ready") void startDownload(getState().downloads.find((d) => d.id === m.id)?.url || m.filename, { incognito: t.incognito, filename: m.filename, remoteId: m.id, existingId: m.id });
          else if (m.state === "failed") setState((s) => ({ ...s, downloads: s.downloads.map((d) => (d.id === m.id ? { ...d, state: "failed", error: m.error } : d)) }));
          break;
      }
    }, (blob) => void draw(blob));
    const offAny = client.onAny((m) => {
      if (m.t === "connected") {
        setConnected(true);
        if (hadDisconnect.current) { // re-attach after a reconnect (the server kept the page)
          hadDisconnect.current = false;
          send({ t: "open", url: tabRef.current.url, engine: tabRef.current.engine, w: size.current.w, h: size.current.h, dpr: devicePixelRatio });
          if (getState().activeId === tab.id) send({ t: "show" });
        }
      }
      if (m.t === "disconnected") { setConnected(false); hadDisconnect.current = true; }
      if (m.t === "crashed") updateTab(tab.id, (x) => ({ status: { ...x.status, error: { kind: "remote", message: tr("The remote browser process restarted. Reload the page.") } } }));
    });
    send({ t: "open", url: tab.url, engine: tab.engine, w: size.current.w, h: size.current.h, dpr: devicePixelRatio });
    const fpsTimer = window.setInterval(() => { setFps(frameCount.current); setFrames((f) => f + frameCount.current); frameCount.current = 0; }, 1000);
    const ro = new ResizeObserver(() => {
      const rr = wrap.current?.getBoundingClientRect();
      if (!rr || rr.width < 50) return;
      const w = Math.round(rr.width), h = Math.round(rr.height);
      if (Math.abs(w - size.current.w) < 4 && Math.abs(h - size.current.h) < 4) return;
      size.current = { w, h };
      window.clearTimeout((ro as any)._t);
      (ro as any)._t = window.setTimeout(() => send({ t: "resize", w, h }), 150);
    });
    ro.observe(wrap.current);
    return () => { off(); offAny(); ro.disconnect(); window.clearInterval(fpsTimer); send({ t: "close" }); };
  }, [cap]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { send({ t: visible ? "show" : "hide" }); }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab.navNonce === firstNav.current) return;
    if (tab.navKind === "reload") send({ t: "reload" });
    else if (tab.url) send({ t: "nav", url: tab.url });
  }, [tab.navNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => registerView(tab.id, {
    back: () => send({ t: "back" }), forward: () => send({ t: "forward" }), reload: () => send({ t: "reload" }), stop: () => send({ t: "stop" }),
    find: (q, step) => send({ t: "find", q, step, id: Date.now() }), findClear: () => {}, zoom: (f) => send({ t: "zoom", factor: f }),
  }), [tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- input forwarding ----------
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let raf = 0;
    let lastMove: { x: number; y: number } | null = null;
    const pt = (e: { clientX: number; clientY: number }) => {
      const r = c.getBoundingClientRect();
      return { x: Math.round(((e.clientX - r.left) / r.width) * size.current.w), y: Math.round(((e.clientY - r.top) / r.height) * size.current.h) };
    };
    const move = (e: PointerEvent) => {
      lastMove = pt(e);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (lastMove) send({ t: "mouse", kind: "move", ...lastMove }); });
    };
    const down = (e: PointerEvent) => { c.focus(); c.setPointerCapture(e.pointerId); send({ t: "mouse", kind: "down", button: e.button, count: e.detail || 1, ...pt(e) }); e.preventDefault(); };
    const up = (e: PointerEvent) => { send({ t: "mouse", kind: "up", button: e.button, count: e.detail || 1, ...pt(e) }); };
    const wheel = (e: WheelEvent) => { e.preventDefault(); send({ t: "wheel", dx: e.deltaX, dy: e.deltaY, ...pt(e) }); };
    const key = (e: KeyboardEvent) => {
      if (e.type === "keydown" && dispatchShortcut({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey })) { e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") return; // let paste event deliver text
      e.preventDefault();
      send({ t: "key", kind: e.type === "keydown" ? "down" : "up", key: e.key });
    };
    const paste = (e: ClipboardEvent) => { const text = e.clipboardData?.getData("text/plain"); if (text) { e.preventDefault(); send({ t: "text", text }); } };
    const ctx = (e: Event) => e.preventDefault();
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointerup", up);
    c.addEventListener("wheel", wheel, { passive: false });
    c.addEventListener("keydown", key);
    c.addEventListener("keyup", key);
    c.addEventListener("paste", paste);
    c.addEventListener("contextmenu", ctx);
    return () => {
      cancelAnimationFrame(raf);
      c.removeEventListener("pointermove", move); c.removeEventListener("pointerdown", down); c.removeEventListener("pointerup", up);
      c.removeEventListener("wheel", wheel); c.removeEventListener("keydown", key); c.removeEventListener("keyup", key);
      c.removeEventListener("paste", paste); c.removeEventListener("contextmenu", ctx);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden bg-[#111]" style={{ visibility: visible ? "visible" : "hidden" }} data-testid={`frame-${tab.id}`} data-mode="remote">
      <canvas ref={canvas} tabIndex={0} aria-label="Remote browser page" className="block h-full w-full touch-none outline-none" style={{ cursor: "default" }} />
      {frames === 0 && fps === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted">
          <div className="flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> Starting remote {tab.engine === "auto" ? "browser" : tab.engine}…</div>
        </div>
      )}
      {!connected && (
        <div className="absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-red-500/20 py-1 text-xs text-red-200"><WifiOff size={13} /> Remote browser connection lost — reconnecting…
          <button className="underline" onClick={() => client?.reconnect()}>Retry now</button></div>
      )}
      {visible && engineInfo && (
        <div className="pointer-events-none absolute bottom-2 right-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 font-mono text-[10px] text-white/80">
          <Cpu size={11} /> {engineInfo.engine} {engineInfo.version} · {fps} fps{client?.latencyMs != null ? ` · ${client.latencyMs} ms RTT` : ""}
        </div>
      )}
    </div>
  );
}
