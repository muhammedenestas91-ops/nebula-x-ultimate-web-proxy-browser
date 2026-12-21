import { Users } from "lucide-react";
import { tr } from "../../lib/i18n.ts";
import { patchUI } from "../../lib/store.ts";
import { GAMES } from "./games.tsx";

/** Sidebar / phone-sheet list of the built-in games. */
export function GamesPanel() {
  const launch = (id: string) => {
    // On phones the section sheet makes way for the game; on wide screens the sidebar stays as it was.
    const phone = window.matchMedia("(max-width: 767px)").matches;
    patchUI(phone ? { game: id, sidebar: null } : { game: id });
  };
  return (
    <div className="space-y-2.5">
      <p className="text-xs text-muted">{tr("Touch-friendly games that run right in the browser. Multiplayer games are played together on one device.")}</p>
      {GAMES.map((g, i) => (
        <button key={g.id} onClick={() => launch(g.id)} data-testid={`game-${g.id}`} style={{ ["--d" as string]: `${i * 40}ms` }}
          className="nx-anim-card nx-press group flex w-full items-center gap-3 rounded-2xl border border-line bg-gradient-to-br from-white/[0.06] to-white/[0.01] p-3 text-left transition hover:border-primary/60">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/15 text-primary transition group-hover:bg-primary/25">{g.icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-fg">{tr(g.name)}</span>
            <span className="block text-xs text-muted">{tr(g.about)}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] text-fg/80" title={tr("Players")}>
            <Users size={11} />{g.players}
          </span>
        </button>
      ))}
    </div>
  );
}
