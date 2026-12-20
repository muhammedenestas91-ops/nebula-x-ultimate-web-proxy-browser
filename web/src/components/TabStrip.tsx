import { Fragment, useMemo, useState } from "react";
import { Copy, EyeOff, FolderPlus, Layers, Loader2, Pin, PinOff, Plus, RotateCcw, Search, Ungroup, X, XSquare } from "lucide-react";
import { activate, closeOtherTabs, closeTab, closeTabsToRight, createGroup, duplicateTab, moveTab, openTab, reopenClosed, reload, setTabGroup, togglePin, ungroup, updateGroup } from "../lib/actions.ts";
import { GROUP_COLORS, patchUI, useStore, type Tab, type TabGroup } from "../lib/store.ts";
import { ContextMenu, Favicon, IconButton, Modal, cx, type MenuItem } from "./ui/primitives.tsx";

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
      title={`${tab.title}${tab.effectiveMode ? ` — ${tab.effectiveMode} mode` : ""}`}
      className={cx(
        "group relative flex h-8 shrink-0 cursor-default select-none items-center gap-2 rounded-lg px-2.5 text-xs transition-colors",
        tab.pinned ? "w-10 justify-center px-0" : "w-[180px] min-w-[96px]",
        active ? "bg-surface-2 text-fg shadow-[inset_0_-2px_0_var(--nx-primary)]" : "text-muted hover:bg-white/5 hover:text-fg",
        dragId === tab.id && "opacity-40",
      )}
    >
      {tab.status.loading ? <Loader2 size={14} className="shrink-0 animate-spin text-secondary" /> : tab.incognito ? <EyeOff size={14} className="shrink-0 text-accent" /> : <Favicon src={tab.favicon} incognito={tab.incognito} size={14} />}
      {!tab.pinned && <span className="min-w-0 flex-1 truncate">{tab.title || "New Tab"}</span>}
      {tab.effectiveMode && !tab.pinned && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: MODE_COLOR[tab.effectiveMode] }} aria-label={`${tab.effectiveMode} mode`} />}
      {!tab.pinned && (
        <button type="button" aria-label="Close tab" data-testid="tab-close" onMouseDown={(e) => e.stopPropagation()} onClick={() => closeTab(tab.id)}
          className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-md hover:bg-white/15", active ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
          <X size={12} />
        </button>
      )}
      {tab.suspended && <span className="absolute inset-x-2 bottom-0.5 h-px bg-muted/40" title="Suspended to save memory" />}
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

  const menuItems = (t: Tab): MenuItem[] => [
    { label: "New tab to the right", icon: <Plus size={14} />, onClick: () => void openTab({ afterId: t.id }) },
    { label: "Reload", icon: <RotateCcw size={14} />, onClick: () => reload(t.id), disabled: !t.url },
    { label: "Duplicate", icon: <Copy size={14} />, onClick: () => duplicateTab(t.id) },
    { label: t.pinned ? "Unpin" : "Pin", icon: t.pinned ? <PinOff size={14} /> : <Pin size={14} />, onClick: () => togglePin(t.id) },
    { separator: true, label: "" },
    { label: "Add to new group", icon: <FolderPlus size={14} />, onClick: () => { const id = createGroup([t.id], `Group ${groups.length + 1}`); setRenaming({ id, name: `Group ${groups.length + 1}`, color: GROUP_COLORS[0], collapsed: false }); }, disabled: t.pinned },
    ...groups.filter((g) => g.id !== t.groupId).map((g) => ({ label: `Add to “${g.name}”`, icon: <span className="block h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />, onClick: () => setTabGroup(t.id, g.id), disabled: t.pinned })),
    ...(t.groupId ? [{ label: "Remove from group", icon: <Ungroup size={14} />, onClick: () => setTabGroup(t.id, null) }] : []),
    { separator: true, label: "" },
    { label: "Close", icon: <X size={14} />, onClick: () => closeTab(t.id), hint: "Ctrl+W" },
    { label: "Close other tabs", icon: <XSquare size={14} />, onClick: () => closeOtherTabs(t.id) },
    { label: "Close tabs to the right", onClick: () => closeTabsToRight(t.id) },
    { label: "Reopen closed tab", icon: <RotateCcw size={14} />, onClick: reopenClosed, hint: "Ctrl+Shift+T" },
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
    <div className="flex min-w-0 flex-1 items-center gap-1" role="tablist" aria-label="Tabs">
      <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto py-1" onWheel={(e) => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY; }}>
        {rendered.map(({ t, g, chip }) => (
          <Fragment key={t.id}>
            {chip && (
              <button type="button" onClick={() => updateGroup(chip.id, { collapsed: !chip.collapsed })} onDoubleClick={() => setRenaming(chip)} onContextMenu={(e) => { e.preventDefault(); setRenaming(chip); }}
                className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-black" style={{ background: chip.color }} title="Click to collapse · double-click to edit">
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
      <IconButton label="New tab (Ctrl+T)" data-testid="new-tab" onClick={() => void openTab()}><Plus size={16} /></IconButton>
      <IconButton label="Search tabs (Ctrl+Shift+A)" onClick={() => patchUI({ tabSearchOpen: true })}><Search size={15} /></IconButton>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.tab)} onClose={() => setMenu(null)} />}
      {renaming && <GroupEditor group={renaming} onClose={() => setRenaming(null)} />}
    </div>
  );
}

function GroupEditor({ group, onClose }: { group: TabGroup; onClose(): void }) {
  const live = useStore((s) => s.groups.find((g) => g.id === group.id)) ?? group;
  return (
    <Modal title="Edit tab group" onClose={onClose}>
      <input autoFocus value={live.name} onChange={(e) => updateGroup(group.id, { name: e.target.value })} className="mb-3 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
      <div className="mb-4 flex gap-2">
        {GROUP_COLORS.map((c) => <button key={c} type="button" aria-label={`Color ${c}`} onClick={() => updateGroup(group.id, { color: c })} className={cx("h-7 w-7 rounded-full border-2", live.color === c ? "border-white" : "border-transparent")} style={{ background: c }} />)}
      </div>
      <div className="flex justify-between">
        <button type="button" className="text-sm text-red-300 hover:underline" onClick={() => { ungroup(group.id); onClose(); }}>Ungroup tabs</button>
        <button type="button" className="rounded-lg bg-primary px-3 py-1.5 text-sm text-white" onClick={onClose}>Done</button>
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
    <Modal title="Search tabs" onClose={close}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title or address" data-testid="tab-search-input"
        onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { activate(list[0].id); close(); } }}
        className="mb-3 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-primary" />
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" onClick={() => { activate(t.id); close(); }}>
              {t.incognito ? <EyeOff size={14} className="text-accent" /> : <Favicon src={t.favicon} />}<span className="truncate">{t.title}</span>
              {t.pinned && <Pin size={12} className="text-muted" />}
            </button>
            <IconButton label="Close tab" onClick={() => closeTab(t.id)}><X size={13} /></IconButton>
          </li>
        ))}
        {list.length === 0 && <li className="px-2 py-3 text-sm text-muted">No matching tabs.</li>}
      </ul>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><Layers size={12} /> {tabs.length} open tabs</p>
    </Modal>
  );
}
