import { useState } from "react";
import { Circle, X } from "lucide-react";
import { tr } from "../../lib/i18n.ts";
import { cx } from "../ui/primitives.tsx";

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
type Mark = "X" | "O" | null;

function winner(b: Mark[]): { mark: Mark; line: number[] } | null {
  for (const l of LINES) if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return { mark: b[l[0]], line: l };
  return null;
}

/** Tic-tac-toe (2 players on one device): players take turns; who starts alternates each round. */
export function Xox() {
  const [board, setBoard] = useState<Mark[]>(Array(9).fill(null));
  const [starter, setStarter] = useState<"X" | "O">("X");
  const [score, setScore] = useState({ X: 0, O: 0, draw: 0 });
  const filled = board.filter(Boolean).length;
  const turn: "X" | "O" = (filled % 2 === 0) === (starter === "X") ? "X" : "O";
  const win = winner(board);
  const over = !!win || filled === 9;

  const play = (i: number) => {
    if (board[i] || over) return;
    const next = board.slice();
    next[i] = turn;
    setBoard(next);
    const w = winner(next);
    if (w) setScore((s) => ({ ...s, [w.mark as "X" | "O"]: s[w.mark as "X" | "O"] + 1 }));
    else if (next.every(Boolean)) setScore((s) => ({ ...s, draw: s.draw + 1 }));
  };
  const nextRound = () => { setBoard(Array(9).fill(null)); setStarter((s) => (s === "X" ? "O" : "X")); };

  const status = win ? tr("{p} wins!", { p: win.mark! }) : filled === 9 ? tr("Draw") : tr("{p} to play", { p: turn });
  const badge = (m: "X" | "O") => (
    <div className={cx("flex items-center gap-2 rounded-2xl border px-4 py-2 transition", !over && turn === m ? "border-primary bg-primary/15" : "border-line")}>
      {m === "X" ? <X size={18} className="text-secondary" strokeWidth={3} /> : <Circle size={16} className="text-accent" strokeWidth={3} />}
      <span className="tabular-nums text-xl font-bold text-fg">{score[m]}</span>
    </div>
  );

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-5 p-4">
      <div className="flex items-center gap-3">
        {badge("X")}
        <span className="text-xs text-muted">{tr("Draws")}: {score.draw}</span>
        {badge("O")}
      </div>
      <div className="text-base font-semibold text-fg" data-testid="xox-status" aria-live="polite">{status}</div>
      <div className="grid aspect-square w-full grid-cols-3 gap-2.5" style={{ maxWidth: "min(24rem, calc(100vh - 16rem))" }}>
        {board.map((m, i) => (
          <button key={i} onClick={() => play(i)} data-testid="xox-cell" aria-label={m ?? tr("Empty")}
            className={cx("grid place-items-center rounded-2xl border bg-white/[0.04] transition active:scale-95",
              win?.line.includes(i) ? "border-primary bg-primary/25" : "border-line")}>
            {m === "X" && <X className="nx-anim-pop h-3/5 w-3/5 text-secondary" strokeWidth={2.5} />}
            {m === "O" && <Circle className="nx-anim-pop h-1/2 w-1/2 text-accent" strokeWidth={2.5} />}
          </button>
        ))}
      </div>
      <button className={cx("nx-press rounded-2xl px-6 py-2.5 text-sm font-semibold transition", over ? "bg-primary text-white" : "border border-line text-fg")} onClick={nextRound}>
        {over ? tr("Next round") : tr("Restart round")}
      </button>
    </div>
  );
}
