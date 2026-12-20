/* Remote Browser client: one WebSocket per browsing context (cap), multiplexed
 * by tab id. Binary messages are frames: [idLen][tab id][JPEG]. */
type Handler = (msg: any) => void;
type FrameHandler = (jpeg: Blob) => void;

export class RemoteClient {
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  private handlers = new Map<string, Handler>();
  private frames = new Map<string, FrameHandler>();
  private global = new Set<Handler>();
  private retry = 0;
  private closed = false;
  latencyMs: number | null = null;
  private pingTimer: number | undefined;

  constructor(private cap: string) { this.connect(); }

  private connect() {
    const url = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/rb/ws?cap=${encodeURIComponent(this.cap)}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      for (const m of this.queue.splice(0)) ws.send(m);
      for (const h of this.global) h({ t: "connected" });
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.send({ t: "ping", at: performance.now() }), 5000);
    };
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        let m: any;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === "pong") { this.latencyMs = Math.round(performance.now() - m.at); return; }
        if (m.tab && this.handlers.has(m.tab)) this.handlers.get(m.tab)!(m);
        for (const h of this.global) h(m);
        return;
      }
      const buf = new Uint8Array(e.data as ArrayBuffer);
      const len = buf[0];
      const id = new TextDecoder().decode(buf.subarray(1, 1 + len));
      this.frames.get(id)?.(new Blob([buf.subarray(1 + len)], { type: "image/jpeg" }));
    };
    ws.onclose = () => {
      window.clearInterval(this.pingTimer);
      for (const h of this.global) h({ t: "disconnected" });
      if (this.closed) return;
      // bounded exponential backoff (no infinite hammering)
      if (this.retry > 8) return;
      const delay = Math.min(15_000, 500 * 2 ** this.retry++);
      window.setTimeout(() => this.connect(), delay);
    };
  }

  send(msg: object) {
    const s = JSON.stringify(msg);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else if (this.queue.length < 200) this.queue.push(s);
  }
  reconnect() { if (this.ws?.readyState !== WebSocket.OPEN) { this.retry = 0; this.connect(); } }
  onTab(tab: string, h: Handler, f: FrameHandler) {
    this.handlers.set(tab, h); this.frames.set(tab, f);
    return () => { if (this.handlers.get(tab) === h) { this.handlers.delete(tab); this.frames.delete(tab); } };
  }
  onAny(h: Handler) { this.global.add(h); return () => this.global.delete(h); }
  get connected() { return this.ws?.readyState === WebSocket.OPEN; }
}

const clients = new Map<string, RemoteClient>();
const popupHandlers = new Set<(msg: any, cap: string) => void>();
/** Popups opened by pages inside the remote browser (window.open / target=_blank). */
export function onRemotePopup(h: (msg: any, cap: string) => void) { popupHandlers.add(h); return () => popupHandlers.delete(h); }
export function remoteClient(cap: string): RemoteClient {
  let c = clients.get(cap);
  if (!c) {
    c = new RemoteClient(cap); clients.set(cap, c);
    c.onAny((m) => { if (m.t === "popup") for (const h of popupHandlers) h(m, cap); });
  }
  return c;
}
