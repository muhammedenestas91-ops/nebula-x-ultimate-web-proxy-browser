import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { viewFor } from "../lib/actions.ts";
import { patchUI, useStore, type Tab } from "../lib/store.ts";
import { IconButton, cx } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";

export function FindBar({ tab, inline }: { tab: Tab; inline?: boolean }) {
  const query = useStore((s) => s.ui.findQuery);
  const result = useStore((s) => s.ui.findResult);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => () => { viewFor(tab.id)?.findClear(); }, [tab.id]);

  const run = (q: string, step: number) => {
    patchUI({ findQuery: q });
    if (!q) { viewFor(tab.id)?.findClear(); patchUI({ findResult: null }); return; }
    viewFor(tab.id)?.find(q, step);
  };
  const close = () => { viewFor(tab.id)?.findClear(); patchUI({ findOpen: false, findResult: null }); };

  return (
    <div data-testid="find-bar" className={cx("nx-anim-drop glass neon-border flex items-center gap-1 rounded-xl px-2 py-1 shadow-xl", inline ? "relative" : "absolute right-4 top-2 z-40")}>
      <input
        ref={input} value={query} placeholder={tr("Find in page")} aria-label={tr("Find in page")}
        onChange={(e) => run(e.target.value, 0)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); run(query, e.shiftKey ? -1 : 1); }
          if (e.key === "Escape") close();
        }}
        className="w-48 bg-transparent px-1 text-sm outline-none placeholder:text-muted"
      />
      <span className="min-w-14 text-right text-xs tabular-nums text-muted" data-testid="find-count">
        {query ? (result ? `${result.count ? result.index + 1 : 0}/${result.count}` : "…") : ""}
      </span>
      <IconButton label={tr("Previous match (Shift+Enter)")} onClick={() => run(query, -1)} disabled={!result?.count}><ChevronUp size={15} /></IconButton>
      <IconButton label={tr("Next match (Enter)")} onClick={() => run(query, 1)} disabled={!result?.count}><ChevronDown size={15} /></IconButton>
      <IconButton label={tr("Close (Esc)")} onClick={close}><X size={15} /></IconButton>
    </div>
  );
}
