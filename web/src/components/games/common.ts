import { useEffect, useRef } from "react";

/** Theme colours for canvas drawing, read from the CSS variables of the active theme. */
export function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    bg: v("--nx-bg", "#050509"),
    surface: v("--nx-surface", "#0b0b14"),
    primary: v("--nx-primary", "#8b5cf6"),
    secondary: v("--nx-secondary", "#00d4ff"),
    accent: v("--nx-accent", "#ff0080"),
    text: v("--nx-text", "#e7e7f2"),
    muted: v("--nx-muted", "#8d8ca8"),
  };
}
export type Colors = ReturnType<typeof themeColors>;

/**
 * Runs `step(dt)` once per animation frame while the page is visible. requestAnimationFrame
 * already stops in background tabs; dt is capped so a long pause doesn't make objects jump.
 */
export function useFrameLoop(step: (dt: number) => void, running = true) {
  const ref = useRef(step);
  ref.current = step;
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      ref.current(dt);
      raf = requestAnimationFrame(tick);
    };
    const onVis = () => { last = performance.now(); };
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", onVis); };
  }, [running]);
}

/** Keeps a canvas's pixel size in step with its CSS size (capped at 2× for speed). Returns the CSS size. */
export function useCanvasSize(canvas: React.RefObject<HTMLCanvasElement | null>) {
  const size = useRef({ w: 1, h: 1, dpr: 1 });
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr };
      c.width = Math.round(size.current.w * dpr);
      c.height = Math.round(size.current.h * dpr);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [canvas]);
  return size;
}

export function readBest(key: string): number {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}
export function saveBest(key: string, n: number) {
  try { localStorage.setItem(key, String(n)); } catch { /* storage full or blocked */ }
}

/** A rounded rectangle path (CanvasRenderingContext2D.roundRect is not in every WebView). */
export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
