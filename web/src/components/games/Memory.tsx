import { useEffect, useState } from "react";
import { Anchor, Atom, Bird, Flame, Gem, Moon, Music, Rocket, Snowflake, Star, Sun, Zap, type LucideIcon } from "lucide-react";
import { tr } from "../../lib/i18n.ts";
import { cx } from "../ui/primitives.tsx";
import { readBest, saveBest } from "./common.ts";

const ICONS: LucideIcon[] = [Rocket, Star, Moon, Sun, Zap, Gem, Atom, Flame, Snowflake, Music, Anchor, Bird];
const BEST_KEY = "nx-game-memory-best";

interface Card { id: number; icon: number; open: boolean; done: boolean }

function deal(): Card[] {
  const picks = [...ICONS.keys()].sort(() => Math.random() - 0.5).slice(0, 8);
  const pairs = [...picks, ...picks];
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  return pairs.map((icon, id) => ({ id, icon, open: false, done: false }));
}

/** Memory (1 player): turn two cards at a time and find the eight pairs in as few moves as you can. */
export function Memory() {
  const [cards, setCards] = useState(deal);
  const [moves, setMoves] = useState(0);
  const [best, setBest] = useState(() => readBest(BEST_KEY));
  const open = cards.filter((c) => c.open && !c.done);
  const won = cards.every((c) => c.done);

  // Two unmatched cards stay face up for a moment, then turn back.
  useEffect(() => {
    if (open.length !== 2) return;
    const [a, b] = open;
    const t = window.setTimeout(() => {
      setCards((cs) => cs.map((c) => (c.id === a.id || c.id === b.id ? (a.icon === b.icon ? { ...c, done: true } : { ...c, open: false }) : c)));
    }, a.icon === b.icon ? 250 : 750);
    return () => window.clearTimeout(t);
  }, [open.length, open[0]?.id, open[1]?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!won) return;
    if (!best || moves < best) { saveBest(BEST_KEY, moves); setBest(moves); }
  }, [won]); // eslint-disable-line react-hooks/exhaustive-deps

  const flip = (c: Card) => {
    if (c.open || c.done || open.length >= 2) return;
    if (open.length === 1) setMoves((m) => m + 1);
    setCards((cs) => cs.map((x) => (x.id === c.id ? { ...x, open: true } : x)));
  };
  const restart = () => { setCards(deal()); setMoves(0); };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-4 p-4">
      <div className="flex w-full max-w-md items-center justify-between text-sm">
        <span className="text-muted">{tr("Moves")}: <b className="text-fg" data-testid="memory-moves">{moves}</b></span>
        <span className="text-muted">{tr("Best")}: <b className="text-fg">{best || "—"}</b></span>
        <button className="nx-press rounded-xl border border-line px-3 py-1.5 text-xs text-fg" onClick={restart}>{tr("New game")}</button>
      </div>
      <div className="grid aspect-square w-full max-w-md grid-cols-4 gap-2.5" style={{ maxWidth: "min(28rem, calc(100vh - 12rem))" }}>
        {cards.map((c) => {
          const Icon = ICONS[c.icon];
          const up = c.open || c.done;
          return (
            <button key={c.id} onClick={() => flip(c)} aria-label={up ? tr("Card") : tr("Hidden card")} data-testid="memory-card"
              className={cx("grid place-items-center rounded-2xl border transition duration-300 [transform-style:preserve-3d] active:scale-95",
                up ? "border-primary/60 bg-primary/20 text-fg [transform:rotateY(180deg)]" : "border-line bg-gradient-to-br from-white/[0.08] to-white/[0.02]",
                c.done && "opacity-60")}>
              {up ? <Icon className="h-1/2 w-1/2 [transform:rotateY(180deg)]" strokeWidth={1.8} /> : <span className="h-2 w-2 rounded-full bg-primary/50" />}
            </button>
          );
        })}
      </div>
      {won && (
        <div className="nx-anim-pop text-center">
          <div className="font-semibold text-fg">{tr("All pairs found in {n} moves!", { n: moves })}</div>
        </div>
      )}
    </div>
  );
}
