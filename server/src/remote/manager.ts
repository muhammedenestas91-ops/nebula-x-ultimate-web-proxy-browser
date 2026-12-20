import { existsSync, mkdirSync, rmSync, createReadStream, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit, type Browser, type BrowserContext, type BrowserType, type CDPSession, type Dialog, type Page } from "playwright-core";
import type { WebSocket } from "ws";
import type { Hypercore } from "../hypercore.js";
import type { GuardProxy } from "../security/guardProxy.js";
import { validateTargetUrl } from "../security/url.js";

export type EngineId = "chromium" | "firefox" | "webkit";
const TYPES: Record<EngineId, BrowserType> = { chromium, firefox, webkit };

export interface EngineInfo { id: EngineId; available: boolean; streaming: "cdp-screencast" | "screenshot-poll"; reason?: string; version?: string }

interface RemoteTab {
  id: string;
  page: Page;
  cdp: CDPSession | null;
  streaming: boolean;
  pollTimer: NodeJS.Timeout | null;
  width: number;
  height: number;
  pendingDialog: Dialog | null;
}

interface RemoteCtx {
  key: string;
  cap: string;
  engine: EngineId;
  context: BrowserContext;
  creating: number;          // pages being created by us right now
  tabs: Map<string, RemoteTab>;
  proxyUser: string;
  lastUsed: number;
  clients: Set<WebSocket>;
  saveTimer: NodeJS.Timeout;
}

interface DownloadRecord { id: string; cap: string; file: string; filename: string; size: number; done: boolean; error?: string; createdAt: number }

/**
 * Remote Browser mode: real browser engines run on the server (Playwright).
 *  - One browser process per engine, reused (contexts per session).
 *  - One isolated BrowserContext per (session context, engine).
 *  - Frames are streamed as JPEG over WebSocket with ack-based backpressure.
 */
export class RemoteManager {
  private browsers = new Map<EngineId, Promise<Browser>>();
  private ctxs = new Map<string, RemoteCtx>();
  private pending = new Map<string, Promise<RemoteCtx>>();
  readonly downloads = new Map<string, DownloadRecord>();
  private downloadDir = path.join(os.tmpdir(), `nebula-dl-${process.pid}`);
  private engineCache: EngineInfo[] | null = null;

  constructor(private core: Hypercore, private guard: GuardProxy) {
    mkdirSync(this.downloadDir, { recursive: true });
    const t = setInterval(() => this.sweep(), 30_000);
    t.unref();
  }

  engines(): EngineInfo[] {
    if (this.engineCache) return this.engineCache;
    this.engineCache = (Object.keys(TYPES) as EngineId[]).map((id) => {
      if (!this.core.config.remote.enabled) return { id, available: false, streaming: "screenshot-poll", reason: "Remote browser disabled by configuration" };
      let exe = "";
      try { exe = TYPES[id].executablePath(); } catch (e: any) { return { id, available: false, streaming: id === "chromium" ? "cdp-screencast" : "screenshot-poll", reason: String(e?.message ?? e).split("\n")[0] }; }
      const ok = !!exe && existsSync(exe);
      return { id, available: ok, streaming: id === "chromium" ? "cdp-screencast" : "screenshot-poll", reason: ok ? undefined : `Browser binary not installed on this server (${exe})` };
    });
    return this.engineCache;
  }

  resolveEngine(requested: string): EngineId | null {
    const list = this.engines();
    if (requested === "auto" || !requested) return list.find((e) => e.available)?.id ?? null;
    const e = list.find((x) => x.id === requested);
    return e?.available ? e.id : null;
  }

  private browser(engine: EngineId): Promise<Browser> {
    let p = this.browsers.get(engine);
    if (!p) {
      const args = engine === "chromium"
        ? ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=DnsOverHttps", "--disable-dev-shm-usage", "--no-first-run"]
        : [];
      p = TYPES[engine].launch({
        headless: this.core.config.remote.headless,
        args,
        // A placeholder global proxy; every context sets its own authenticated proxy.
        proxy: { server: `http://127.0.0.1:${this.guard.port}` },
        firefoxUserPrefs: engine === "firefox" ? { "media.peerconnection.enabled": false, "network.dns.disablePrefetch": true } : undefined,
      });
      p.then((b) => b.on("disconnected", () => { this.browsers.delete(engine); this.dropEngine(engine); }), () => this.browsers.delete(engine));
      this.browsers.set(engine, p);
    }
    return p;
  }

  private dropEngine(engine: EngineId) {
    for (const [k, c] of this.ctxs) if (c.engine === engine) { clearInterval(c.saveTimer); this.ctxs.delete(k); for (const ws of c.clients) send(ws, { t: "crashed", engine }); }
  }

  async context(cap: string, engine: EngineId, dpr: number): Promise<RemoteCtx> {
    const key = `${cap}:${engine}`;
    const existing = this.ctxs.get(key);
    if (existing) { existing.lastUsed = Date.now(); return existing; }
    const pend = this.pending.get(key);
    if (pend) return pend;
    const p = (async () => {
      if (this.ctxs.size >= this.core.config.remote.maxContexts) {
        const oldest = [...this.ctxs.values()].filter((c) => c.clients.size === 0).sort((a, b) => a.lastUsed - b.lastUsed)[0];
        if (!oldest) throw new Error("Remote browser capacity reached on this server. Try again later.");
        await this.closeContext(oldest);
      }
      const browser = await this.browser(engine);
      const proxy = this.guard.register(cap);
      const saved = this.core.sessions.loadRemoteState(cap, engine);
      const context = await browser.newContext({
        proxy: { server: proxy.server, username: proxy.username, password: proxy.password },
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: Math.min(2, Math.max(1, dpr || 1)),
        acceptDownloads: true,
        storageState: saved ? JSON.parse(saved) : undefined,
        serviceWorkers: "allow",
      });
      const ctx: RemoteCtx = {
        key, cap, engine, context, tabs: new Map(), creating: 0, proxyUser: proxy.username, lastUsed: Date.now(), clients: new Set(),
        saveTimer: setInterval(() => this.persist(ctx).catch(() => {}), 60_000),
      };
      ctx.saveTimer.unref();
      context.on("page", async (page) => {
        // Popups opened by sites become new NEBULA tabs. Pages we create ourselves
        // also fire this event (before newPage() resolves): those have no opener.
        const opener = await page.opener().catch(() => null);
        if (!opener && ctx.creating > 0) return;
        if ([...ctx.tabs.values()].some((t) => t.page === page)) return;
        const id = "rp-" + randomBytes(6).toString("hex");
        this.adoptPage(ctx, id, page, 1280, 800);
        for (const ws of ctx.clients) send(ws, { t: "popup", tab: id, engine, url: page.url() });
      });
      this.ctxs.set(key, ctx);
      return ctx;
    })();
    this.pending.set(key, p);
    try { return await p; } finally { this.pending.delete(key); }
  }

  private adoptPage(ctx: RemoteCtx, id: string, page: Page, width: number, height: number): RemoteTab {
    const tab: RemoteTab = { id, page, cdp: null, streaming: false, pollTimer: null, width, height, pendingDialog: null };
    ctx.tabs.set(id, tab);
    const emit = (msg: Record<string, unknown>) => { for (const ws of ctx.clients) send(ws, { ...msg, tab: id }); };
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) emit({ t: "nav", url: page.url(), loading: true }); });
    page.on("domcontentloaded", async () => emit({ t: "nav", url: page.url(), title: await page.title().catch(() => ""), loading: true }));
    page.on("load", async () => {
      const title = await page.title().catch(() => "");
      const timing = await page.evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        return n ? { ttfb: Math.round(n.responseStart - n.requestStart), dcl: Math.round(n.domContentLoadedEventEnd - n.startTime), load: Math.round(n.loadEventStart - n.startTime) } : null;
      }).catch(() => null);
      const favicon = await page.evaluate(() => (document.querySelector('link[rel~="icon"]') as HTMLLinkElement | null)?.href ?? new URL("/favicon.ico", location.href).href).catch(() => null);
      const challenge = await page.evaluate(() => !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, #captcha-form')).catch(() => false);
      emit({ t: "nav", url: page.url(), title, favicon, loading: false, timing, challenge, canGoBack: true });
    });
    page.on("dialog", (d) => {
      tab.pendingDialog = d;
      emit({ t: "dialog", kind: d.type(), message: d.message(), defaultValue: d.defaultValue() });
    });
    page.on("close", () => { this.stopStream(tab); ctx.tabs.delete(id); emit({ t: "closed" }); });
    page.on("crash", () => emit({ t: "error", message: "The remote page crashed." }));
    page.on("download", (dl) => this.handleDownload(ctx, id, dl));
    return tab;
  }

  private async handleDownload(ctx: RemoteCtx, tabId: string, dl: import("playwright-core").Download) {
    const id = randomBytes(10).toString("base64url");
    const filename = dl.suggestedFilename().replace(/[\\/]/g, "_") || "download";
    const file = path.join(this.downloadDir, id);
    const rec: DownloadRecord = { id, cap: ctx.cap, file, filename, size: 0, done: false, createdAt: Date.now() };
    this.downloads.set(id, rec);
    for (const ws of ctx.clients) send(ws, { t: "download", tab: tabId, id, filename, url: dl.url(), state: "remote-progress" });
    try {
      await dl.saveAs(file);
      rec.size = statSync(file).size;
      if (rec.size > this.core.config.remote.maxDownloadBytes) { rmSync(file, { force: true }); throw new Error("Download exceeds the server limit"); }
      rec.done = true;
      for (const ws of ctx.clients) send(ws, { t: "download", tab: tabId, id, filename, size: rec.size, state: "remote-ready" });
    } catch (e: any) {
      rec.error = String(e?.message ?? e);
      for (const ws of ctx.clients) send(ws, { t: "download", tab: tabId, id, filename, state: "failed", error: rec.error });
    }
  }

  openDownload(id: string, cap: string) {
    const rec = this.downloads.get(id);
    if (!rec || rec.cap !== cap || !rec.done) return null;
    return { stream: createReadStream(rec.file), filename: rec.filename, size: rec.size };
  }

  private async persist(ctx: RemoteCtx) {
    const state = await ctx.context.storageState();
    this.core.sessions.saveRemoteState(ctx.cap, ctx.engine, JSON.stringify(state));
  }

  private async closeContext(ctx: RemoteCtx) {
    clearInterval(ctx.saveTimer);
    this.ctxs.delete(ctx.key);
    for (const t of ctx.tabs.values()) this.stopStream(t);
    await this.persist(ctx).catch(() => {});
    await ctx.context.close().catch(() => {});
    this.guard.unregister(ctx.proxyUser);
  }

  async closeAllFor(cap: string) {
    for (const c of [...this.ctxs.values()]) if (c.cap === cap) {
      clearInterval(c.saveTimer);
      this.ctxs.delete(c.key);
      await c.context.close().catch(() => {});
      this.guard.unregister(c.proxyUser);
    }
    this.core.sessions.clearRemoteState(cap);
    for (const [id, d] of this.downloads) if (d.cap === cap) { rmSync(d.file, { force: true }); this.downloads.delete(id); }
  }

  private sweep() {
    const now = Date.now();
    for (const c of [...this.ctxs.values()]) {
      if (c.clients.size === 0 && now - c.lastUsed > this.core.config.remote.idleTimeoutMs) void this.closeContext(c);
    }
    for (const [id, d] of this.downloads) if (now - d.createdAt > 30 * 60_000) { rmSync(d.file, { force: true }); this.downloads.delete(id); }
  }

  stats() {
    let pages = 0;
    for (const c of this.ctxs.values()) pages += c.tabs.size;
    return { browsers: [...this.browsers.keys()], contexts: this.ctxs.size, pages };
  }

  // ---------------- streaming ----------------
  private async startStream(ctx: RemoteCtx, tab: RemoteTab, ws: WebSocket) {
    if (tab.streaming) return;
    tab.streaming = true;
    const q = this.core.config.remote.jpegQuality;
    const idBuf = Buffer.from(tab.id).subarray(0, 255);
    const header = Buffer.concat([Buffer.from([idBuf.length]), idBuf]); // [len][tab id][jpeg]
    if (ctx.engine === "chromium") {
      tab.cdp = await ctx.context.newCDPSession(tab.page);
      tab.cdp.on("Page.screencastFrame", async (f: { data: string; sessionId: number }) => {
        const buf = Buffer.from(f.data, "base64");
        for (const c of ctx.clients) if (c.readyState === c.OPEN) c.send(Buffer.concat([header, buf]), { binary: true });
        // Backpressure: only ack (= ask for the next frame) once the socket has drained.
        const waitDrain = async () => {
          let spins = 0;
          while ([...ctx.clients].some((c) => c.bufferedAmount > 2 * 1024 * 1024) && spins++ < 50) await new Promise((r) => setTimeout(r, 20));
        };
        await waitDrain();
        tab.cdp?.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
      });
      await tab.cdp.send("Page.startScreencast", { format: "jpeg", quality: q, maxWidth: Math.round(tab.width * 2), maxHeight: Math.round(tab.height * 2), everyNthFrame: 1 });
    } else {
      // Firefox / WebKit have no screencast API in Playwright: adaptive screenshot polling.
      const loop = async () => {
        if (!tab.streaming) return;
        const t0 = Date.now();
        try {
          const buf = await tab.page.screenshot({ type: "jpeg", quality: q, scale: "css", timeout: 5000 });
          for (const c of ctx.clients) if (c.readyState === c.OPEN && c.bufferedAmount < 2 * 1024 * 1024) c.send(Buffer.concat([header, buf]), { binary: true });
        } catch { /* page navigating */ }
        tab.pollTimer = setTimeout(loop, Math.max(60, 120 - (Date.now() - t0)));
      };
      void loop();
    }
  }

  private stopStream(tab: RemoteTab) {
    tab.streaming = false;
    if (tab.pollTimer) clearTimeout(tab.pollTimer);
    if (tab.cdp) { tab.cdp.send("Page.stopScreencast").catch(() => {}); tab.cdp.detach().catch(() => {}); tab.cdp = null; }
  }

  // ---------------- client protocol ----------------
  attach(ws: WebSocket, cap: string) {
    const joined = new Set<RemoteCtx>();
    const tabCtx = new Map<string, RemoteCtx>();
    const findTab = (id: string) => { const c = tabCtx.get(id) ?? [...joined].find((x) => x.tabs.has(id)); const t = c?.tabs.get(id); return c && t ? { c, t } : null; };

    // Messages for a tab wait for that tab's pending "open" (prevents duplicate pages).
    const opening = new Map<string, Promise<void>>();
    ws.on("message", async (raw: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      let m: any;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t !== "open" && m.tab && opening.has(m.tab)) await opening.get(m.tab);
      if (m.t === "open") {
        const prev = opening.get(m.tab);
        let done!: () => void;
        opening.set(m.tab, new Promise<void>((r) => (done = r)));
        if (prev) await prev;
        try { await handle(m); } finally { done(); }
        return;
      }
      await handle(m);
    });

    const handle = async (m: any) => {
      try {
        switch (m.t) {
          case "open": {
            const engine = this.resolveEngine(String(m.engine ?? "auto"));
            if (!engine) { send(ws, { t: "error", tab: m.tab, message: `Engine "${m.engine}" is not available on this server.` }); return; }
            const url = validateTargetUrl(String(m.url), { allowPrivate: this.core.config.allowPrivateTargets, allowedPorts: this.core.config.allowedPorts });
            const ctx = await this.context(cap, engine, Number(m.dpr) || 1);
            ctx.clients.add(ws); joined.add(ctx);
            let tab = ctx.tabs.get(m.tab);
            if (!tab) {
              if (ctx.tabs.size >= this.core.config.remote.maxPagesPerContext) { send(ws, { t: "error", tab: m.tab, message: "Too many remote tabs open for this session." }); return; }
              ctx.creating++;
              let page: Page;
              try { page = await ctx.context.newPage(); } finally { ctx.creating--; }
              tab = this.adoptPage(ctx, String(m.tab), page, Number(m.w) || 1280, Number(m.h) || 800);
            }
            tabCtx.set(tab.id, ctx);
            const w = clampDim(m.w, 1280), h = clampDim(m.h, 800);
            tab.width = w; tab.height = h;
            await tab.page.setViewportSize({ width: w, height: h });
            send(ws, { t: "opened", tab: tab.id, engine, version: (await this.browser(engine)).version() });
            if (m.url && tab.page.url() !== url.href) await tab.page.goto(url.href, { waitUntil: "commit", timeout: 30_000 }).catch((e) => send(ws, { t: "error", tab: tab!.id, message: String(e.message).split("\n")[0] }));
            break;
          }
          case "adopt": { // attach to a popup page announced via "popup"
            for (const c of joined) if (c.tabs.has(m.tab)) tabCtx.set(m.tab, c);
            break;
          }
          case "show": {
            const f = findTab(m.tab); if (!f) return;
            for (const c of joined) for (const t of c.tabs.values()) if (t !== f.t) this.stopStream(t);
            await this.startStream(f.c, f.t, ws);
            break;
          }
          case "hide": { const f = findTab(m.tab); if (f) this.stopStream(f.t); break; }
          case "nav": {
            const f = findTab(m.tab); if (!f) return;
            const url = validateTargetUrl(String(m.url), { allowPrivate: this.core.config.allowPrivateTargets, allowedPorts: this.core.config.allowedPorts });
            await f.t.page.goto(url.href, { waitUntil: "commit", timeout: 30_000 }).catch((e) => send(ws, { t: "error", tab: m.tab, message: String(e.message).split("\n")[0] }));
            break;
          }
          case "back": { const f = findTab(m.tab); await f?.t.page.goBack({ waitUntil: "commit" }).catch(() => {}); break; }
          case "forward": { const f = findTab(m.tab); await f?.t.page.goForward({ waitUntil: "commit" }).catch(() => {}); break; }
          case "reload": { const f = findTab(m.tab); await f?.t.page.reload({ waitUntil: "commit" }).catch(() => {}); break; }
          case "stop": { const f = findTab(m.tab); await f?.t.page.evaluate(() => window.stop()).catch(() => {}); break; }
          case "resize": {
            const f = findTab(m.tab); if (!f) return;
            f.t.width = clampDim(m.w, 1280); f.t.height = clampDim(m.h, 800);
            await f.t.page.setViewportSize({ width: f.t.width, height: f.t.height });
            if (f.t.streaming) { this.stopStream(f.t); await this.startStream(f.c, f.t, ws); }
            break;
          }
          case "mouse": {
            const f = findTab(m.tab); if (!f) return;
            const mouse = f.t.page.mouse;
            const x = Number(m.x), y = Number(m.y);
            const button = (["left", "middle", "right"] as const)[Number(m.button) || 0] ?? "left";
            if (m.kind === "move") await mouse.move(x, y);
            else if (m.kind === "down") { await mouse.move(x, y); await mouse.down({ button, clickCount: Number(m.count) || 1 }); }
            else if (m.kind === "up") { await mouse.move(x, y); await mouse.up({ button, clickCount: Number(m.count) || 1 }); }
            break;
          }
          case "wheel": { const f = findTab(m.tab); if (f) { await f.t.page.mouse.move(Number(m.x), Number(m.y)); await f.t.page.mouse.wheel(Number(m.dx) || 0, Number(m.dy) || 0); } break; }
          case "key": {
            const f = findTab(m.tab); if (!f) return;
            const key = String(m.key ?? "");
            if (!key || key === "Dead" || key === "Process" || key === "Unidentified") return;
            if (m.kind === "down") await f.t.page.keyboard.down(key).catch(() => f.t.page.keyboard.insertText(key.length === 1 ? key : ""));
            else await f.t.page.keyboard.up(key).catch(() => {});
            break;
          }
          case "text": { const f = findTab(m.tab); if (f) await f.t.page.keyboard.insertText(String(m.text ?? "").slice(0, 10_000)); break; }
          case "find": {
            const f = findTab(m.tab); if (!f) return;
            const found = await f.t.page.evaluate(({ q, back }) => (window as any).find(q, false, back, true), { q: String(m.q ?? ""), back: Number(m.step) < 0 }).catch(() => false);
            send(ws, { t: "find-result", tab: m.tab, id: m.id, count: found ? -1 : 0, index: 0 });
            break;
          }
          case "zoom": { const f = findTab(m.tab); await f?.t.page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, Number(m.factor) || 1).catch(() => {}); break; }
          case "dialog": {
            const f = findTab(m.tab); const d = f?.t.pendingDialog; if (!d || !f) return;
            f.t.pendingDialog = null;
            if (m.accept) await d.accept(typeof m.text === "string" ? m.text : undefined).catch(() => {}); else await d.dismiss().catch(() => {});
            break;
          }
          case "close": { const f = findTab(m.tab); if (f) { this.stopStream(f.t); await f.t.page.close().catch(() => {}); } break; }
          case "ping": send(ws, { t: "pong", at: m.at }); break;
        }
      } catch (e: any) {
        send(ws, { t: "error", tab: m?.tab, message: String(e?.message ?? e).split("\n")[0] });
      }
    };

    ws.on("close", () => {
      for (const c of joined) {
        c.clients.delete(ws);
        c.lastUsed = Date.now();
        if (c.clients.size === 0) for (const t of c.tabs.values()) this.stopStream(t);
      }
    });
  }

  async close() {
    for (const c of [...this.ctxs.values()]) await this.closeContext(c);
    for (const p of this.browsers.values()) await p.then((b) => b.close()).catch(() => {});
    rmSync(this.downloadDir, { recursive: true, force: true });
  }
}

function clampDim(v: unknown, def: number) {
  const n = Math.round(Number(v) || def);
  return Math.max(200, Math.min(2560, n));
}

function send(ws: WebSocket, msg: unknown) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
