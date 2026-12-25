import { useMemo, useState } from "react";
import { Check, EyeOff, Pencil, Plus, RotateCw, Search, Trash2, X } from "lucide-react";
import {
  activate, clearHistory, closeTab, navigate, openTab, removeBookmark, removeHistory, updateBookmark,
} from "../../lib/actions.ts";
import { IS_NATIVE, native } from "../../lib/native.ts";
import { ExternalLink, FolderOpen } from "lucide-react";
import { cancelDownload, clearFinishedDownloads, removeDownload, retryDownload } from "../../lib/downloads.ts";
import { displayUrl, hostOf } from "../../lib/omnibox.ts";
import { getProvider, SEARCH_PROVIDERS } from "../../lib/search.ts";
import { activeTab, patchSettings, patchUI, useStore, type DownloadItem } from "../../lib/store.ts";
import { Button, Favicon, IconButton, Select, cx, formatBytes, formatDuration, timeAgo } from "../ui/primitives.tsx";
import { MODE_COLOR } from "../TabStrip.tsx";
import { locale, tabTitle, tr } from "../../lib/i18n.ts";

/** Open a URL in the current tab, or in a new tab when `newTab` is set. */
export function openUrl(url: string, newTab = false) {
  const t = activeTab();
  if (newTab) void openTab({ url, incognito: t.incognito });
  else navigate(t.id, url);
  if (window.matchMedia("(max-width: 767px)").matches) patchUI({ sidebar: null });
}

function Filter({ value, onChange, placeholder }: { value: string; onChange(v: string): void; placeholder: string }) {
  return (
    <label className="mb-3 flex items-center gap-2 rounded-xl border border-line bg-black/20 px-3 py-2 text-sm focus-within:neon-focus">
      <Search size={14} className="text-muted" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="w-full bg-transparent outline-none placeholder:text-muted" />
      {value && <button aria-label={tr("Clear")} onClick={() => onChange("")}><X size={13} className="text-muted" /></button>}
    </label>
  );
}

function Row({ icon, title, sub, onClick, onAux, actions, testId }: { icon: React.ReactNode; title: string; sub?: string; onClick(): void; onAux?(): void; actions?: React.ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5">
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={onClick} onAuxClick={(e) => { if (e.button === 1 && onAux) { e.preventDefault(); onAux(); } }}>
        <span className="shrink-0">{icon}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm">{title}</span>
          {sub && <span className="block truncate text-xs text-muted">{sub}</span>}
        </span>
      </button>
      <span className="flex shrink-0 gap-0.5 opacity-60 group-hover:opacity-100">{actions}</span>
    </div>
  );
}

export function HomePanel() {
  const tiles = useStore((s) => s.tiles);
  const recent = useStore((s) => s.history.slice(0, 8));
  const closed = useStore((s) => s.closed.slice(0, 5));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" onClick={() => void openTab()}><Plus size={14} /> {tr("New tab")}</Button>
        <Button variant="outline" onClick={() => void openTab({ incognito: true })}><EyeOff size={14} /> {tr("Incognito")}</Button>
      </div>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{tr("Quick access")}</h3>
        <div className="grid grid-cols-3 gap-2">
          {tiles.map((t) => (
            <button key={t.id} onClick={() => openUrl(t.url)} className="flex flex-col items-center gap-1 rounded-xl border border-line p-2 text-xs hover:bg-white/5">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/90 shadow-[0_0_14px_-6px_var(--nx-primary)]"><Favicon src={`${new URL(t.url).origin}/favicon.ico`} size={20} fallback={{ label: t.title || t.url }} /></span> <span className="w-full truncate text-center">{t.title}</span>
            </button>
          ))}
        </div>
      </section>
      {recent.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{tr("Recent")}</h3>
          {recent.map((h) => <Row key={h.url} icon={<Favicon src={h.favicon ?? h.url} />} title={h.title || h.url} sub={timeAgo(h.lastVisit)} onClick={() => openUrl(h.url)} onAux={() => openUrl(h.url, true)} />)}
        </section>
      )}
      {closed.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{tr("Recently closed")}</h3>
          {closed.map((c, i) => c.url && <Row key={i} icon={<RotateCw size={14} className="text-muted" />} title={c.title || c.url} sub={timeAgo(c.closedAt)} onClick={() => void openTab({ url: c.url, mode: c.mode, engine: c.engine })} />)}
        </section>
      )}
    </div>
  );
}

export function SearchPanel() {
  const [q, setQ] = useState("");
  const engine = useStore((s) => s.settings.searchEngine);
  const history = useStore((s) => s.history);
  const bookmarks = useStore((s) => s.bookmarks);
  const ql = q.toLowerCase();
  const local = useMemo(() => !ql ? [] : [
    ...bookmarks.filter((b) => b.title.toLowerCase().includes(ql) || b.url.toLowerCase().includes(ql)).slice(0, 6).map((b) => ({ url: b.url, title: b.title, kind: tr("Bookmark") })),
    ...history.filter((h) => h.title.toLowerCase().includes(ql) || h.url.toLowerCase().includes(ql)).slice(0, 10).map((h) => ({ url: h.url, title: h.title, kind: tr("History") })),
  ], [ql, history, bookmarks]);
  const go = (providerId: string) => { if (q.trim()) openUrl(getProvider(providerId).searchUrl(q.trim())); };
  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); go(engine); }}>
        <Filter value={q} onChange={setQ} placeholder={tr("Search the web or your data")} />
      </form>
      <Select label={tr("Default search engine")} value={engine} onChange={(v) => patchSettings({ searchEngine: v })} options={SEARCH_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))} />
      {q.trim() && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {SEARCH_PROVIDERS.map((p) => (
            <button key={p.id} onClick={() => go(p.id)} className={cx("rounded-xl border px-2 py-2 text-left text-xs hover:bg-white/5", p.id === engine ? "neon-border" : "border-line")}>
              <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}
              <span className="block text-muted">@{p.keyword} {q}</span>
            </button>
          ))}
        </div>
      )}
      {local.length > 0 && <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wider text-muted">{tr("In your bookmarks & history")}</h3>}
      {local.map((r, i) => <Row key={i} icon={<Favicon src={r.url} />} title={r.title || r.url} sub={`${r.kind} · ${displayUrl(r.url)}`} onClick={() => openUrl(r.url)} />)}
      <p className="mt-4 text-xs text-muted">{tr("Suggestions come only from your local history and bookmarks. NEBULA X never sends your keystrokes to a search provider.")}</p>
    </div>
  );
}

export function TabsPanel() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const groups = useStore((s) => s.groups);
  const [q, setQ] = useState("");
  const list = tabs.filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase()) || (t.url ?? "").toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <Filter value={q} onChange={setQ} placeholder={tr("Search {n} tabs", { n: tabs.length })} />
      {list.map((t) => {
        const g = groups.find((x) => x.id === t.groupId);
        return (
          <Row
            key={t.id} testId="tabs-panel-item"
            icon={t.incognito ? <EyeOff size={15} className="text-accent" /> : <Favicon src={t.favicon ?? t.url} />}
            title={`${t.pinned ? "📌 " : ""}${tabTitle(t)}`}
            sub={`${t.url ? displayUrl(t.url) : tr("New Tab")}${g ? ` · ${g.name}` : ""}${t.suspended ? ` · ${tr("suspended")}` : ""}`}
            onClick={() => activate(t.id)}
            actions={<>
              {t.effectiveMode && <span title={t.effectiveMode} className="mt-2 h-2 w-2 rounded-full" style={{ background: MODE_COLOR[t.effectiveMode] }} />}
              {t.id === activeId && <Check size={14} className="mt-1 text-secondary" />}
              <IconButton label={tr("Close tab")} onClick={() => closeTab(t.id)}><X size={13} /></IconButton>
            </>}
          />
        );
      })}
      <div className="mt-3 flex gap-2">
        <Button variant="outline" onClick={() => void openTab()}><Plus size={14} /> {tr("New tab")}</Button>
        <Button variant="ghost" onClick={() => patchUI({ tabSearchOpen: true })}><Search size={14} /> {tr("Search tabs")}</Button>
      </div>
    </div>
  );
}

export function BookmarksPanel() {
  const bookmarks = useStore((s) => s.bookmarks);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<{ id: string; title: string; url: string; folder: string } | null>(null);
  const list = bookmarks.filter((b) => !q || b.title.toLowerCase().includes(q.toLowerCase()) || b.url.toLowerCase().includes(q.toLowerCase()));
  const folders = [...new Set(list.map((b) => b.folder || "Bookmarks"))];
  const exportHtml = () => {
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const body = folders.map((f) => `<DT><H3>${esc(f)}</H3>\n<DL><p>\n${bookmarks.filter((b) => (b.folder || "Bookmarks") === f).map((b) => `<DT><A HREF="${esc(b.url)}" ADD_DATE="${Math.floor(b.createdAt / 1000)}">${esc(b.title)}</A>`).join("\n")}\n</DL><p>`).join("\n");
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${body}\n</DL><p>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = "nebula-x-bookmarks.html"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div>
      <Filter value={q} onChange={setQ} placeholder={tr("Search {n} bookmarks", { n: bookmarks.length })} />
      {!bookmarks.length && <p className="text-sm text-muted">{tr("No bookmarks yet. Press the ☆ in the address bar or Ctrl+D.")}</p>}
      {folders.map((f) => (
        <section key={f} className="mb-3">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{f}</h3>
          {list.filter((b) => (b.folder || "Bookmarks") === f).map((b) => edit?.id === b.id ? (
            <form key={b.id} className="space-y-1 rounded-lg border border-line p-2" onSubmit={(e) => { e.preventDefault(); updateBookmark(b.id, { title: edit.title, url: edit.url, folder: edit.folder || "Bookmarks" }); setEdit(null); }}>
              {(["title", "url", "folder"] as const).map((k) => (
                <input key={k} aria-label={k} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} className="w-full rounded-md border border-line bg-black/30 px-2 py-1 text-sm outline-none" />
              ))}
              <div className="flex gap-2"><Button variant="primary" type="submit">{tr("Save")}</Button><Button type="button" onClick={() => setEdit(null)}>{tr("Cancel")}</Button></div>
            </form>
          ) : (
            <Row
              key={b.id} testId="bookmark-item" icon={<Favicon src={b.favicon ?? b.url} />} title={b.title || b.url} sub={displayUrl(b.url)}
              onClick={() => openUrl(b.url)} onAux={() => openUrl(b.url, true)}
              actions={<>
                <IconButton label={tr("Edit bookmark")} onClick={() => setEdit({ id: b.id, title: b.title, url: b.url, folder: b.folder })}><Pencil size={13} /></IconButton>
                <IconButton label={tr("Delete bookmark")} onClick={() => removeBookmark(b.id)}><Trash2 size={13} /></IconButton>
              </>}
            />
          ))}
        </section>
      ))}
      {bookmarks.length > 0 && <Button variant="outline" onClick={exportHtml}>{tr("Export (HTML)")}</Button>}
    </div>
  );
}

const DAY = 86_400_000;
function dayLabel(ts: number) {
  const d = new Date(ts); const today = new Date(); today.setHours(0, 0, 0, 0);
  if (ts >= today.getTime()) return tr("Today");
  if (ts >= today.getTime() - DAY) return tr("Yesterday");
  return d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
}

export function HistoryPanel() {
  const history = useStore((s) => s.history);
  const saveHistory = useStore((s) => s.settings.saveHistory);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(150);
  const list = history.filter((h) => !q || h.title.toLowerCase().includes(q.toLowerCase()) || h.url.toLowerCase().includes(q.toLowerCase()));
  const shown = list.slice(0, limit);
  const days: [string, typeof shown][] = [];
  for (const h of shown) {
    const l = dayLabel(h.lastVisit);
    const last = days[days.length - 1];
    if (last?.[0] === l) last[1].push(h); else days.push([l, [h]]);
  }
  return (
    <div>
      <Filter value={q} onChange={setQ} placeholder={tr("Search {n} entries", { n: history.length })} />
      {!saveHistory && <p className="mb-2 rounded-lg border border-amber-400/30 bg-amber-400/10 p-2 text-xs">{tr("History saving is turned off in Settings → Privacy.")}</p>}
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => clearHistory(60 * 60 * 1000)}>{tr("Clear last hour")}</Button>
        <Button variant="outline" onClick={() => clearHistory(DAY)}>{tr("Last 24 h")}</Button>
        <Button variant="danger" onClick={() => { if (confirm(tr("Delete all browsing history?"))) clearHistory(); }}>{tr("Clear all")}</Button>
      </div>
      {!history.length && <p className="text-sm text-muted">{tr("No history.")}</p>}
      {days.map(([label, items]) => (
        <section key={label} className="mb-3">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{label}</h3>
          {items.map((h) => (
            <Row
              key={h.url} testId="history-item" icon={<Favicon src={h.favicon ?? h.url} />} title={h.title || h.url}
              sub={`${new Date(h.lastVisit).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })} · ${hostOf(h.url)}${h.visits > 1 ? ` · ${h.visits}×` : ""}`}
              onClick={() => openUrl(h.url)} onAux={() => openUrl(h.url, true)}
              actions={<IconButton label={tr("Remove from history")} onClick={() => removeHistory(h.url)}><X size={13} /></IconButton>}
            />
          ))}
        </section>
      ))}
      {list.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 300)}>{tr("Show more")}</Button>}
    </div>
  );
}

function DownloadRow({ d }: { d: DownloadItem }) {
  const pct = d.size ? Math.min(100, (d.received / d.size) * 100) : null;
  const active = d.state === "active" || d.state === "remote-progress";
  return (
    <div data-testid="download-item" className="mb-2 rounded-xl border border-line p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium" title={d.filename}>{d.filename}</span>
        <span className="flex shrink-0 gap-0.5">
          {active && <IconButton label={tr("Cancel download")} onClick={() => cancelDownload(d.id)}><X size={13} /></IconButton>}
          {(d.state === "failed" || d.state === "canceled") && d.source === "fast" && !!d.url && <IconButton label={tr("Retry download")} onClick={() => retryDownload(d.id)}><RotateCw size={13} /></IconButton>}
          {IS_NATIVE && d.state === "done" && <IconButton label={tr("Open file")} data-testid="download-open" onClick={() => native.send("download.open", { id: d.id })}><ExternalLink size={13} /></IconButton>}
          {IS_NATIVE && d.state === "done" && native.platform === "electron" && <IconButton label={tr("Show in folder")} onClick={() => native.send("download.show", { id: d.id })}><FolderOpen size={13} /></IconButton>}
          {!active && <IconButton label={tr("Remove from list")} onClick={() => removeDownload(d.id)}><Trash2 size={13} /></IconButton>}
        </span>
      </div>
      {active && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className={cx("h-full bg-gradient-brand", pct == null && "animate-pulse")} style={{ width: `${pct ?? 100}%` }} />
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted" data-testid="download-state">
        <span className={d.state === "done" ? "text-emerald-300" : d.state === "failed" ? "text-red-300" : ""}>
          {d.state === "done" ? tr("Completed") : d.state === "failed" ? `${tr("Failed")}${d.error ? `: ${tr(d.error)}` : ""}` : d.state === "canceled" ? tr("Canceled") : d.state === "remote-progress" ? tr("Downloading in remote browser…") : tr("Downloading")}
        </span>
        <span>{formatBytes(d.received)}{d.size ? ` / ${formatBytes(d.size)}` : ""}</span>
        {active && d.speedBps > 0 && <span>{formatBytes(d.speedBps)}/s</span>}
        {active && d.etaSec != null && <span>{tr("{time} left", { time: formatDuration(d.etaSec) })}</span>}
        {d.incognito && <span className="text-accent">{tr("incognito")}</span>}
        <span>{hostOf(d.url)}</span>
      </div>
    </div>
  );
}

export function DownloadsPanel() {
  const downloads = useStore((s) => s.downloads);
  const ask = useStore((s) => s.settings.askDownloadLocation);
  return (
    <div>
      {!downloads.length && <p className="text-sm text-muted">{tr("No downloads yet.")}</p>}
      {downloads.map((d) => <DownloadRow key={d.id} d={d} />)}
      <div className="mt-3 flex flex-wrap gap-2">
        {downloads.some((d) => d.state !== "active" && d.state !== "remote-progress") && <Button variant="outline" onClick={clearFinishedDownloads}>{tr("Clear finished")}</Button>}
        {!(IS_NATIVE && native.platform === "android") && <Button variant="ghost" onClick={() => patchSettings({ askDownloadLocation: !ask })}>{ask ? "✓ " : ""}{tr("Ask where to save")}</Button>}
        {IS_NATIVE && <Button variant="ghost" onClick={() => native.send("download.openFolder")}><FolderOpen size={13} /> {tr("Open downloads folder")}</Button>}
      </div>
      {!IS_NATIVE && <p className="mt-3 text-xs text-muted">{tr("Files stream from the site through the proxy to your device; the server does not keep a copy (remote-browser downloads are held temporarily until fetched, then deleted).")}</p>}
    </div>
  );
}
