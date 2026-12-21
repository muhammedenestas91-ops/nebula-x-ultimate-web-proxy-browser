import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, Bookmark, Clipboard, Clock, Globe, Layers, Search, Star } from "lucide-react";
import { navigate, openTab, activate, removeHistory } from "../lib/actions.ts";
import { parseInput, rankSuggestions, displayUrl, inlineCompletion, type SuggestionSource } from "../lib/omnibox.ts";
import { getProvider, SEARCH_PROVIDERS } from "../lib/search.ts";
import { getState, useStore, patchSettings, toast, type Tab } from "../lib/store.ts";
import { ContextMenu, cx, type MenuItem } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";

interface Row { key: string; icon: React.ReactNode; title: string; sub?: string; action(newTab: boolean): void; removable?: string }

export function Omnibox({ tab, variant = "bar", autoFocusKey, skin }: { tab: Tab; variant?: "bar" | "hero" | "mobile"; autoFocusKey?: number; skin?: "pill" }) {
  const input = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<number | undefined>(undefined);
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const engineId = useStore((s) => s.settings.searchEngine);
  const engine = getProvider(engineId);
  const history = useStore((s) => s.history);
  const bookmarks = useStore((s) => s.bookmarks);
  const tiles = useStore((s) => s.tiles);
  const tabs = useStore((s) => s.tabs);

  useEffect(() => { if (!focused) setValue(variant === "hero" ? "" : displayUrl(tab.url)); }, [tab.url, focused, variant]);
  useEffect(() => {
    if (autoFocusKey && (variant !== "bar" || tab.url)) { input.current?.focus(); input.current?.select(); }
  }, [autoFocusKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (text: string, newTab = false) => {
    let t = text.trim();
    if (!t) return;
    // Unchanged address-bar text: use the exact URL (keeps scheme, port and fragment).
    if (tab.url && t === displayUrl(tab.url)) t = tab.url;
    if (newTab) void openTab({ url: t, incognito: tab.incognito });
    else navigate(tab.id, t);
    setFocused(false);
    input.current?.blur();
  };

  const rows: Row[] = useMemo(() => {
    if (!focused || !value.trim() || value === displayUrl(tab.url)) return [];
    const parsed = parseInput(value, engineId);
    const sources: SuggestionSource[] = [
      ...tabs.filter((t) => t.url && t.id !== tab.id && t.incognito === tab.incognito).map((t) => ({ kind: "tab" as const, title: t.title, url: t.url!, tabId: t.id })),
      ...bookmarks.map((b) => ({ kind: "bookmark" as const, title: b.title, url: b.url })),
      ...tiles.map((t) => ({ kind: "tile" as const, title: t.title, url: t.url })),
      ...(tab.incognito ? [] : history.map((h) => ({ kind: "history" as const, title: h.title, url: h.url, visits: h.visits, lastVisit: h.lastVisit }))),
    ];
    const ranked = rankSuggestions(value, sources, 7);
    const out: Row[] = [];
    if (parsed?.kind === "url") out.push({ key: "go", icon: <Globe size={15} />, title: displayUrl(parsed.url), sub: tr("Go to address"), action: (n) => go(parsed.url, n) });
    if (parsed) {
      const q = parsed.kind === "search" ? parsed.query : value.trim();
      const p = parsed.kind === "search" ? getProvider(parsed.provider) : engine;
      out.push({ key: "search", icon: <Search size={15} />, title: q, sub: tr("Search with {name}", { name: p.name }), action: (n) => go(parsed.kind === "search" ? parsed.url : p.searchUrl(q), n) });
    }
    for (const r of ranked) {
      out.push({
        key: `${r.kind}:${r.tabId ?? r.url}`,
        icon: r.kind === "tab" ? <Layers size={15} /> : r.kind === "bookmark" ? <Star size={15} /> : r.kind === "tile" ? <Bookmark size={15} /> : <Clock size={15} />,
        title: r.title || displayUrl(r.url), sub: r.kind === "tab" ? tr("Switch to tab") : displayUrl(r.url),
        action: (n) => (r.kind === "tab" && !n ? (activate(r.tabId!), setFocused(false)) : go(r.url, n)),
        removable: r.kind === "history" ? r.url : undefined,
      });
    }
    return out;
  }, [focused, value, engineId, history, bookmarks, tiles, tabs, tab.id, tab.url, tab.incognito]); // eslint-disable-line react-hooks/exhaustive-deps

  const completion = useMemo(() => {
    const top = rows.find((r) => r.key.startsWith("history:") || r.key.startsWith("bookmark:") || r.key.startsWith("tile:"));
    return top ? inlineCompletion(value, { title: top.title, url: top.sub ?? "", kind: "history", score: 0 }) : null;
  }, [rows, value]);

  useEffect(() => setSel(0), [value]);

  const pasteAnd = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) go(text);
    } catch { toast(tr("Clipboard access was denied by the browser"), "warn"); }
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(0, i - 1)); }
    else if (e.key === "Tab" && completion && !e.shiftKey) { e.preventDefault(); setValue(completion); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const newTab = e.altKey || e.metaKey;
      if (rows[sel] && sel > 0) rows[sel].action(newTab);
      else go(value, newTab);
    } else if (e.key === "Escape") { setValue(displayUrl(tab.url)); input.current?.blur(); }
    else if (e.key === "Delete" && e.shiftKey && rows[sel]?.removable) { e.preventDefault(); removeHistory(rows[sel].removable!); }
  };

  const menuItems: MenuItem[] = [
    { label: tr("Paste and go / search"), icon: <Clipboard size={14} />, onClick: () => void pasteAnd() },
    { label: tr("Copy address"), disabled: !tab.url, onClick: () => tab.url && void navigator.clipboard.writeText(tab.url).then(() => toast(tr("Address copied"))) },
    { separator: true, label: "" },
    ...SEARCH_PROVIDERS.map((p) => ({ label: tr("Search with {name}", { name: p.name }), checked: p.id === engineId, onClick: () => patchSettings({ searchEngine: p.id }) })),
  ];

  const hero = variant === "hero";
  const pill = hero && skin === "pill";
  return (
    <div className={cx("relative min-w-0 flex-1", hero && "w-full")}>
      <div className={cx("flex items-center gap-2 transition", pill ? "nx-pill h-16 pl-6 pr-2 text-[17px]" : cx("neon-focus border border-line bg-surface-2/80", hero ? "h-14 rounded-2xl px-4 text-base shadow-[0_0_40px_-18px_var(--nx-primary)]" : "h-9 rounded-xl px-3 text-sm"))}>
        {hero && !pill ? <Search size={18} className="text-muted" /> : null}
        <div className="relative min-w-0 flex-1">
          <input
            ref={input}
            data-testid={hero ? "omnibox-hero" : variant === "mobile" ? "omnibox-mobile" : "omnibox"}
            value={value}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            enterKeyHint="go"
            inputMode="url"
            placeholder={hero ? tr("Search {name} or type a URL", { name: engine.name }) : tr("Search {name} or enter address", { name: engine.name })}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => { window.clearTimeout(blurTimer.current); setFocused(true); if (!hero) e.currentTarget.select(); }}
            // delayed so a click on a suggestion row still lands; cancelled if focus returns
            onBlur={() => { window.clearTimeout(blurTimer.current); blurTimer.current = window.setTimeout(() => setFocused(false), 150); }}
            onKeyDown={onKey}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
            className="w-full bg-transparent text-fg outline-none placeholder:text-muted/70"
          />
          {completion && focused && (
            <span aria-hidden className="pointer-events-none absolute inset-0 truncate whitespace-pre text-muted/50">{value}<span className="bg-primary/25 text-muted">{completion.slice(value.length)}</span></span>
          )}
        </div>
        {pill && (
          <button type="button" data-testid="omnibox-go" onClick={() => value.trim() ? go(value) : input.current?.focus()} title={tr("Go")} aria-label={tr("Go")}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-fg transition hover:bg-white/25"><ArrowUp size={19} /></button>
        )}
        {hero && !pill && (
          <button type="button" onClick={() => void pasteAnd()} title={tr("Paste and go")} aria-label={tr("Paste and go")} className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-fg"><Clipboard size={16} /></button>
        )}
      </div>
      {rows.length > 0 && (
        <ul role="listbox" data-testid="omnibox-suggestions" className={cx("nx-anim-drop glass neon-border absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl p-1 shadow-2xl", variant === "mobile" && "bottom-full mb-2 mt-0")}>
          {rows.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === sel}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); r.action(e.button === 1 || e.ctrlKey || e.metaKey); }}
                onMouseEnter={() => setSel(i)}
                className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm", i === sel ? "bg-primary/20" : "hover:bg-white/5")}
              >
                <span className="text-muted">{r.icon}</span>
                <span className="min-w-0 flex-1 truncate text-fg">{r.title}</span>
                {r.sub && <span className="max-w-[45%] truncate text-xs text-muted">{r.sub}</span>}
                {i === sel && <ArrowUpRight size={14} className="text-muted" />}
              </button>
            </li>
          ))}
          <li className="flex items-center justify-between px-3 py-1.5 text-[11px] text-muted">
            <span>{tr("↑↓ navigate · Enter open · Alt+Enter new tab · Shift+Del remove · Tab complete")}</span>
            <button type="button" className="hover:text-fg" onMouseDown={(e) => { e.preventDefault(); void pasteAnd(); }}>{tr("Paste & go")}</button>
          </li>
        </ul>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  );
}

export function engineOptions() {
  return SEARCH_PROVIDERS.map((p) => ({ value: p.id, label: p.name }));
}

export function currentEngine() { return getProvider(getState().settings.searchEngine); }
