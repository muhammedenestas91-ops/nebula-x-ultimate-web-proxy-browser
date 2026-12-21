import { useEffect, useRef, useState } from "react";
import { tr } from "../../lib/i18n.ts";
import { readBest, roundRect, saveBest, themeColors, useCanvasSize, useFrameLoop, type Colors } from "./common.ts";

const BEST_KEY = "nx-game-starwing-best";

interface Pillar { x: number; gapY: number; passed: boolean }
type Phase = "ready" | "play" | "over";

/**
 * Star Wing (1 player): tap, click or press Space to boost a small ship through gaps between
 * asteroid pillars. Distances are measured in screen heights so the game feels the same on a
 * phone in portrait and on a wide desktop window.
 */
export function StarWing() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(canvas);
  const [phase, setPhase] = useState<Phase>("ready");
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => readBest(BEST_KEY));
  const colors = useRef<Colors>(themeColors());
  const w = useRef({ y: 0.45, vy: 0, t: 0, pillars: [] as Pillar[], score: 0, phase: "ready" as Phase, stars: [] as { x: number; y: number; z: number }[] });

  useEffect(() => {
    colors.current = themeColors();
    w.current.stars = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8 }));
  }, []);

  const flap = () => {
    const s = w.current;
    if (s.phase === "over") return;
    if (s.phase === "ready") { s.phase = "play"; setPhase("play"); }
    s.vy = -0.62;
  };
  const restart = () => {
    Object.assign(w.current, { y: 0.45, vy: 0, t: 0, pillars: [], score: 0, phase: "ready" });
    setScore(0);
    setPhase("ready");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        if (w.current.phase === "over") restart(); else flap();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useFrameLoop((dt) => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const { w: W, h: H, dpr } = size.current;
    const s = w.current;
    const col = colors.current;
    const unitW = W / H; // the screen's width in screen heights
    const shipX = Math.min(0.32 * unitW, 0.45);
    const pw = 0.12, gap = 0.3, speed = 0.34, spacing = 0.62;

    s.t += dt;
    if (s.phase === "ready") s.y = 0.45 + Math.sin(s.t * 3) * 0.02;
    if (s.phase === "play") {
      s.vy += 1.9 * dt;
      s.y += s.vy * dt;
      for (const p of s.pillars) p.x -= speed * dt;
      s.pillars = s.pillars.filter((p) => p.x > -pw);
      const last = s.pillars[s.pillars.length - 1];
      // New pillars enter just past the right edge, one spacing apart; the first comes in quickly.
      if (!last) s.pillars.push({ x: Math.min(unitW + 0.05, shipX + 0.9), gapY: 0.5, passed: false });
      else if (last.x < unitW + pw - spacing) s.pillars.push({ x: last.x + spacing, gapY: 0.22 + Math.random() * 0.56, passed: false });
      const r = 0.028;
      let hit = s.y - r < 0 || s.y + r > 1;
      for (const p of s.pillars) {
        if (shipX + r > p.x && shipX - r < p.x + pw && (s.y - r < p.gapY - gap / 2 || s.y + r > p.gapY + gap / 2)) hit = true;
        if (!p.passed && p.x + pw < shipX - r) { p.passed = true; s.score++; setScore(s.score); }
      }
      if (hit) {
        s.phase = "over";
        setPhase("over");
        if (s.score > readBest(BEST_KEY)) { saveBest(BEST_KEY, s.score); setBest(s.score); }
      }
    }

    // Draw (in CSS pixels).
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    const drift = s.phase === "over" ? 0 : dt;
    for (const st of s.stars) {
      st.x -= drift * 0.05 * st.z;
      if (st.x < 0) st.x += 1;
      g.globalAlpha = 0.25 + st.z * 0.6;
      g.fillStyle = st.z > 0.8 ? col.secondary : col.text;
      g.fillRect(st.x * W, st.y * H, st.z * 2, st.z * 2);
    }
    g.globalAlpha = 1;

    for (const p of s.pillars) {
      const x = p.x * H, pwPx = pw * H;
      const top = (p.gapY - gap / 2) * H, bot = (p.gapY + gap / 2) * H;
      const grad = g.createLinearGradient(x, 0, x + pwPx, 0);
      grad.addColorStop(0, col.primary);
      grad.addColorStop(1, col.accent);
      g.fillStyle = grad;
      g.globalAlpha = 0.85;
      roundRect(g, x, -20, pwPx, top + 20, 10); g.fill();
      roundRect(g, x, bot, pwPx, H - bot + 20, 10); g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = col.text;
      g.globalAlpha = 0.35;
      g.lineWidth = 1.5;
      roundRect(g, x, -20, pwPx, top + 20, 10); g.stroke();
      roundRect(g, x, bot, pwPx, H - bot + 20, 10); g.stroke();
      g.globalAlpha = 1;
    }

    // Ship: a small arrow that tilts with its speed, with a short engine flame.
    const sx = shipX * H, sy = s.y * H, R = 0.034 * H;
    g.save();
    g.translate(sx, sy);
    g.rotate(Math.max(-0.5, Math.min(0.9, s.vy * 1.2)));
    g.globalAlpha = 0.5 + 0.3 * Math.sin(s.t * 30);
    g.fillStyle = col.accent;
    g.beginPath(); g.moveTo(-R * 0.8, -R * 0.3); g.lineTo(-R * (1.4 + Math.random() * 0.4), 0); g.lineTo(-R * 0.8, R * 0.3); g.fill();
    g.globalAlpha = 1;
    g.fillStyle = col.secondary;
    g.beginPath(); g.moveTo(R, 0); g.lineTo(-R * 0.8, -R * 0.7); g.lineTo(-R * 0.45, 0); g.lineTo(-R * 0.8, R * 0.7); g.closePath(); g.fill();
    g.fillStyle = col.text;
    g.beginPath(); g.arc(R * 0.2, 0, R * 0.18, 0, Math.PI * 2); g.fill();
    g.restore();
  });

  return (
    <div className="relative h-full w-full select-none" onPointerDown={(e) => { if (e.button === 0 && phase !== "over") flap(); }}>
      <canvas ref={canvas} className="block h-full w-full" data-testid="starwing-canvas" />
      <div className="pointer-events-none absolute inset-x-0 top-4 text-center">
        <div className="tabular-nums text-5xl font-bold text-fg drop-shadow" data-testid="game-score">{score}</div>
        <div className="mt-1 text-xs text-muted">{tr("Best")}: {best}</div>
      </div>
      {phase === "ready" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[18%] text-center text-sm text-fg/90 nx-anim-fade">{tr("Tap, click or press Space to fly")}</div>
      )}
      {phase === "over" && (
        <div className="absolute inset-0 grid place-items-center bg-black/40 nx-anim-fade">
          <div className="nx-anim-pop rounded-3xl border border-line bg-surface/95 px-8 py-6 text-center shadow-xl">
            <div className="text-lg font-semibold text-fg">{tr("Game over")}</div>
            <div className="mt-1 text-sm text-muted">{tr("Score")}: {score} · {tr("Best")}: {best}</div>
            <button className="nx-press mt-4 rounded-2xl bg-primary px-6 py-2.5 text-sm font-semibold text-white" onPointerDown={(e) => e.stopPropagation()} onClick={restart} data-testid="game-again">{tr("Play again")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
