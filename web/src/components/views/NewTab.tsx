import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { EyeOff, Pencil, Plus, Settings2, ShieldAlert, Sparkles, X, Zap } from "lucide-react";
import { Omnibox } from "../Omnibox.tsx";
import { addTile, navigate, openTab, removeTile } from "../../lib/actions.ts";
import { SEARCH_PROVIDERS } from "../../lib/search.ts";
import { displayUrl } from "../../lib/omnibox.ts";
import { patchSettings, patchUI, updateTab, useStore, type ProxyMode, type Tab, type ThemeId } from "../../lib/store.ts";
import { Button, Favicon, Modal, Select, cx, timeAgo } from "../ui/primitives.tsx";

export const THEMES: { id: ThemeId; name: string; swatch: string[] }[] = [
  { id: "nebula", name: "Nebula Purple", swatch: ["#8b5cf6", "#00d4ff", "#ff0080"] },
  { id: "cyber", name: "Cyber Blue", swatch: ["#00d4ff", "#39ffb6", "#8b5cf6"] },
  { id: "amoled", name: "AMOLED Black", swatch: ["#000000", "#a78bfa", "#00d4ff"] },
  { id: "crimson", name: "Crimson Red", swatch: ["#ef4444", "#fb7185", "#f59e0b"] },
  { id: "midnight", name: "Midnight", swatch: ["#6366f1", "#38bdf8", "#f472b6"] },
];
export const MODE_OPTIONS: { value: ProxyMode; label: string }[] = [
  { value: "auto", label: "Automatic" }, { value: "fast", label: "Fast Proxy" }, { value: "compat", label: "Compatibility" }, { value: "remote", label: "Remote Browser" },
];

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t); }, []);
  return (
    <div className="text-center">
      <div className="font-display text-5xl font-semibold tabular-nums tracking-wider text-fg sm:text-6xl">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
      <div className="mt-1 text-sm text-muted">{now.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</div>
    </div>
  );
}

export function NewTab({ tab }: { tab: Tab }) {
  const tiles = useStore((s) => s.tiles);
  const bookmarks = useStore((s) => s.bookmarks);
  const history = useStore((s) => s.history);
  const settings = useStore((s) => s.settings);
  const focusKey = useStore((s) => s.ui.omniboxFocus);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: "", url: "" });
  const recent = tab.incognito ? [] : history.filter((h) => !h.title.endsWith("— search")).slice(0, 8);

  return (
    <div className="starfield h-full overflow-y-auto" data-testid="newtab">
      <div className="mx-auto flex min-h-full max-w-4xl flex-col items-center gap-8 px-5 pb-24 pt-[9vh]">
        {settings.showClock && <Clock />}
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="flex flex-col items-center gap-2">
          <h1 className="font-display text-3xl font-bold tracking-[0.2em] sm:text-4xl"><span className="text-gradient">NEBULA X</span></h1>
          <p className="text-xs uppercase tracking-[0.35em] text-muted">Hypercore Edition</p>
        </motion.div>

        {tab.incognito && (
          <div className="flex max-w-xl items-start gap-3 rounded-xl border border-accent/30 bg-accent/10 p-3 text-sm text-fg">
            <EyeOff size={18} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <b>Incognito tab.</b> History, tabs and downloads are not saved, and this tab gets its own temporary cookie jar that is deleted when the last incognito tab closes.
              <span className="mt-1 block text-muted">Incognito is <b>not anonymity</b>: websites still see this server's IP address, your account logins still identify you, and the server operator's network can observe traffic.</span>
            </div>
          </div>
        )}

        <div className="w-full max-w-2xl">
          <Omnibox tab={tab} variant="hero" autoFocusKey={focusKey} />
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-muted">
            <span>Engine</span>
            <Select label="Search engine" value={settings.searchEngine} onChange={(v) => patchSettings({ searchEngine: v })} options={SEARCH_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))} />
            <span className="ml-2">Mode</span>
            <Select label="Default proxy mode" value={tab.mode} onChange={(v) => { patchSettings({ defaultMode: v }); updateTab(tab.id, { mode: v }); }} options={MODE_OPTIONS} />
            <span className="ml-2">Theme</span>
            <div className="flex gap-1">
              {THEMES.map((t) => (
                <button key={t.id} type="button" title={t.name} aria-label={`Theme ${t.name}`} onClick={() => patchSettings({ theme: t.id })}
                  className={cx("h-6 w-6 rounded-full border-2 transition", settings.theme === t.id ? "border-white" : "border-transparent opacity-70 hover:opacity-100")}
                  style={{ background: `linear-gradient(135deg, ${t.swatch.join(",")})` }} />
              ))}
            </div>
          </div>
        </div>

        <section className="w-full">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-muted">Quick access</h2>
            <div className="flex gap-1">
              <Button onClick={() => setAdding(true)} className="text-xs"><Plus size={13} /> Add</Button>
              <Button onClick={() => setEditing((e) => !e)} className={cx("text-xs", editing && "bg-primary/25")}><Pencil size={13} /> {editing ? "Done" : "Edit"}</Button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {tiles.map((t, i) => (
              <motion.div key={t.id} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: Math.min(i, 10) * 0.03 }} className="relative">
                <button type="button" data-testid="tile" onClick={() => !editing && navigate(tab.id, t.url)} onAuxClick={(e) => e.button === 1 && void openTab({ url: t.url, background: true })}
                  className="glass neon-border group flex w-full flex-col items-center gap-2 rounded-2xl px-2 py-4 transition hover:-translate-y-0.5 hover:border-primary/60">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/5"><Favicon src={`${new URL(t.url).origin}/favicon.ico`} size={24} /></span>
                  <span className="w-full truncate text-center text-xs text-fg">{t.title}</span>
                </button>
                {editing && <button type="button" aria-label={`Remove ${t.title}`} onClick={() => removeTile(t.id)} className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-white shadow"><X size={13} /></button>}
              </motion.div>
            ))}
          </div>
        </section>

        <div className="grid w-full gap-4 sm:grid-cols-2">
          <section className="glass neon-border rounded-2xl p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">Bookmarks</h2>
            {bookmarks.length === 0 && <p className="text-sm text-muted">No bookmarks yet. Press <b>Ctrl+D</b> on any page.</p>}
            <ul className="space-y-0.5">
              {bookmarks.slice(0, 8).map((b) => (
                <li key={b.id}><button type="button" onClick={() => navigate(tab.id, b.url)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5"><Favicon src={b.favicon} /><span className="truncate">{b.title}</span></button></li>
              ))}
            </ul>
            {bookmarks.length > 8 && <button className="mt-1 text-xs text-secondary" onClick={() => patchUI({ sidebar: "bookmarks" })}>All bookmarks →</button>}
          </section>
          <section className="glass neon-border rounded-2xl p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">Recently visited</h2>
            {recent.length === 0 && <p className="text-sm text-muted">{tab.incognito ? "Not shown in incognito." : "Nothing yet."}</p>}
            <ul className="space-y-0.5">
              {recent.map((h) => (
                <li key={h.url}><button type="button" onClick={() => navigate(tab.id, h.url)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/5"><Favicon src={h.favicon} /><span className="min-w-0 flex-1 truncate">{h.title || displayUrl(h.url)}</span><span className="shrink-0 text-[11px] text-muted">{timeAgo(h.lastVisit)}</span></button></li>
              ))}
            </ul>
          </section>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => void openTab({ incognito: true })}><EyeOff size={14} /> New incognito tab</Button>
          <Button onClick={() => patchUI({ sidebar: "settings" })}><Settings2 size={14} /> Settings</Button>
          <Button onClick={() => patchUI({ sidebar: "performance" })}><Zap size={14} /> Performance</Button>
          <Button onClick={() => patchUI({ sidebar: "privacy" })}><ShieldAlert size={14} /> Privacy center</Button>
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-muted"><Sparkles size={12} /> Address bar suggestions come only from your local history, bookmarks and tabs — no queries are sent while you type.</p>
      </div>

      {adding && (
        <Modal title="Add quick access tile" onClose={() => setAdding(false)}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addTile(form.title, form.url); setForm({ title: "", url: "" }); setAdding(false); }}>
            <input autoFocus placeholder="Name (optional)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
            <input placeholder="example.com" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
            <div className="flex justify-end gap-2"><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" type="submit">Add tile</Button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}
