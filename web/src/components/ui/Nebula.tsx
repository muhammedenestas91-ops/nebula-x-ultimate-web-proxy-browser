import { useEffect, useRef } from "react";
import type { ThemeId } from "../../lib/store.ts";

/*
 * Backdrop for the futuristic style: a WebGL fragment shader that draws, in the active theme's colours,
 * slowly drifting nebula clouds (domain-warped noise), twinkling stars with soft round cores, and a neon
 * perspective grid rolling toward the viewer under a glowing horizon. Original code, no images or video.
 *
 * Cost control (same rules as the elegant style's water):
 *  - up to 60 frames a second, nothing while the tab is hidden, off screen or covered;
 *  - resolution starts at one buffer pixel per CSS pixel and steps down while the frame rate stays under
 *    ~45 fps; past the last step the picture stays still;
 *  - grid lines are anti-aliased analytically from their on-screen footprint and fade out before they get
 *    thinner than a pixel, so the distance never shimmers (no moiré);
 *  - reduced motion, effects "off" or no hardware GPU: one still frame. Without WebGL the CSS backdrop shows.
 */

/** [background, primary, secondary, accent] per theme — the same values as the CSS theme variables. */
const PALETTE: Record<ThemeId, [string, string, string, string]> = {
  nebula: ["#050509", "#8b5cf6", "#00d4ff", "#ff0080"],
  cyber: ["#02060c", "#00d4ff", "#39ffb6", "#8b5cf6"],
  amoled: ["#000000", "#a78bfa", "#00d4ff", "#ff0080"],
  crimson: ["#0a0305", "#ef4444", "#fb7185", "#f59e0b"],
  midnight: ["#060914", "#6366f1", "#38bdf8", "#f472b6"],
  emerald: ["#020a07", "#10b981", "#a3e635", "#22d3ee"],
  gold: ["#0a0803", "#f59e0b", "#fde047", "#fb7185"],
  ice: ["#04080c", "#7dd3fc", "#e0f2fe", "#a5b4fc"],
  sakura: ["#0b0509", "#f472b6", "#f9a8d4", "#c084fc"],
};
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 r;      // drawing-buffer size in pixels
uniform float t;     // seconds
uniform float k;     // drawing-buffer pixels per CSS pixel
uniform vec3 cb;     // background
uniform vec3 c1;     // primary
uniform vec3 c2;     // secondary
uniform vec3 c3;     // accent

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = m * p; a *= 0.5; }
  return s;
}

// One layer of stars: at most one per cell, a soft round core sized in CSS pixels, gentle twinkle.
vec3 stars(vec2 uv, float scale, float seed, float minSize, float maxSize) {
  vec2 g = uv * scale;
  vec2 id = floor(g);
  float h = hash(id + seed);
  if (h < 0.78) return vec3(0.0);
  vec2 o = (vec2(hash(id + seed + 1.3), hash(id + seed + 7.1)) - 0.5) * 0.7;
  float d = length(fract(g) - 0.5 - o) / scale * r.y;       // distance in buffer pixels
  float size = mix(minSize, maxSize, hash(id + seed + 3.7)) * k;
  float tw = 0.55 + 0.45 * sin(t * (0.6 + 2.4 * hash(id + seed + 5.5)) + h * 40.0);
  float core = exp(-d * d / (size * size));
  vec3 tint = mix(vec3(1.0), mix(c2, c1, hash(id + seed + 9.1)), 0.35);
  return tint * core * tw * smoothstep(0.78, 1.0, h) * 1.6;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * r) / r.y;              // y up, -0.5 .. 0.5
  float hz = -0.04;                                          // horizon (46% from the bottom)
  vec3 col = cb;

  if (uv.y > hz) {
    // Nebula: domain-warped clouds that drift very slowly.
    vec2 p = uv * 1.35 + vec2(0.0, 0.3);
    vec2 q = vec2(fbm(p + vec2(0.0, t * 0.012)), fbm(p + vec2(5.2, 1.3) - vec2(t * 0.010, 0.0)));
    float n = fbm(p * 1.3 + 2.4 * q + vec2(t * 0.008, -t * 0.004));
    vec3 neb = mix(c1, c2, smoothstep(0.25, 0.85, q.x));
    neb = mix(neb, c3, 0.55 * smoothstep(0.5, 0.95, q.y));
    float dens = smoothstep(0.28, 0.82, n);
    // Calmer in the middle, where the clock, logo and search box sit.
    float calm = 0.4 + 0.6 * smoothstep(0.1, 0.65, length(uv * vec2(0.75, 1.25) - vec2(0.0, 0.08)));
    float lift = smoothstep(hz, hz + 0.5, uv.y);              // thinner near the horizon
    col += neb * (dens * dens * 1.3 + n * 0.14) * calm * (0.5 + 0.5 * lift);
    // Dark dust lanes give the clouds depth.
    col *= 1.0 - 0.35 * smoothstep(0.55, 0.85, fbm(p * 2.6 - q * 1.5 + 7.0));
    // Stars drift a touch slower than the clouds (parallax), fading out toward the horizon.
    vec2 su = uv + vec2(t * 0.0015, 0.0);
    vec3 st = stars(su, 34.0, 1.0, 0.9, 1.9) + stars(su * 1.7 + 3.1, 52.0, 17.0, 0.6, 1.2) * 0.8;
    col += st * smoothstep(hz, hz + 0.12, uv.y);
  } else {
    // Neon grid on a plane under the horizon, rolling toward the viewer.
    float dy = hz - uv.y;
    float z = 0.35 / dy;                                      // depth along the plane
    float x = uv.x * z * 1.6;
    float zz = z * 1.6 + t * 0.55;
    float fx = z * 1.6 / r.y;                                 // plane units per buffer pixel, across
    float fz = z * z * 1.6 / 0.35 / r.y;                      // ... and along the depth
    float lx = abs(fract(x + 0.5) - 0.5);
    float lz = abs(fract(zz + 0.5) - 0.5);
    float wx = fx * 1.1 + 0.006, wz = fz * 1.1 + 0.006;
    float ax = (1.0 - smoothstep(0.0, wx, lx)) * (1.0 - smoothstep(0.08, 0.35, fx));
    float az = (1.0 - smoothstep(0.0, wz, lz)) * (1.0 - smoothstep(0.08, 0.35, fz));
    float gx = exp(-lx / (wx * 5.0)) * 0.35 * (1.0 - smoothstep(0.04, 0.2, fx));
    float gz = exp(-lz / (wz * 5.0)) * 0.35 * (1.0 - smoothstep(0.04, 0.2, fz));
    float fog = smoothstep(0.0, 0.32, dy);                    // lines dissolve into the horizon haze
    vec3 lines = c2 * (ax + gx) * 0.85 + c1 * (az + gz);
    col = cb * 0.7 + lines * fog * 0.9;
    // A faint reflection of the sky glow on the floor near the horizon.
    col += mix(c1, c3, 0.3) * 0.10 * exp(-dy * 9.0);
  }

  // Horizon glow: a thin bright line inside a wide soft haze.
  float h = abs(uv.y - hz);
  col += c2 * (exp(-h * r.y / (2.2 * k)) * 0.55 + exp(-h * 22.0) * 0.10);
  col += c1 * exp(-h * 7.0) * 0.06;

  // Vignette, gentle tone curve, and a fixed dither against banding.
  col *= 1.0 - 0.35 * dot(uv * vec2(0.7, 1.0), uv * vec2(0.7, 1.0));
  col = col / (1.0 + col * 0.35);
  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const SCALES = [1, 0.82, 0.66, 0.52, 0.4];

export function Nebula({ theme, still = false, paused = false }: { theme: ThemeId; still?: boolean; paused?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  const kickRef = useRef<() => void>(() => {});
  const colorsRef = useRef<(id: ThemeId) => void>(() => {});
  useEffect(() => { pausedRef.current = paused; kickRef.current(); }, [paused]);
  useEffect(() => { colorsRef.current(theme); }, [theme]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) return;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    let prog: WebGLProgram;
    try {
      prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    } catch { return; }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uR = u("r"), uT = u("t"), uK = u("k"), uB = u("cb"), u1 = u("c1"), u2 = u("c2"), u3 = u("c3");

    let level = 0, sizedLevel = -1;
    const size = () => {
      const w = canvas.clientWidth || 1, hgt = canvas.clientHeight || 1;
      const kk = Math.min(Math.min(window.devicePixelRatio || 1, 1) * SCALES[level], 1600 / w);
      const W = Math.max(1, Math.round(w * kk)), H = Math.max(1, Math.round(hgt * kk));
      const off = Math.abs(W - canvas.width) / canvas.width > 0.12 || Math.abs(H - canvas.height) / canvas.height > 0.12;
      if (sizedLevel !== level || off) {
        sizedLevel = level;
        canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H);
        gl.uniform2f(uR, W, H);
        gl.uniform1f(uK, W / w);
      }
    };
    const t0 = performance.now() - 20_000;
    const draw = (now: number) => { size(); gl.uniform1f(uT, ((now - t0) / 1000) % 14_400); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    const setColors = (id: ThemeId) => {
      const [b, p, s, a] = (PALETTE[id] ?? PALETTE.nebula).map(rgb);
      gl.uniform3fv(uB, b); gl.uniform3fv(u1, p); gl.uniform3fv(u2, s); gl.uniform3fv(u3, a);
    };
    setColors(theme);

    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    const reduce = still || software || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      colorsRef.current = (id) => { setColors(id); draw(performance.now()); };
      draw(performance.now());
      const ro = new ResizeObserver(() => draw(performance.now()));
      ro.observe(canvas);
      return () => { colorsRef.current = () => {}; ro.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
    }

    let raf = 0, last = 0, onScreen = true, stopped = false, frames = 0, spent = 0;
    const loop = (now: number) => {
      raf = 0;
      if (stopped || document.hidden || !onScreen || pausedRef.current) return;
      if (!last || now - last >= 15) {
        if (last) {
          spent += Math.min(now - last, 250); frames++;
          if (frames >= 40) {
            if (spent / frames > 22) {
              if (level < SCALES.length - 1) level++;
              else { stopped = true; return; }
            }
            frames = 0; spent = 0;
          }
        }
        last = now; draw(now);
      }
      raf = requestAnimationFrame(loop);
    };
    const kick = () => { last = 0; frames = 0; spent = 0; if (!raf && !stopped && !document.hidden && onScreen && !pausedRef.current) raf = requestAnimationFrame(loop); };
    kickRef.current = kick;
    colorsRef.current = (id) => { setColors(id); if (stopped || pausedRef.current) draw(performance.now()); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; kick(); });
    io.observe(canvas);
    document.addEventListener("visibilitychange", kick);
    kick();
    return () => {
      kickRef.current = () => {}; colorsRef.current = () => {};
      cancelAnimationFrame(raf); io.disconnect(); document.removeEventListener("visibilitychange", kick);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  // The theme is applied through colorsRef; only `still` rebuilds the renderer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);

  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" data-testid="nebula" />;
}
