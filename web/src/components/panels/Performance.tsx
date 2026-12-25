import { useEffect, useRef, useState } from "react";
import { Activity, Cpu, Database, Globe, MemoryStick, Server } from "lucide-react";
import { api, type Metrics } from "../../lib/api.ts";
import { remoteClient } from "../../lib/remote.ts";
import { activeTab, useStore } from "../../lib/store.ts";
import { formatBytes, formatMs } from "../ui/primitives.tsx";
import { tr } from "../../lib/i18n.ts";
import { IS_NATIVE, native, type NativeMetrics } from "../../lib/native.ts";

const MODE_EN: Record<string, string> = { fast: "Fast Proxy", compat: "Compatibility", remote: "Remote Browser" };

const pct = (v: number | null | undefined) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-black/20 p-2.5">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - (v / max) * 28}`).join(" ");
  return <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full"><polyline fill="none" stroke="var(--nx-secondary)" strokeWidth="1.5" points={pts} vectorEffect="non-scaling-stroke" /></svg>;
}

/** Only measured values are shown. "—" means nothing has been measured yet. */
export function PerformancePanel() {
  return IS_NATIVE ? <NativePerformancePanel /> : <ProxyPerformancePanel />;
}

const PROCESS_LABEL: Record<string, string> = { Browser: "App (main)", Tab: "Pages", GPU: "Graphics (GPU)", Utility: "Network & services", Interface: "Interface", Renderer: "Pages", Zygote: "Process starter" };

/** The apps: what the app itself measures (its processes, the open page), refreshed every 2 seconds. */
function NativePerformancePanel() {
  const [m, setM] = useState<NativeMetrics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const series = useRef<{ mem: number[]; cpu: number[] }>({ mem: [], cpu: [] });
  const tab = useStore((s) => activeTab(s));
  const tabCount = useStore((s) => s.tabs.length);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await native.call<NativeMetrics>("app.metrics");
        if (!alive) return;
        setM(r); setErr(null);
        series.current.mem = [...series.current.mem, r.memoryBytes].slice(-40);
        series.current.cpu = [...series.current.cpu, r.cpuPercent].slice(-40);
      } catch (e) { if (alive) setErr(String((e as Error).message)); }
    };
    void tick();
    const id = window.setInterval(tick, 2000);
    return () => { alive = false; window.clearInterval(id); };
  }, []);
  const groups = new Map<string, { cpu: number; mem: number; n: number }>();
  for (const p of m?.processes ?? []) {
    const g = groups.get(p.type) ?? { cpu: 0, mem: 0, n: 0 };
    g.cpu += p.cpuPercent; g.mem += p.memoryBytes; g.n++;
    groups.set(p.type, g);
  }
  return (
    <div className="space-y-4 text-sm" data-testid="native-performance">
      {err && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-xs">{tr("Metrics unavailable")}: {err}</p>}
      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Globe size={15} /> {tr("This tab")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={tr("Load (measured)")} value={formatMs(tab.timing?.measuredLoadMs)} sub={tr("from navigation to load event")} />
          <Stat label={tr("Blocked on this page")} value={tab.url ? String(tab.blocked ?? 0) : "—"} sub={tr("ads and trackers")} />
        </div>
      </section>
      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Cpu size={15} /> {tr("NEBULA X processes")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="CPU" value={m ? `${m.cpuPercent.toFixed(1)}%` : "—"} sub={tr("all processes")} />
          <Stat label={tr("Memory")} value={formatBytes(m?.memoryBytes)} sub={tr("all processes")} />
          <Stat label={tr("Open tabs")} value={String(tabCount)} sub={m ? tr("{n} loaded, the rest asleep", { n: m.liveTabs }) : undefined} />
        </div>
        <div className="mt-2 rounded-xl border border-line p-2"><div className="flex items-center gap-1 text-[11px] text-muted"><MemoryStick size={11} /> {tr("Memory trend")}</div><Spark values={series.current.mem} /></div>
        <div className="mt-2 rounded-xl border border-line p-2"><div className="text-[11px] text-muted">{tr("CPU trend")}</div><Spark values={series.current.cpu} /></div>
        {groups.size > 0 && (
          <table className="mt-2 w-full text-xs">
            <thead className="text-left text-muted"><tr><th className="font-normal">{tr("Process")}</th><th className="text-right font-normal">CPU</th><th className="text-right font-normal">{tr("Memory")}</th></tr></thead>
            <tbody>{[...groups].map(([type, g]) => (
              <tr key={type} className="border-t border-line/50"><td className="py-1">{tr(PROCESS_LABEL[type] ?? type)}{g.n > 1 ? ` ×${g.n}` : ""}</td><td className="text-right tabular-nums">{g.cpu.toFixed(1)}%</td><td className="text-right tabular-nums">{formatBytes(g.mem)}</td></tr>
            ))}</tbody>
          </table>
        )}
        <p className="mt-2 text-[11px] text-muted">{tr("The memory saver puts background tabs to sleep after inactivity (Settings → Performance).")}</p>
      </section>
    </div>
  );
}

function ProxyPerformancePanel() {
  const [m, setM] = useState<Metrics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const series = useRef<{ p95: number[]; rss: number[] }>({ p95: [], rss: [] });
  const tab = useStore((s) => activeTab(s));
  const cap = useStore((s) => s.boot?.cap);
  const [mem, setMem] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await api.metrics();
        if (!alive) return;
        setM(r); setErr(null);
        const s = series.current;
        if (r.proxy.ttfb.p95 != null) s.p95 = [...s.p95, r.proxy.ttfb.p95].slice(-40);
        s.rss = [...s.rss, r.proxy.process.rssBytes].slice(-40);
      } catch (e) { if (alive) setErr(String((e as Error).message)); }
      const pm = (performance as any).memory;
      if (pm) setMem(pm.usedJSHeapSize);
    };
    void tick();
    const id = window.setInterval(tick, 2000);
    return () => { alive = false; window.clearInterval(id); };
  }, []);

  const p = m?.proxy;
  const remoteRtt = tab.effectiveMode === "remote" && cap ? remoteClient(cap).latencyMs : null;
  return (
    <div className="space-y-4 text-sm">
      {err && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-xs">Metrics unavailable: {err}</p>}

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Globe size={15} /> {tr("This tab")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={tr("Mode")} value={tab.effectiveMode ? tr(MODE_EN[tab.effectiveMode]) : "—"} sub={tab.modeReason || undefined} />
          <Stat label={tr("Load (measured)")} value={formatMs(tab.timing?.measuredLoadMs)} sub={tr("from navigation to load event")} />
          <Stat label="TTFB" value={formatMs(tab.timing?.ttfb)} sub={tr("reported by the page")} />
          <Stat label="DOMContentLoaded" value={formatMs(tab.timing?.dcl)} />
          {tab.effectiveMode === "remote" && <Stat label={tr("Remote RTT")} value={formatMs(remoteRtt)} sub="WebSocket ping" />}
          {mem != null && <Stat label={tr("UI JS heap")} value={formatBytes(mem)} sub={tr("this browser tab")} />}
        </div>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Activity size={15} /> {tr("Proxy (last {s} s, all users)", { s: p ? Math.round(p.windowMs / 1000) : "…" })}</h3>
        <div className="grid grid-cols-3 gap-2">
          <Stat label={tr("Requests")} value={p ? String(p.requests) : "—"} />
          <Stat label={tr("Success")} value={pct(p?.successRate)} />
          <Stat label={tr("Throughput")} value={p ? `${formatBytes(p.throughputBps)}/s` : "—"} />
          <Stat label="TTFB p50" value={formatMs(p?.ttfb.p50)} />
          <Stat label="TTFB p95" value={formatMs(p?.ttfb.p95)} />
          <Stat label="TTFB p99" value={formatMs(p?.ttfb.p99)} />
          <Stat label={tr("Total p50")} value={formatMs(p?.total.p50)} />
          <Stat label={tr("Total p95")} value={formatMs(p?.total.p95)} />
          <Stat label={tr("Total p99")} value={formatMs(p?.total.p99)} />
        </div>
        <div className="mt-2 rounded-xl border border-line p-2"><div className="text-[11px] text-muted">{tr("TTFB p95 trend")}</div><Spark values={series.current.p95} /></div>
        {p && Object.keys(p.errorsByKind).length > 0 && (
          <div className="mt-2 text-xs text-muted">{tr("Errors")}: {Object.entries(p.errorsByKind).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>
        )}
        {p && Object.keys(p.classifications).length > 0 && (
          <div className="mt-1 text-xs text-muted">{tr("Responses")}: {Object.entries(p.classifications).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>
        )}
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Cpu size={15} /> {tr("Server process")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="CPU" value={p ? `${p.process.cpuPercent.toFixed(1)}%` : "—"} />
          <Stat label="RSS" value={formatBytes(p?.process.rssBytes)} sub={p ? `${tr("heap")} ${formatBytes(p.process.heapUsedBytes)}` : undefined} />
          <Stat label={tr("Event loop p99")} value={formatMs(p?.process.eventLoopDelayP99Ms)} />
          <Stat label={tr("Upstream in flight")} value={m ? String(m.upstreamInFlight) : "—"} />
        </div>
        <div className="mt-2 rounded-xl border border-line p-2"><div className="flex items-center gap-1 text-[11px] text-muted"><MemoryStick size={11} /> {tr("RSS trend")}</div><Spark values={series.current.rss} /></div>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Database size={15} /> {tr("Caches")}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={tr("Static cache")} value={m ? tr("{n} items", { n: m.cache.entries }) : "—"} sub={m ? `${formatBytes(m.cache.bytes)} · ${tr("hit")} ${pct(m.cache.hitRatio)}` : undefined} />
          <Stat label={tr("DNS cache")} value={m ? tr("{n} hosts", { n: m.dns.entries }) : "—"} sub={m ? tr("{h} hits / {m} misses", { h: m.dns.hits, m: m.dns.misses }) : undefined} />
        </div>
        <p className="mt-1 text-[11px] text-muted">{tr("Only public static files (no cookies, no auth, no Set-Cookie) are shared-cached. HTML and personalised responses never are.")}</p>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Server size={15} /> {tr("Connections")}</h3>
        {m?.egress.map((e) => (
          <div key={e.id} className={`mb-1 rounded-lg border p-2 text-xs ${e.id === m.assignedEgress ? "neon-border" : "border-line"}`}>
            <div className="flex justify-between"><b>{e.label}</b><span className={e.healthy ? "text-emerald-300" : "text-red-300"}>{e.healthy ? tr("healthy") : tr("unhealthy")}</span></div>
            <div className="text-muted">
              {tr("samples")} {e.stats.n} · {tr("success")} {pct(e.stats.successRate)} · {tr("avg TTFB")} {formatMs(e.stats.avgTtfb)} · p95 {formatMs(e.stats.p95Ttfb)} · {tr("timeouts")} {pct(e.stats.timeoutRate)} · {tr("sessions")} {e.sessions}
              {e.id === m.assignedEgress && ` · ${tr("your session")}`}
            </div>
          </div>
        ))}
        {m && <p className="mt-1 text-xs text-muted">{tr("Circuits open")}: {m.circuitsOpen} · {tr("Remote")}: {m.remote.browsers.join(", ") || tr("no browser running")}, {tr("{n} page(s)", { n: m.remote.pages })} · {tr("WebSockets open")}: {p?.totals.wsOpen ?? 0}</p>}
      </section>
    </div>
  );
}
