import { AlertTriangle, Info, RotateCw, ShieldAlert, X } from "lucide-react";
import { navigate, reload, setTabMode } from "../lib/actions.ts";
import { challengeRetryUrl, escalation, modeAvailable, setPreferred } from "../lib/auto.ts";
import { alternativeProviders, getProvider, queryFromSearchUrl } from "../lib/search.ts";
import { patchSettings, toast, updateTab, useStore, type Tab } from "../lib/store.ts";
import { Button } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";

const ERROR_TEXT: Record<string, string> = {
  dns: "The site's address could not be resolved.",
  timeout: "The site took too long to respond.",
  connect: "Could not connect to the site.",
  tls: "The site's TLS certificate could not be verified — the connection was refused for your safety.",
  blocked_target: "This address points to a private or local network and is blocked by the proxy's security policy.",
  context_expired: "The server restarted and this tab's session was renewed. Reload the page to continue.",
  invalid_url: "This address is not valid or uses a port that is not allowed.",
  circuit_open: "This site failed repeatedly; requests are paused briefly to protect it and you.",
  rate_limited: "Too many requests from this session. Wait a moment and try again.",
  too_large: "The response is larger than the configured limit.",
  upstream: "The site returned an invalid response.",
  remote: "The remote browser reported an error.",
};

/**
 * Notices for the active tab. CAPTCHA / rate-limit pages are *not* hidden or
 * bypassed: the real challenge stays visible in the page; we only explain
 * what happened and offer honest alternatives.
 */
export function StatusBanner({ tab }: { tab: Tab }) {
  const httpsWarning = useStore((s) => s.settings.httpsWarning);
  const egressCount = useStore((s) => s.boot?.egress?.length ?? 0);
  const remoteAvailable = useStore((s) => s.boot?.features?.remote ?? false);
  const compatAvailable = useStore(() => modeAvailable("compat", tab.incognito));
  const defaultSearch = useStore((s) => s.settings.searchEngine);
  const dismiss = (patch: Partial<Tab["status"]>) => updateTab(tab.id, (t) => ({ status: { ...t.status, ...patch } }));
  const st = tab.status;
  const search = tab.url ? queryFromSearchUrl(tab.url) : null;

  if (st.error) {
    const next = tab.effectiveMode ? escalation(tab.effectiveMode, tab.incognito) : null;
    return (
      <Banner tone="error" testId="banner-error" icon={<AlertTriangle size={16} />} onClose={() => dismiss({ error: null })}>
        <span><b>{tr("Page failed to load")}</b> ({st.error.kind}). {ERROR_TEXT[st.error.kind] ? tr(ERROR_TEXT[st.error.kind]) : ""} <span className="text-muted">{st.error.message}</span></span>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => reload(tab.id)}><RotateCw size={13} /> {tr("Retry")}</Button>
          {next && tab.url && !["blocked_target", "invalid_url", "dns", "tls"].includes(st.error.kind) && (
            <Button variant="outline" onClick={() => { setPreferred(tab.url!, next); navigate(tab.id, tab.url!, { mode: next, keepHistory: true, reason: tr("retried with a heavier engine") }); }}>
              {next === "compat" ? tr("Try Compatibility mode") : tr("Try Remote Browser mode")}
            </Button>
          )}
        </div>
      </Banner>
    );
  }

  if (st.challenge || st.cls === "captcha" || st.cls === "rate_limited" || st.cls === "forbidden") {
    const kind = st.cls === "rate_limited" ? tr("rate limit (HTTP 429)") : st.cls === "forbidden" && !st.challenge ? tr("access denied (HTTP 403)") : tr("human verification (CAPTCHA)");
    const alts = search ? alternativeProviders(search.provider).slice(0, 4) : [];
  // DuckDuckGo is the alternative least likely to challenge a shared server address.
  const suggested = alts.find((p) => p.id === "duckduckgo") ?? alts[0];
    return (
      <Banner tone="warn" testId="banner-challenge" icon={<ShieldAlert size={16} />} onClose={() => dismiss({ challenge: false, cls: "ok" })}>
        <span>
          <b>{tr("{site} is asking for {kind}.", { site: search ? getProvider(search.provider).name : tr("This site"), kind })}</b>{" "}
          {st.cls === "captcha" || st.challenge
            ? tab.effectiveMode !== "fast"
              ? `${tr("Complete it yourself in the page — NEBULA X does not solve, hide or bypass these checks.")} `
              : `${tr("NEBULA X does not solve, hide or bypass these checks.")} ${tr("In Fast mode the check usually cannot be completed, because widgets such as reCAPTCHA refuse to run on the proxy's address.")}${compatAvailable ? ` ${tr("Open the page in Compatibility mode to complete it there.")}` : remoteAvailable ? ` ${tr("Open the page in Remote Browser to complete it there.")}` : ""} `
            : st.cls !== "forbidden" && `${tr("NEBULA X does not solve, hide or bypass these checks.")} `}
          {egressCount > 1 ? tr("This usually happens because all users of this server share a few datacenter IP addresses, which search engines rate-limit; it is not a connection failure.") : tr("This usually happens because all users of this server share one datacenter IP address, which search engines rate-limit; it is not a connection failure.")}{" "}
          {tr("Your cookies are kept, so after you pass the check the site normally stops asking for a while.")}
        </span>
        {alts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">{tr("Search “{q}” with:", { q: search!.query })}</span>
            {alts.map((p) => <Button key={p.id} variant="outline" onClick={() => navigate(tab.id, p.searchUrl(search!.query))}>{p.name}</Button>)}
          </div>
        )}
        {search && search.provider === defaultSearch && suggested && (
          <div>
            <Button
              variant="outline"
              data-testid="switch-default-search"
              onClick={() => {
                patchSettings({ searchEngine: suggested.id });
                toast(tr("Default search engine is now {name}. You can change it in Settings → Search.", { name: suggested.name }));
                navigate(tab.id, suggested.searchUrl(search.query));
              }}
            >
              {tr("Make {name} my default search engine", { name: suggested.name })}
            </Button>
          </div>
        )}
        {tab.effectiveMode === "fast" && compatAvailable && st.cls !== "rate_limited" && tab.url && (
          <div>
            <Button variant="outline" data-testid="challenge-open-compat" onClick={() => {
              const retry = challengeRetryUrl(tab.url!) ?? tab.url!;
              setPreferred(retry, "compat");
              navigate(tab.id, retry, { mode: "compat", reason: tr("to complete the human verification") });
            }}>{tr("Open in Compatibility mode (complete the check there)")}</Button>
          </div>
        )}
        {tab.effectiveMode !== "remote" && remoteAvailable && st.cls !== "rate_limited" && (
          <div><Button variant="outline" onClick={() => setTabMode(tab.id, "remote")}>{tr("Open in Remote Browser (real browser engine)")}</Button></div>
        )}
      </Banner>
    );
  }

  if (st.notice) {
    return (
      <Banner tone="info" testId="banner-notice" icon={<Info size={16} />} onClose={() => dismiss({ notice: null })}>
        <span>{st.notice}</span>
      </Banner>
    );
  }

  if (httpsWarning && tab.url?.startsWith("http:") && !st.loading) {
    return (
      <Banner tone="warn" testId="banner-http" icon={<AlertTriangle size={16} />} onClose={() => updateTab(tab.id, (t) => ({ status: { ...t.status, notice: null }, url: t.url }))} hideClose>
        <span>{tr("Not secure: this page uses HTTP. Don't enter passwords or payment details.")}</span>
      </Banner>
    );
  }
  return null;
}

function Banner({ tone, icon, children, onClose, testId, hideClose }: { tone: "error" | "warn" | "info"; icon: React.ReactNode; children: React.ReactNode; onClose(): void; testId: string; hideClose?: boolean }) {
  const color = tone === "error" ? "border-red-500/40 bg-red-500/10" : tone === "warn" ? "border-amber-400/40 bg-amber-400/10" : "border-secondary/40 bg-secondary/10";
  return (
    <div role="status" data-testid={testId} className={`mx-2 mb-1 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${color}`}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
      {!hideClose && <button aria-label="Dismiss" onClick={onClose} className="shrink-0 rounded p-1 text-muted hover:text-fg"><X size={14} /></button>}
    </div>
  );
}
