import { useEffect } from "react";
import { X } from "lucide-react";
import { tr } from "../../lib/i18n.ts";
import { patchUI, useStore } from "../../lib/store.ts";
import { GAMES } from "./games.tsx";

/** Full-screen window for the game that is open, above the browser. Esc or the close button leaves it. */
export function GameHost() {
  const id = useStore((s) => s.ui.game);
  const game = GAMES.find((g) => g.id === id);
  useEffect(() => {
    if (!game) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") patchUI({ game: null }); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game]);
  if (!game) return null;
  const { Component } = game;
  return (
    <div className="nx-anim-dialog fixed inset-0 z-[95] flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={tr(game.name)} data-testid="game-host">
      <header className="safe-top flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-primary">{game.icon}</span>
        <h2 className="text-sm font-semibold text-fg">{tr(game.name)}</h2>
        <button onClick={() => patchUI({ game: null })} aria-label={tr("Close game")} data-testid="game-close"
          className="nx-press ml-auto grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-fg hover:bg-white/15"><X size={18} /></button>
      </header>
      <div className="safe-bottom relative min-h-0 flex-1 touch-manipulation overflow-hidden"><Component key={game.id} /></div>
    </div>
  );
}
