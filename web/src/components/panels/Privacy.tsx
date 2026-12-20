import { useEffect, useState } from "react";
import { Cookie, EyeOff, Lock, LockOpen, RefreshCw, Shield, Trash2 } from "lucide-react";
import { api } from "../../lib/api.ts";
import { clearHistory, openTab } from "../../lib/actions.ts";
import { setPermission } from "../../lib/permissions.ts";
import { activeTab, clearPersistedUserData, getState, patchSettings, setState, toast, useStore } from "../../lib/store.ts";
import { Button, Toggle } from "../ui/primitives.tsx";

/** Compatibility mode (Scramjet) keeps its cookies/site storage in this browser's IndexedDB + Cache Storage. */
export async function clearCompatData() {
  let n = 0;
  try {
    const dbs = (await indexedDB.databases?.()) ?? [];
    for (const d of dbs) if (d.name) { indexedDB.deleteDatabase(d.name); n++; }
  } catch { /* not supported */ }
  try { for (const k of await caches.keys()) { await caches.delete(k); n++; } } catch { /* no caches */ }
  return n;
}

const PERM_LABEL: Record<string, string> = { geolocation: "Location", camera: "Camera", microphone: "Microphone", "display-capture": "Screen capture", notifications: "Notifications" };

export function PrivacyPanel() {
  const boot = useStore((s) => s.boot);
  const settings = useStore((s) => s.settings);
  const perms = useStore((s) => s.permissions);
  const tab = useStore((s) => activeTab(s));
  const [cookies, setCookies] = useState<{ total: number; domains: { domain: string; count: number }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const cap = boot?.cap;

  const refresh = () => { if (cap) api.cookies(cap).then(setCookies).catch(() => setCookies(null)); };
  useEffect(refresh, [cap]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearAllCookies = async () => {
    if (!cap) return;
    setBusy(true);
    try { await api.clearCookies(cap); refresh(); toast("All cookies cleared"); } finally { setBusy(false); }
  };
  const resetSession = async () => {
    if (!confirm("Reset the server session? All cookies, logins and remote-browser state for this browser are deleted and the page reloads.")) return;
    await api.resetSession();
    location.reload();
  };
  const deleteEverything = async () => {
    if (!confirm("Delete ALL NEBULA X data: history, bookmarks, settings, tabs, downloads list, permissions, cookies and server session?")) return;
    try { await api.resetSession(); } catch { /* still clear local */ }
    await clearCompatData();
    clearPersistedUserData();
    location.reload();
  };

  return (
    <div className="space-y-5 text-sm">
      <section className="rounded-xl border border-line p-3">
        <div className="mb-1 flex items-center gap-2 font-semibold">
          {tab.url?.startsWith("http:") ? <LockOpen size={15} className="text-amber-300" /> : <Lock size={15} className="text-emerald-300" />}
          Current page
        </div>
        <p className="text-xs text-muted">
          {!tab.url ? "New Tab — no site loaded." : tab.url.startsWith("https:") ? "HTTPS: the server verified the site's certificate and the connection is encrypted." : "HTTP: not encrypted between server and site."}
          {" "}Between your device and NEBULA X, security depends on how the server is deployed ({location.protocol === "https:" ? "HTTPS ✓" : "plain HTTP — put it behind TLS for real use"}).
        </p>
      </section>

      <section className="rounded-xl border border-accent/40 bg-accent/5 p-3">
        <div className="mb-1 flex items-center gap-2 font-semibold"><EyeOff size={15} className="text-accent" /> Incognito</div>
        <p className="text-xs text-muted">
          Incognito tabs use a separate cookie jar that lives only in server memory and is destroyed when the last incognito tab closes. Their history,
          downloads and tabs are never written to disk. <b className="text-fg">Incognito is not anonymity:</b> sites still see the server's IP address,
          and the server operator can see the traffic.
        </p>
        <Button variant="outline" className="mt-2" onClick={() => void openTab({ incognito: true })}><EyeOff size={13} /> Open incognito tab</Button>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><Cookie size={15} /> Cookies & site data</h3>
        <p className="mb-2 text-xs text-muted">Cookies for Fast and Remote modes are stored on the server, isolated to your session. {cookies ? `${cookies.total} cookies on ${cookies.domains.length} sites.` : ""}</p>
        <div className="max-h-48 overflow-y-auto rounded-lg border border-line">
          {cookies?.domains.map((d) => (
            <div key={d.domain} className="flex items-center justify-between border-b border-line/50 px-2 py-1 text-xs last:border-0">
              <span className="truncate">{d.domain} <span className="text-muted">({d.count})</span></span>
              <button aria-label={`Clear cookies for ${d.domain}`} className="text-muted hover:text-red-300" onClick={async () => { if (cap) { await api.clearCookies(cap, d.domain); refresh(); } }}><Trash2 size={12} /></button>
            </div>
          ))}
          {cookies && !cookies.domains.length && <div className="p-2 text-xs text-muted">No cookies.</div>}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void clearAllCookies()} data-testid="clear-cookies"><Trash2 size={13} /> Clear all cookies</Button>
          <Button variant="outline" onClick={async () => toast(`Cleared ${await clearCompatData()} Compatibility-mode stores`)}>Clear Compatibility-mode data</Button>
          <Button variant="ghost" onClick={refresh}><RefreshCw size={13} /> Refresh</Button>
        </div>
      </section>

      <section>
        <h3 className="mb-2 font-semibold">History</h3>
        <Toggle checked={settings.saveHistory} onChange={(v) => patchSettings({ saveHistory: v })} label="Save browsing history" />
        <Toggle checked={settings.autoLearning} onChange={(v) => patchSettings({ autoLearning: v })} label="Remember which proxy mode works per site" description="Stored only in this browser. Used by Automatic mode." />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => { clearHistory(); toast("History cleared"); }}>Clear history</Button>
          <Button variant="outline" onClick={() => { setState((s) => ({ ...s, hostProfiles: {} })); toast("Learned mode preferences cleared"); }}>Forget learned modes</Button>
        </div>
      </section>

      <section>
        <h3 className="mb-2 font-semibold">Site permissions</h3>
        {!Object.keys(perms).length && <p className="text-xs text-muted">No remembered decisions. Sites ask when they need location, camera, microphone, screen capture or notifications.</p>}
        {Object.entries(perms).map(([host, p]) => (
          <div key={host} className="mb-1 rounded-lg border border-line p-2 text-xs">
            <div className="font-medium">{host}</div>
            {Object.entries(p).map(([perm, d]) => (
              <div key={perm} className="flex items-center justify-between">
                <span>{PERM_LABEL[perm] ?? perm}: <b className={d === "allow" ? "text-emerald-300" : "text-red-300"}>{d}</b></span>
                <button className="text-secondary hover:underline" onClick={() => setPermission(host, perm, d === "allow" ? "block" : "allow")}>Switch</button>
                <button className="text-muted hover:text-red-300" onClick={() => setPermission(host, perm, null)}>Forget</button>
              </div>
            ))}
          </div>
        ))}
      </section>

      <section className="space-y-2 rounded-xl border border-red-500/30 p-3">
        <h3 className="flex items-center gap-2 font-semibold"><Shield size={15} /> Reset</h3>
        <Button variant="outline" onClick={() => void resetSession()} data-testid="reset-session">Reset server session</Button>
        <Button variant="danger" onClick={() => void deleteEverything()}>Delete all data</Button>
        <p className="text-xs text-muted">{getState().tabs.filter((t) => t.incognito).length} incognito tab(s) open.</p>
      </section>
    </div>
  );
}
