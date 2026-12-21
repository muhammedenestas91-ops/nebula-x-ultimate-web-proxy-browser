import { useEffect, useRef, useState } from "react";
import { tr } from "../../lib/i18n.ts";
import { cx } from "../ui/primitives.tsx";

const WIN = 5;
const KEYS = ["KeyQ", "KeyP", "KeyZ", "KeyM"];
const KEY_LABEL = ["Q", "P", "Z", "M"];
const COLORS = ["var(--nx-primary)", "var(--nx-secondary)", "var(--nx-accent)", "#facc15"];

type Phase = "setup" | "wait" | "go" | "point" | "over";

/**
 * Reflex Arena (2–4 players on one device): everyone gets a zone of the screen, turned to face
 * them. After a random wait the arena lights up; the first to tap their zone gets a point.
 * Tapping too early costs a point. Keys Q, P, Z, M play on a keyboard. First to 5 wins.
 */
export function ReflexArena() {
  const [players, setPlayers] = useState(2);
  const [phase, setPhase] = useState<Phase>("setup");
  const [score, setScore] = useState<number[]>([0, 0, 0, 0]);
  const [last, setLast] = useState<{ who: number; early: boolean } | null>(null);
  const timer = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const scoreRef = useRef(score);
  scoreRef.current = score;

  const clear = () => window.clearTimeout(timer.current);
  const arm = () => {
    clear();
    setPhase("wait");
    timer.current = window.setTimeout(() => setPhase("go"), 1500 + Math.random() * 2500);
  };
  const start = (n: number) => { setPlayers(n); setScore([0, 0, 0, 0]); setLast(null); arm(); };

  const tap = (who: number) => {
    const p = phaseRef.current;
    if (who >= players || (p !== "wait" && p !== "go")) return;
    clear();
    const early = p === "wait";
    setLast({ who, early });
    const next = scoreRef.current.slice();
    next[who] = early ? Math.max(0, next[who] - 1) : next[who] + 1;
    const done = !early && next[who] >= WIN;
    phaseRef.current = done ? "over" : "point"; // a second tap in the same frame scores nothing
    setScore(next);
    setPhase(phaseRef.current);
    if (!done) timer.current = window.setTimeout(arm, 1300);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { const i = KEYS.indexOf(e.code); if (i >= 0 && !e.repeat) { e.preventDefault(); tap(i); } };
    // Leaving the page mid-round would let the timer run unseen: start the round again on return.
    const onVis = () => { if (document.hidden && (phaseRef.current === "wait" || phaseRef.current === "go")) { clear(); setPhase("point"); setLast(null); timer.current = window.setTimeout(arm, 1300); } };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("visibilitychange", onVis); };
  }, [players]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => clear, []);

  if (phase === "setup") {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-6 p-6 text-center">
        <p className="max-w-sm text-sm text-muted">{tr("Wait for the arena to light up, then tap your zone first. Tapping too early costs a point. First to 5 wins.")}</p>
        <div className="flex gap-3">
          {[2, 3, 4].map((n) => (
            <button key={n} onClick={() => start(n)} data-testid={`reflex-${n}`}
              className="nx-press flex w-24 flex-col items-center gap-1 rounded-3xl border border-line bg-white/[0.04] py-5 text-fg hover:border-primary/60">
              <span className="tabular-nums text-3xl font-bold">{n}</span>
              <span className="text-xs text-muted">{tr("players")}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Zone layout: players on the far side see their zone (and its text) turned toward them.
  const flipped = (i: number) => (players === 2 ? i === 1 : players === 3 ? i === 0 : i < 2);
  const grid = players === 2 ? "grid-rows-2" : players === 3 ? "grid-cols-2 grid-rows-2" : "grid-cols-2 grid-rows-2";
  const order = players === 2 ? [1, 0] : players === 3 ? [0, 1, 2] : [1, 0, 2, 3]; // far side on top

  return (
    <div className={cx("grid h-full w-full touch-none select-none gap-1.5 p-1.5", grid)}>
      {order.map((i) => {
        const won = last?.who === i && !last.early;
        const early = last?.who === i && last.early;
        const lit = phase === "go";
        const winnerNow = phase === "over" && won;
        return (
          <button key={i} data-testid={`reflex-zone-${i}`} onPointerDown={(e) => { e.preventDefault(); if (phase === "over") return; tap(i); }}
            className={cx("relative flex items-center justify-center overflow-hidden rounded-3xl border-2 transition-colors duration-150",
              players === 3 && i === 0 && "col-span-2")}
            style={{
              borderColor: COLORS[i],
              background: lit ? COLORS[i] : won || winnerNow ? `color-mix(in srgb, ${COLORS[i]} 45%, transparent)` : early ? "rgb(239 68 68 / 0.25)" : `color-mix(in srgb, ${COLORS[i]} 10%, transparent)`,
            }}>
            <div className={cx("flex flex-col items-center gap-1", flipped(i) && "rotate-180")}>
              <span className={cx("tabular-nums text-5xl font-bold", lit ? "text-black/80" : "text-fg")}>{score[i]}</span>
              <span className={cx("text-sm font-semibold", lit ? "text-black/80" : "text-fg/80")}>
                {phase === "go" ? tr("TAP!") : phase === "over" ? (winnerNow ? tr("You win!") : "") : early ? tr("Too early! −1") : won ? "+1" : phase === "wait" ? tr("Wait…") : ""}
              </span>
              <span className={cx("text-[10px]", lit ? "text-black/60" : "text-muted")}>{tr("Player {n}", { n: i + 1 })} · {KEY_LABEL[i]}</span>
            </div>
          </button>
        );
      })}
      {phase === "over" && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-10 flex justify-center gap-3">
          <button className="nx-press pointer-events-auto rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-white shadow-xl" onClick={() => start(players)} data-testid="game-again">{tr("Play again")}</button>
          <button className="nx-press pointer-events-auto rounded-2xl border border-line bg-surface px-6 py-2.5 text-sm font-semibold text-fg shadow-xl" onClick={() => { clear(); setPhase("setup"); }}>{tr("Players")}</button>
        </div>
      )}
    </div>
  );
}
