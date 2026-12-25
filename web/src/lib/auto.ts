import { getState, setState, type EffectiveMode, type HostProfile, type ModeStats } from "./store.ts";
import { hostOf } from "./omnibox.ts";
import { tr } from "./i18n.ts";
import { IS_NATIVE } from "./native.ts";

/** Is the Compatibility engine usable in this browser at all? */
export const compatSupported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator && window.isSecureContext;

function profileFor(host: string): HostProfile | undefined {
  const p = getState().hostProfiles;
  if (p[host]) return p[host];
  const parts = host.split(".");
  for (let i = 1; i < parts.length - 1; i++) { const h = parts.slice(i).join("."); if (p[h]) return p[h]; }
  return undefined;
}

function matchesHint(host: string, list: string[] = []) {
  return list.some((h) => host === h || host.endsWith("." + h));
}

export function modeAvailable(mode: EffectiveMode, incognito: boolean): boolean {
  const s = getState();
  if (mode === "fast") return true;
  if (mode === "compat") return !incognito && compatSupported() && !!s.boot?.features?.compat;
  return !!s.boot?.features?.remote;
}

/**
 * AUTOMATIC mode: start from the lightest engine that is known (from this
 * user's own measured history, then from hints) to work for the site.
 */
export function decideAuto(url: string, incognito: boolean): { mode: EffectiveMode; reason: string } {
  const host = hostOf(url);
  const prof = getState().settings.autoLearning ? profileFor(host) : undefined;
  if (prof?.preferred && modeAvailable(prof.preferred, incognito)) return { mode: prof.preferred, reason: tr("learned from your previous visits to {host}", { host }) };
  const hints = getState().boot?.autoHints;
  if (matchesHint(host, hints?.remote) && modeAvailable("remote", incognito)) return { mode: "remote", reason: tr("{host} needs a full browser engine", { host }) };
  if (matchesHint(host, hints?.compat) && modeAvailable("compat", incognito)) return { mode: "compat", reason: tr("{host} is a JavaScript-heavy app", { host }) };
  return { mode: "fast", reason: tr("lightest engine first") };
}

export function resolveMode(mode: "auto" | EffectiveMode, url: string, incognito: boolean): { mode: EffectiveMode; reason: string } {
  if (IS_NATIVE) return { mode: "fast", reason: "" }; // the apps open every page directly, without a proxy
  if (mode === "auto") return decideAuto(url, incognito);
  if (!modeAvailable(mode, incognito)) {
    const why = mode === "compat" ? (incognito ? tr("Compatibility mode keeps cookies in this browser's storage and is disabled for incognito tabs") : tr("Compatibility mode needs service workers (HTTPS or localhost)")) : tr("Remote browser is not available on this server");
    return { mode: "fast", reason: tr("{why}; using Fast mode", { why }) };
  }
  return { mode, reason: tr("selected manually") };
}

const bump = (st: ModeStats | undefined, ok: boolean, loadMs: number | null): ModeStats => {
  const s = st ?? { ok: 0, fail: 0, avgLoadMs: null };
  const avg = loadMs == null ? s.avgLoadMs : s.avgLoadMs == null ? loadMs : Math.round(s.avgLoadMs * 0.7 + loadMs * 0.3);
  return { ok: s.ok + (ok ? 1 : 0), fail: s.fail + (ok ? 0 : 1), avgLoadMs: avg };
};

export function recordOutcome(url: string, mode: EffectiveMode, ok: boolean, loadMs: number | null, incognito: boolean) {
  if (IS_NATIVE || incognito || !getState().settings.autoLearning) return;
  const host = hostOf(url);
  if (!host) return;
  setState((s) => {
    const prev = s.hostProfiles[host] ?? { updatedAt: 0 };
    const next: HostProfile = { ...prev, [mode]: bump(prev[mode], ok, loadMs), updatedAt: Date.now() };
    if (ok && !next.preferred) next.preferred = mode;
    const profiles = { ...s.hostProfiles, [host]: next };
    const keys = Object.keys(profiles);
    if (keys.length > 2000) for (const k of keys.sort((a, b) => profiles[a].updatedAt - profiles[b].updatedAt).slice(0, keys.length - 2000)) delete profiles[k];
    return { ...s, hostProfiles: profiles };
  });
}

/** Next heavier engine after a measured failure, or null. */
export function escalation(from: EffectiveMode, incognito: boolean): EffectiveMode | null {
  const order: EffectiveMode[] = ["fast", "compat", "remote"];
  for (const m of order.slice(order.indexOf(from) + 1)) if (modeAvailable(m, incognito)) return m;
  return null;
}

export function setPreferred(url: string, mode: EffectiveMode) {
  const host = hostOf(url);
  if (!host || !getState().settings.autoLearning) return;
  setState((s) => ({ ...s, hostProfiles: { ...s.hostProfiles, [host]: { ...(s.hostProfiles[host] ?? {}), preferred: mode, updatedAt: Date.now() } } }));
}

/** Breakage heuristic for Fast mode, from runtime signals measured in the page. */
export function looksBroken(sig: { errors: number; framework: string | null; textLength: number }): boolean {
  if (sig.errors >= 3) return true;
  if (sig.framework && sig.textLength < 80) return true;
  return false;
}


export { challengeRetryUrl } from "./search.ts";
