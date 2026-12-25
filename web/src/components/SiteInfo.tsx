import { useEffect, useRef, useState } from "react";
import { Cookie, EyeOff, Lock, LockOpen, Server, Trash2 } from "lucide-react";
import { api } from "../lib/api.ts";
import { capFor } from "../lib/actions.ts";
import { hostOf } from "../lib/omnibox.ts";
import { setPermission } from "../lib/permissions.ts";
import { toast, useStore, type Tab } from "../lib/store.ts";
import { Button, formatMs } from "./ui/primitives.tsx";
import { MODE_LABEL } from "./Toolbar.tsx";
import { tr } from "../lib/i18n.ts";
import { IS_NATIVE } from "../lib/native.ts";

export const PERM_LABEL: Record<string, string> = { geolocation: "Location", camera: "Camera", microphone: "Microphone", "display-capture": "Screen capture", notifications: "Notifications", "protected-media": "Protected content" };

export function SiteInfo({ tab, onClose }: { tab: Tab; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const host = hostOf(tab.url);
  const perms = useStore((s) => s.permissions[host] ?? {});
  const egress = useStore((s) => s.boot?.egress ?? []);
  const [cookies, setCookies] = useState<number | null>(null);
  const secure = tab.url?.startsWith("https:");
  const cap = capFor(tab);

  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("mousedown", onDown); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [onClose]);

  useEffect(() => {
    if (!cap) return;
    api.cookies(cap).then((r) => setCookies(r.domains.filter((d) => host === d.domain || host.endsWith("." + d.domain) || d.domain.endsWith("." + host.replace(/^www\./, ""))).reduce((a, d) => a + d.count, 0))).catch(() => setCookies(null));
  }, [cap, host]);

  const clearSite = async () => {
    if (!cap) return;
    await api.clearCookies(cap, host.replace(/^www\./, ""));
    setCookies(0);
    toast(tr("Cookies for {host} cleared", { host }));
  };

  return (
    <div ref={ref} data-testid="site-info-panel" className="glass neon-border absolute left-0 top-11 z-50 w-80 rounded-2xl p-4 text-sm shadow-2xl">
      <div className="mb-3 flex items-center gap-2 font-semibold">
        {secure ? <Lock size={16} className="text-emerald-300" /> : <LockOpen size={16} className="text-amber-300" />}
        <span className="truncate">{host}</span>
      </div>
      <p className="mb-3 text-xs text-muted">
        {IS_NATIVE
          ? (secure ? tr("The connection to this site is encrypted and its certificate is valid.") : tr("This site uses plain HTTP. The connection is not encrypted — don't enter passwords or payment data."))
          : secure
          ? tr("The connection between the NEBULA X server and this site is encrypted (TLS, certificate validated by the server).")
          : tr("This site uses plain HTTP. Data between the server and the site is not encrypted — don't enter passwords or payment data.")}
      </p>
      <div className="space-y-1.5 text-xs">
        {!IS_NATIVE && <Row label={tr("Proxy mode")} value={`${MODE_LABEL[tab.effectiveMode ?? "auto"]}${tab.mode === "auto" ? ` (${tr("auto")})` : ""}`} />}
        {!IS_NATIVE && tab.modeReason && <Row label={tr("Why")} value={tab.modeReason} />}
        {IS_NATIVE && tab.url && <Row label={tr("Blocked on this page")} value={String(tab.blocked ?? 0)} />}
        {tab.effectiveMode === "remote" && <Row label={tr("Remote engine")} value={tab.remoteEngine ?? tab.engine} />}
        {tab.timing?.measuredLoadMs != null && <Row label={tr("Load (measured)")} value={formatMs(tab.timing.measuredLoadMs)} />}
        {tab.timing?.ttfb != null && <Row label="TTFB" value={formatMs(tab.timing.ttfb)} />}
        {!IS_NATIVE && <Row label={tr("Egress")} value={egress.length ? egress.map((e) => e.label).join(", ") : "—"} icon={<Server size={12} />} />}
        {tab.incognito && <Row label={tr("Context")} value={IS_NATIVE ? tr("Incognito (separate in-memory profile)") : tr("Incognito (memory-only cookies)")} icon={<EyeOff size={12} />} />}
        <Row label={tr("Cookies")} value={cookies == null ? "…" : String(cookies)} icon={<Cookie size={12} />} />
      </div>
      {Object.keys(perms).length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="mb-1 text-xs font-semibold text-muted">{tr("Permissions")}</div>
          {Object.entries(perms).map(([p, d]) => (
            <div key={p} className="flex items-center justify-between py-0.5 text-xs">
              <span>{PERM_LABEL[p] ? tr(PERM_LABEL[p]) : p}: <b className={d === "allow" ? "text-emerald-300" : "text-red-300"}>{d === "allow" ? tr("allowed") : tr("blocked")}</b></span>
              <button className="text-secondary hover:underline" onClick={() => setPermission(host, p, null)}>{tr("Reset")}</button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="outline" onClick={() => void clearSite()} disabled={!cap}><Trash2 size={13} /> {tr("Clear site cookies")}</Button>
      </div>
    </div>
  );
}

function Row({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="flex items-center gap-1 text-muted">{icon}{label}</span>
      <span className="text-right text-fg">{value}</span>
    </div>
  );
}
