import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { registerView, onPageNav, onPageLoaded, navigate } from "../../lib/actions.ts";
import { escalation, recordOutcome } from "../../lib/auto.ts";
import { getController, frameUrl, type ScramjetFrame } from "../../lib/scramjet.ts";
import { clearFind, findInWindow } from "../../lib/find.ts";
import { dispatchShortcut } from "../../lib/shortcuts.ts";
import { patchUI, updateTab, type Tab } from "../../lib/store.ts";
import { FRAME_ALLOW } from "./FastView.tsx";
import { tr } from "../../lib/i18n.ts";

const LOAD_TIMEOUT_MS = 30_000;

export function CompatView({ tab, visible }: { tab: Tab; visible: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const frameRef = useRef<ScramjetFrame | null>(null);
  const [phase, setPhase] = useState<"init" | "ready" | "error">("init");
  const [err, setErr] = useState("");
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const firstNav = useRef(tab.navNonce);

  const escalateOrFail = (message: string) => {
    const t = tabRef.current;
    if (t.url) recordOutcome(t.url, "compat", false, null, t.incognito);
    const next = t.mode === "auto" && !t.autoEscalated ? escalation("compat", t.incognito) : null;
    if (next && t.url) {
      updateTab(t.id, { autoEscalated: true });
      navigate(t.id, t.url, { mode: next, keepHistory: true, reason: tr("Compatibility mode failed ({msg}); switched automatically", { msg: message }) });
      updateTab(t.id, (x) => ({ status: { ...x.status, notice: tr("AUTO: switched to Remote Browser because Compatibility mode could not load the page.") } }));
    } else {
      updateTab(t.id, (x) => ({ status: { ...x.status, loading: false, error: { kind: "compat", message } } }));
    }
  };

  useEffect(() => {
    let alive = true;
    getController()
      .then((c) => {
        if (!alive || !ref.current) return;
        const frame = c.createFrame(ref.current) as ScramjetFrame;
        frameRef.current = frame;
        setPhase("ready");
        if (tabRef.current.url) frame.go(tabRef.current.url);
      })
      .catch((e) => { if (!alive) return; setPhase("error"); setErr(tr(String(e?.message ?? e))); escalateOrFail(String(e?.message ?? e)); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab.navNonce === firstNav.current) return;
    const f = frameRef.current;
    if (!f || !tab.url) return;
    if (tab.navKind === "reload") f.reload(); else f.go(tab.url);
  }, [tab.navNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load watchdog: a measured failure, not a guess.
  useEffect(() => {
    if (!tab.status.loading || phase !== "ready") return;
    const t = window.setTimeout(() => { if (tabRef.current.status.loading) escalateOrFail(tr("no response after {s}s", { s: LOAD_TIMEOUT_MS / 1000 })); }, LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [tab.status.loading, tab.navNonce, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const win = () => { try { return ref.current?.contentWindow ?? null; } catch { return null; } };

  useEffect(() => registerView(tab.id, {
    reload: () => frameRef.current?.reload(),
    stop: () => { try { win()?.stop(); } catch { /* ignore */ } },
    find: (q, step) => { const w = win(); if (w) patchUI({ findResult: findInWindow(w, q, step) }); },
    findClear: () => { const w = win(); if (w) clearFind(w); },
    zoom: (f) => { try { win()!.document.documentElement.style.zoom = String(f); } catch { /* ignore */ } },
  }), [tab.id]);

  // SPA navigations (pushState) don't fire load: poll the frame URL while visible.
  useEffect(() => {
    if (!visible || phase !== "ready") return;
    const t = window.setInterval(() => {
      const f = frameRef.current;
      if (!f) return;
      const url = frameUrl(f);
      const title = (() => { try { return win()?.document.title ?? ""; } catch { return ""; } })();
      const cur = tabRef.current;
      if (url && (url !== cur.url || (title && title !== cur.title))) onPageNav(cur.id, { url, title: title || undefined });
    }, 1000);
    return () => window.clearInterval(t);
  }, [visible, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = () => {
    const f = frameRef.current;
    const t = tabRef.current;
    if (!f) return;
    const url = frameUrl(f);
    let title = "";
    let favicon: string | null = null;
    let timing: { ttfb?: number; dcl?: number; load?: number } | undefined;
    try {
      const w = win()!;
      title = w.document.title;
      const icon = w.document.querySelector('link[rel~="icon"]') as HTMLLinkElement | null;
      const prefix = new URL(f.prefix, location.href).href;
      if (icon?.href?.startsWith(prefix)) favicon = decodeURIComponent(icon.href.slice(prefix.length));
      else if (url) favicon = new URL("/favicon.ico", url).href;
      const n = w.performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (n) timing = { ttfb: Math.round(n.responseStart - n.requestStart), dcl: Math.round(n.domContentLoadedEventEnd - n.startTime), load: Math.round(n.loadEventStart - n.startTime) };
      w.addEventListener("keydown", (e) => {
        if (dispatchShortcut({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
      }, true);
      if (t.zoom !== 1) w.document.documentElement.style.zoom = String(t.zoom);
      const challenge = !!w.document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, #captcha-form');
      if (challenge) updateTab(t.id, (x) => ({ status: { ...x.status, challenge: true } }));
    } catch { /* ignore */ }
    if (url && url.startsWith("http")) onPageNav(t.id, { url, title, favicon });
    onPageLoaded(t.id, true, timing);
  };

  return (
    <div className="relative h-full w-full" style={{ visibility: visible ? "visible" : "hidden" }}>
      <iframe ref={ref} title={tab.title} onLoad={onLoad} allow={FRAME_ALLOW} allowFullScreen data-testid={`frame-${tab.id}`} data-mode="compat" className="h-full w-full border-0 bg-white" />
      {phase === "init" && (
        <div className="absolute inset-0 grid place-items-center bg-bg text-sm text-muted">
          <div className="flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> Starting Compatibility engine (Scramjet + Epoxy)…</div>
        </div>
      )}
      {phase === "error" && (
        <div className="absolute inset-0 grid place-items-center bg-bg p-6 text-center text-sm text-muted">
          <div><p className="mb-2 text-fg">Compatibility engine could not start.</p><p>{err}</p></div>
        </div>
      )}
    </div>
  );
}
