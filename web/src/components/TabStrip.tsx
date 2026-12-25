import { Fragment, useMemo, useState } from "react";
import { Copy, EyeOff, FolderPlus, Layers, Loader2, Pin, PinOff, Plus, RotateCcw, Search, Ungroup, Volume2, VolumeX, X, XSquare } from "lucide-react";
import { toggleMute } from "../lib/pagetools.ts";
import { activate, closeOtherTabs, closeTab, closeTabsToRight, createGroup, duplicateTab, moveTab, openTab, reopenClosed, reload, setTabGroup, togglePin, ungroup, updateGroup } from "../lib/actions.ts";
import { GROUP_COLORS, patchUI, useStore, type Tab, type TabGroup } from "../lib/store.ts";
import { ContextMenu, Favicon, IconButton, Modal, cx, type MenuItem } from "./ui/primitives.tsx";
import { tabTitle, tr } from "../lib/i18n.ts";
import { IS_NATIVE } from "../lib/native.ts";

export const MODE_COLOR: Record<string, string> = { fast: "var(--nx-secondary)", compat: "var(--nx-primary)", remote: "var(--nx-accent)" };

function TabItem({ tab, active, onMenu, dragId, setDragId }: { tab: Tab; active: boolean; onMenu(e: React.MouseEvent): void; dragId: string | null; setDragId(id: string | null): void }) {
  const tabs = useStore((s) => s.tabs);
  return (
    <div
      role="tab" aria-selected={active} data-testid="tab" data-tab-id={tab.id} draggable
      onDragStart={(e) => { setDragId(tab.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", tab.id); }}
      onDragEnd={() => setDragId(null)}
      onDragOver={(e) => { if (dragId && dragId !== tab.id) e.preventDefault(); }}
      onDrop={(e) => { e.preventDefault(); if (dragId) moveTab(dragId, tabs.findIndex((t) => t.id === tab.id)); setDragId(null); }}
      onMouseDown={(e) => { if (e.button === 0) activate(tab.id); if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } }}
      onContextMenu={onMenu}
      title={`${tabTitle(tab)}${tab.effectiveMode && !IS_NATIVE ? ` — ${tr("{mode} mode", { mode: tab.effectiveMode })}` : ""}`}
      className={cx(
        "group relative flex h-8 shrink-0 cursor-default select-none items-center gap-2 rounded-lg px-2.5 text-xs transition-colors",
        tab.pinned ? "w-10 justify-center px-0" : "w-[180px] min-w-[96px]",
        active ? "bg-surface-2 text-fg shadow-[inset_0_-2px_0_var(--nx-primary)]" : "text-muted hover:bg-white/5 hover:text-fg",
        dragId === tab.id && "opacity-40",
      )}
    >
      {tab.status.loading ? <Loader2 size={14} className="shrink-0 animate-spin text-secondary" /> : tab.incognito ? <EyeOff size={14} className="shrink-0 text-accent" /> : <Favicon src={tab.favicon} incognito={tab.incognito} size={14} />}
      {!tab.pinned && <span className="min-w-0 flex-1 truncate">{tabTitle(tab) || tr("New Tab")}</span>}
      {(tab.audible || tab.muted) && !tab.pinned && (
        <button type="button" aria-label={tab.muted ? tr("Unmute tab") : tr("Mute tab")} data-testid="tab-audio" onMouseDown={(e) => e.stopPropagation()} onClick={() => toggleMute(tab)}
          className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-md hover:bg-white/15", tab.muted ? "text-muted" : "text-secondary")}>
          {tab.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
      )}
      {tab.effectiveMode && !tab.pinned && !IS_NATIVE && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: MODE_COLOR[tab.effectiveMode] }} aria-label={tr("{mode} mode", { mode: tab.effectiveMode })} />}
      {!tab.pinned && (
        <button type="button" aria-label={tr("Close tab")} data-testid="tab-close" onMouseDown={(e) => e.stopPropagation()} onClick={() => closeTab(tab.id)}
          className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-md hover:bg-white/15", active ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
          <X size={12} />
        </button>
      )}
      {tab.suspended && <span className="absolute inset-x-2 bottom-0.5 h-px bg-muted/40" title={tr("Suspended to save memory")} />}
    </div>
  );
}

export function TabStrip() {
  const tabs = useStore((s) => s.tabs);
  const groups = useStore((s) => s.groups);
  const activeId = useStore((s) => s.activeId);
  const [menu, setMenu] = useState<{ x: number; y: number; tab: Tab } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<TabGroup | null>(null);

  const menuItems = (tb: Tab): MenuItem[] => [
    { label: tr("New tab to the right"), icon: <Plus size={14} />, onClick: () => void openTab({ afterId: tb.id }) },
    { label: tr("Reload"), icon: <RotateCcw size={14} />, onClick: () => reload(tb.id), disabled: !tb.url },
    { label: tr("Duplicate"), icon: <Copy size={14} />, onClick: () => duplicateTab(tb.id) },
    { label: tb.muted ? tr("Unmute tab") : tr("Mute tab"), icon: tb.muted ? <Volume2 size={14} /> : <VolumeX size={14} />, onClick: () => toggleMute(tb), disabled: !tb.url },
    { label: tb.pinned ? tr("Unpin") : tr("Pin"), icon: tb.pinned ? <PinOff size={14} /> : <Pin size={14} />, onClick: () => togglePin(tb.id) },
    { separator: true, label: "" },
    { label: tr("Add to new group"), icon: <FolderPlus size={14} />, onClick: () => { const name = tr("Group {n}", { n: groups.length + 1 }); const id = createGroup([tb.id], name); setRenaming({ id, name, color: GROUP_COLORS[0], collapsed: false }); }, disabled: tb.pinned },
    ...groups.filter((g) => g.id !== tb.groupId).map((g) => ({ label: tr("Add to “{name}”", { name: g.name }), icon: <span className="block h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />, onClick: () => setTabGroup(tb.id, g.id), disabled: tb.pinned })),
    ...(tb.groupId ? [{ label: tr("Remove from group"), icon: <Ungroup size={14} />, onClick: () => setTabGroup(tb.id, null) }] : []),
    { separator: true, label: "" },
    { label: tr("Close"), icon: <X size={14} />, onClick: () => closeTab(tb.id), hint: "Ctrl+W" },
    { label: tr("Close other tabs"), icon: <XSquare size={14} />, onClick: () => closeOtherTabs(tb.id) },
    { label: tr("Close tabs to the right"), onClick: () => closeTabsToRight(tb.id) },
    { label: tr("Reopen closed tab"), icon: <RotateCcw size={14} />, onClick: reopenClosed, hint: "Ctrl+Shift+T" },
  ];

  // Render tabs in order, inserting a group chip before the first tab of each group.
  const rendered = useMemo(() => {
    const seen = new Set<string>();
    return tabs.map((t) => {
      const g = t.groupId ? groups.find((x) => x.id === t.groupId) : undefined;
      const chip = g && !seen.has(g.id) ? g : null;
      if (g) seen.add(g.id);
      return { t, g, chip };
    });
  }, [tabs, groups]);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1" role="tablist" aria-label={tr("Tabs")}>
      <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto py-1" onWheel={(e) => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY; }}>
        {rendered.map(({ t, g, chip }) => (
          <Fragment key={t.id}>
            {chip && (
              <button type="button" onClick={() => updateGroup(chip.id, { collapsed: !chip.collapsed })} onDoubleClick={() => setRenaming(chip)} onContextMenu={(e) => { e.preventDefault(); setRenaming(chip); }}
                className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-black" style={{ background: chip.color }} title={tr("Click to collapse · double-click to edit")}>
                {chip.name}{chip.collapsed && <span className="opacity-70">({tabs.filter((x) => x.groupId === chip.id).length})</span>}
              </button>
            )}
            {!(g?.collapsed && t.id !== activeId) && (
              <div className="relative" style={g ? { boxShadow: `inset 0 -2px 0 ${g.color}` } : undefined}>
                <TabItem tab={t} active={t.id === activeId} dragId={dragId} setDragId={setDragId} onMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, tab: t }); }} />
              </div>
            )}
          </Fragment>
        ))}
      </div>
      <IconButton label={tr("New tab (Ctrl+T)")} data-testid="new-tab" onClick={() => void openTab()}><Plus size={16} /></IconButton>
      <IconButton label={tr("Search tabs (Ctrl+Shift+A)")} onClick={() => patchUI({ tabSearchOpen: true })}><Search size={15} /></IconButton>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.tab)} onClose={() => setMenu(null)} />}
      {renaming && <GroupEditor group={renaming} onClose={() => setRenaming(null)} />}
    </div>
  );
}

function GroupEditor({ group, onClose }: { group: TabGroup; onClose(): void }) {
  const live = useStore((s) => s.groups.find((g) => g.id === group.id)) ?? group;
  return (
    <Modal title={tr("Edit tab group")} onClose={onClose}>
      <input autoFocus value={live.name} onChange={(e) => updateGroup(group.id, { name: e.target.value })} className="mb-3 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
      <div className="mb-4 flex gap-2">
        {GROUP_COLORS.map((c) => <button key={c} type="button" aria-label={tr("Color {c}", { c })} onClick={() => updateGroup(group.id, { color: c })} className={cx("h-7 w-7 rounded-full border-2", live.color === c ? "border-white" : "border-transparent")} style={{ background: c }} />)}
      </div>
      <div className="flex justify-between">
        <button type="button" className="text-sm text-red-300 hover:underline" onClick={() => { ungroup(group.id); onClose(); }}>{tr("Ungroup tabs")}</button>
        <button type="button" className="rounded-lg bg-primary px-3 py-1.5 text-sm text-white" onClick={onClose}>{tr("Done")}</button>
      </div>
    </Modal>
  );
}

export function TabSearch() {
  const open = useStore((s) => s.ui.tabSearchOpen);
  const tabs = useStore((s) => s.tabs);
  const [q, setQ] = useState("");
  if (!open) return null;
  const close = () => { patchUI({ tabSearchOpen: false }); setQ(""); };
  const list = tabs.filter((t) => `${t.title} ${t.url ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title={tr("Search tabs")} onClose={close}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Filter by title or address")} data-testid="tab-search-input"
        onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { activate(list[0].id); close(); } }}
        className="mb-3 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" onClick={() => { activate(t.id); close(); }}>
              {t.incognito ? <EyeOff size={14} className="text-accent" /> : <Favicon src={t.favicon} />}<span className="truncate">{tabTitle(t)}</span>
              {t.pinned && <Pin size={12} className="text-muted" />}
            </button>
            <IconButton label={tr("Close tab")} onClick={() => closeTab(t.id)}><X size={13} /></IconButton>
          </li>
        ))}
        {list.length === 0 && <li className="px-2 py-3 text-sm text-muted">{tr("No matching tabs.")}</li>}
      </ul>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><Layers size={12} /> {tr("{n} open tabs", { n: tabs.length })}</p>
    </Modal>
  );
}
