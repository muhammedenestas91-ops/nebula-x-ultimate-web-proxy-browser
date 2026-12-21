import { useEffect, useRef, useState } from "react";
import { tr } from "../../lib/i18n.ts";
import { roundRect, themeColors, useCanvasSize, useFrameLoop, type Colors } from "./common.ts";

const WIN = 5;

/**
 * Neon Duel (2 players on one device): one paddle at the bottom, one at the top. Each player
 * drags anywhere in their own half (several fingers at once work), or uses ←/→ (bottom) and
 * A/D (top). The ball speeds up a little on every hit; first to 5 wins.
 */
export function NeonDuel() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(canvas);
  const colors = useRef<Colors>(themeColors());
  const [score, setScore] = useState<[number, number]>([0, 0]); // [bottom, top]
  const [winner, setWinner] = useState<0 | 1 | null>(null);
  const s = useRef({
    p: [0.5, 0.5], // paddle centres, 0..1 of the width
    ball: { x: 0.5, y: 0.5, vx: 0, vy: 0 },
    serveIn: 1, toward: 0 as 0 | 1, score: [0, 0], over: false,
    keys: new Set<string>(), touches: new Map<number, 0 | 1>(),
  });

  useEffect(() => { colors.current = themeColors(); }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(e.code)) { e.preventDefault(); s.current.keys.add(e.code); } };
    const up = (e: KeyboardEvent) => s.current.keys.delete(e.code);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const restart = () => {
    Object.assign(s.current, { p: [0.5, 0.5], ball: { x: 0.5, y: 0.5, vx: 0, vy: 0 }, serveIn: 1, toward: Math.random() < 0.5 ? 0 : 1, score: [0, 0], over: false });
    setScore([0, 0]);
    setWinner(null);
  };

  const pointer = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const st = s.current;
    let who = st.touches.get(e.pointerId);
    if (e.type === "pointerdown") {
      who = e.clientY - r.top > r.height / 2 ? 0 : 1;
      st.touches.set(e.pointerId, who);
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    }
    if (who === undefined) return;
    st.p[who] = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const release = (e: React.PointerEvent) => s.current.touches.delete(e.pointerId);

  useFrameLoop((dt) => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const { w: W, h: H, dpr } = size.current;
    const st = s.current;
    const col = colors.current;
    const pw = Math.min(0.32, 150 / W); // paddle width, fraction of the width
    const ph = 14, margin = 26, r = Math.max(7, Math.min(W, H) * 0.018);
    const ball = st.ball;

    // Keyboard paddles.
    const kv = 1.3 * dt;
    if (st.keys.has("ArrowLeft")) st.p[0] -= kv;
    if (st.keys.has("ArrowRight")) st.p[0] += kv;
    if (st.keys.has("KeyA")) st.p[1] -= kv;
    if (st.keys.has("KeyD")) st.p[1] += kv;
    st.p = st.p.map((x) => Math.max(pw / 2, Math.min(1 - pw / 2, x)));

    if (!st.over) {
      if (st.serveIn > 0) {
        st.serveIn -= dt;
        ball.x = 0.5; ball.y = 0.5;
        if (st.serveIn <= 0) {
          const sp = Math.max(H * 0.55, 320);
          const a = (Math.random() - 0.5) * 0.9;
          ball.vx = Math.sin(a) * sp / W;
          ball.vy = (st.toward === 0 ? 1 : -1) * Math.cos(a) * sp / H;
        }
      } else {
        const prevY = ball.y;
        ball.x += ball.vx * dt;
        ball.y += ball.vy * dt;
        const rx = r / W, ry = r / H;
        if (ball.x < rx) { ball.x = rx; ball.vx = Math.abs(ball.vx); }
        if (ball.x > 1 - rx) { ball.x = 1 - rx; ball.vx = -Math.abs(ball.vx); }
        const bottomY = 1 - (margin + ph) / H, topY = (margin + ph) / H;
        const bounce = (who: 0 | 1) => {
          const off = (ball.x - st.p[who]) / (pw / 2); // -1..1 across the paddle
          const sp = Math.min(Math.hypot(ball.vx * W, ball.vy * H) * 1.06, Math.max(H, W) * 1.6);
          const a = off * 1.0;
          ball.vx = Math.sin(a) * sp / W;
          ball.vy = (who === 0 ? -1 : 1) * Math.cos(a) * sp / H;
        };
        if (ball.vy > 0 && ball.y + ry >= bottomY && prevY + ry <= bottomY + 0.002 && Math.abs(ball.x - st.p[0]) <= pw / 2 + rx) { ball.y = bottomY - ry; bounce(0); }
        if (ball.vy < 0 && ball.y - ry <= topY && prevY - ry >= topY - 0.002 && Math.abs(ball.x - st.p[1]) <= pw / 2 + rx) { ball.y = topY + ry; bounce(1); }
        const scored: 0 | 1 | null = ball.y > 1 + ry ? 1 : ball.y < -ry ? 0 : null;
        if (scored !== null) {
          st.score[scored]++;
          setScore([st.score[0], st.score[1]]);
          st.toward = scored === 0 ? 1 : 0; // serve toward the player who conceded
          st.serveIn = 0.9;
          if (st.score[scored] >= WIN) { st.over = true; setWinner(scored); }
        }
      }
    }

    // Draw.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.08;
    g.fillStyle = col.secondary;
    g.fillRect(0, H / 2, W, H / 2);
    g.fillStyle = col.accent;
    g.fillRect(0, 0, W, H / 2);
    g.globalAlpha = 0.35;
    g.strokeStyle = col.muted;
    g.setLineDash([8, 10]);
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    g.setLineDash([]);
    g.beginPath(); g.arc(W / 2, H / 2, Math.min(W, H) * 0.12, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;

    const paddle = (who: 0 | 1, color: string) => {
      const x = (st.p[who] - pw / 2) * W, y = who === 0 ? H - margin - ph : margin;
      g.globalAlpha = 0.25;
      g.fillStyle = color;
      roundRect(g, x - 4, y - 4, pw * W + 8, ph + 8, 12); g.fill();
      g.globalAlpha = 1;
      roundRect(g, x, y, pw * W, ph, 7); g.fill();
    };
    paddle(0, col.secondary);
    paddle(1, col.accent);

    if (!st.over) {
      g.globalAlpha = 0.25;
      g.fillStyle = col.text;
      g.beginPath(); g.arc(ball.x * W - ball.vx * W * 0.03, ball.y * H - ball.vy * H * 0.03, r * 0.85, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
      g.fillStyle = col.text;
      g.beginPath(); g.arc(ball.x * W, ball.y * H, r, 0, Math.PI * 2); g.fill();
    }
  });

  const label = (who: 0 | 1) => (
    <div className={"pointer-events-none absolute right-4 flex flex-col items-end " + (who === 0 ? "bottom-[22%]" : "top-[22%] rotate-180")}>
      <span className={"tabular-nums text-4xl font-bold " + (who === 0 ? "text-secondary" : "text-accent")}>{score[who]}</span>
    </div>
  );

  return (
    <div className="relative h-full w-full touch-none select-none" onPointerDown={pointer} onPointerMove={pointer} onPointerUp={release} onPointerCancel={release}>
      <canvas ref={canvas} className="block h-full w-full" data-testid="duel-canvas" />
      {label(0)}
      {label(1)}
      <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[11px] text-muted">{tr("Drag in your half · keys ←/→")}</div>
      <div className="pointer-events-none absolute inset-x-0 top-2 rotate-180 text-center text-[11px] text-muted">{tr("Drag in your half · keys A/D")}</div>
      {winner !== null && (
        <div className="absolute inset-0 grid place-items-center bg-black/45 nx-anim-fade" onPointerDown={(e) => e.stopPropagation()}>
          <div className={"nx-anim-pop rounded-3xl border border-line bg-surface/95 px-8 py-6 text-center shadow-xl " + (winner === 1 ? "rotate-180" : "")}>
            <div className="text-lg font-semibold text-fg">{tr("You win!")}</div>
            <div className="mt-1 text-sm text-muted">{score[0]} – {score[1]}</div>
            <button className="nx-press mt-4 rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-white" onClick={restart} data-testid="game-again">{tr("Play again")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
