import { waterGrade, type ElegantTint } from "../../lib/tints.ts";
import { useEffect, useRef } from "react";

/*
 * Night-sea backdrop for the "elegant" style: a WebGL fragment shader (procedural open water seen from a low
 * camera gliding slowly forward, lit by a low moon, with sky reflection, fresnel and fine glints). Original
 * code, no video or image, so nothing ever restarts.
 *
 * Cost control:
 *  - up to 60 frames a second (also on 90/120 Hz screens), nothing while the tab is hidden or off screen;
 *  - resolution adapts: it starts near the screen's CSS resolution and steps down while the frame rate stays
 *    under ~45 fps; if even the lowest step cannot keep up, the last frame stays as a still picture;
 *  - the drawing buffer is resized only for real size changes (not for a phone's address bar sliding), so
 *    the picture never flashes or jumps;
 *  - the noise that bends each wave train is computed once per pixel and shared by the three height samples
 *    used for the surface normal; detail fades with distance (no shimmering, fewer wasted octaves);
 *  - the noise hash works on wrapped cell numbers, so it stays exact (no blocky pattern) however far the
 *    camera has travelled;
 *  - reduced motion, effects "off" or no hardware GPU (software rasterizer): one still frame.
 * Without WebGL the canvas stays transparent and the CSS gradient behind it shows.
 */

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
uniform vec3 grade;  // colour grade for the chosen accent (1, 1, 1 = moonlight)

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  // Each lattice point is wrapped from its own coordinates, so the two cells that share it always compute it
  // from the same number. (Wrapping the cell first and adding 1 after made GPUs that round mod(289, 289) to
  // 289 instead of 0 disagree across x = 0: a hard line down the middle of the screen.)
  float a = hash(mod(i, 289.0)), b = hash(mod(i + vec2(1.0, 0.0), 289.0));
  float c = hash(mod(i + vec2(0.0, 1.0), 289.0)), d = hash(mod(i + vec2(1.0, 1.0), 289.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Water height at p, p+(e,0) and p+(0,e) (x, y, z), for the surface normal. Each train is a sine bent by a
// little noise and raised to a power: narrow crests, wide troughs. 'lod' (0..1) removes the finest trains
// where one pixel covers a lot of water.
vec3 sea3(vec2 p, float e, float lod){
  vec3 h = vec3(0.0);
  float amp = 0.5, f = 0.55;
  vec2 d = normalize(vec2(0.35, 1.0));
  const mat2 turn = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float fade = clamp(lod * 6.0 - fi, 0.0, 1.0);
    if (fade <= 0.0) break;
    float x0 = dot(p, d) * f + t * (0.55 + 0.32 * fi) + 1.7 * noise(p * f * 0.35);
    vec3 x = x0 + vec3(0.0, d.x * e * f, d.y * e * f);
    h += amp * fade * pow(0.5 + 0.5 * sin(x), vec3(1.4 + 0.45 * fi));
    d = turn * d; f *= 1.9; amp *= 0.5;
  }
  return h;
}

vec3 sky(vec3 dir, vec3 moon){
  float up = clamp(dir.y, 0.0, 1.0);
  vec3 c = mix(vec3(0.060, 0.085, 0.115), vec3(0.012, 0.018, 0.030), pow(up, 0.45));
  float m = max(dot(dir, moon), 0.0);
  c += vec3(1.00, 0.86, 0.62) * (pow(m, 900.0) * 6.0 + pow(m, 40.0) * 0.18 + pow(m, 6.0) * 0.05);
  return c;
}

void main(){
  vec2 q = (gl_FragCoord.xy - 0.5 * r) / r.y;
  // Camera a little above the water, looking slightly down; the horizon sits just above the top edge.
  vec3 ro = vec3(0.0, 1.35, t * 0.35);
  vec3 rd = normalize(vec3(q.x, q.y - 0.62, 1.25));
  vec3 moon = normalize(vec3(-0.06, 0.16, 1.0));

  float dist = ro.y / max(-rd.y, 0.02);
  vec2 p = ro.xz + rd.xz * dist;
  float lod = clamp(1.25 - dist * 0.045 / (k + 0.35), 0.15, 1.0);

  float e = 0.012 + dist * 0.0025;
  vec3 hs = sea3(p, e, lod);
  float h0 = hs.x;
  vec3 n = normalize(vec3(h0 - hs.y, e * 2.2, h0 - hs.z));
  // Far away the surface reads as smoother: lean normals toward up with distance.
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), clamp(dist * 0.02, 0.0, 0.55)));

  vec3 rf = reflect(rd, n);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
  vec3 deep = vec3(0.010, 0.026, 0.036) + vec3(0.020, 0.045, 0.055) * smoothstep(0.15, 0.75, h0);
  vec3 col = mix(deep, sky(rf, moon), clamp(fres, 0.0, 1.0));

  // Moon glints: sharp, a little brighter in a wide soft band under the moon (not a narrow stripe).
  float s = max(dot(rf, moon), 0.0);
  float px = q.x + 0.06;               // (pow() of a negative number is undefined in GLSL: square by hand)
  float path = exp(-px * px * 1.6);
  // The sharpest glint is limited by distance: far away a glint is smaller than a pixel and would only twinkle.
  float tight = mix(900.0, 260.0, clamp(dist * 0.08, 0.0, 1.0));
  col += vec3(1.0, 0.84, 0.58) * (pow(s, 200.0) * 1.5 + pow(s, tight) * 2.6) * (0.4 + 0.8 * path);
  // Soft sheen so nearby waves keep their shape where the moon is not reflected.
  col += vec3(0.30, 0.36, 0.42) * pow(s, 10.0) * 0.06 + vec3(0.05, 0.07, 0.09) * smoothstep(0.3, 0.9, h0) * (1.0 - fres);

  // A few slow motes in the air, sized in CSS pixels so they stay crisp at any resolution.
  vec2 g = gl_FragCoord.xy / (k * 70.0) + vec2(t * 0.05, t * 0.02);
  vec2 cell = mod(floor(g), 289.0); float rnd = hash(cell);
  float dm = length(fract(g) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.6) * 70.0;
  col += step(0.965, rnd) * smoothstep(1.6, 0.4, dm) * (0.35 + 0.35 * sin(t * 1.3 + rnd * 50.0)) * vec3(0.9, 0.92, 1.0);

  // Gentle vignette, tone map, gamma, and dither (dark gradients band without it).
  vec2 uv = gl_FragCoord.xy / r;
  col *= 0.78 + 0.22 * smoothstep(0.95, 0.25, length(uv - vec2(0.5, 0.55)));
  col = col / (1.0 + col);
  col = pow(col, vec3(0.88));
  // Fixed dither pattern: a pattern that changed every frame would read as grain crawling over the picture.
  // Shade for legibility of the text above (darker at the edges, the top and the bottom). Drawn here and not as
  // a CSS layer over the canvas: phones paint such layers in tiles, and a tile that lags behind the moving
  // canvas showed as a hard line across the water.
  float top = 1.0 - uv.y;
  vec2 e2 = vec2((uv.x - 0.5) / 1.2, (top - 0.42) / 0.75);
  vec3 shade = vec3(0.020, 0.027, 0.039);
  col = mix(col, shade, 0.45 * clamp((length(e2) - 0.45) / 0.55, 0.0, 1.0));
  col = mix(col, shade, 0.25 * clamp(1.0 - top / 0.25, 0.0, 1.0));
  col = mix(col, shade, 0.70 * clamp((top - 0.75) / 0.25, 0.0, 1.0));
  col *= grade;
  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const SCALES = [1, 0.82, 0.66, 0.52, 0.4];

/** `paused`: something covers the water (a sheet on a phone); keep the last frame and draw nothing until uncovered. */
export function Water({ still = false, paused = false, tint = "moon" }: { still?: boolean; paused?: boolean; tint?: ElegantTint }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  const kickRef = useRef<() => void>(() => {});
  useEffect(() => { pausedRef.current = paused; kickRef.current(); }, [paused]);
  const gradeRef = useRef<(id: ElegantTint) => void>(() => {});
  const tintRef = useRef(tint);
  useEffect(() => { tintRef.current = tint; gradeRef.current(tint); }, [tint]);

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
    const uR = gl.getUniformLocation(prog, "r"), uT = gl.getUniformLocation(prog, "t"), uK = gl.getUniformLocation(prog, "k");
    const uG = gl.getUniformLocation(prog, "grade");
    gl.uniform3fv(uG, waterGrade(tintRef.current));

    // Resolution: up to 1.25 buffer pixels per CSS pixel, at most 1600 px wide, times the adaptive step.
    let level = 0, sizedLevel = -1;
    const size = () => {
      const w = canvas.clientWidth || 1, hgt = canvas.clientHeight || 1;
      // Phones: one buffer pixel per CSS pixel is plenty for soft water and halves the work of a 1.25 ratio.
      const maxRatio = w < 768 ? 1 : 1.25;
      const kk = Math.min(Math.min(window.devicePixelRatio || 1, maxRatio) * SCALES[level], 1600 / w);
      const W = Math.max(1, Math.round(w * kk)), H = Math.max(1, Math.round(hgt * kk));
      // Resize only for a new quality step or a real change (>12%): a phone's address bar sliding in and out
      // changes the height a little, and resizing the buffer for that would flash the picture.
      const off = Math.abs(W - canvas.width) / canvas.width > 0.12 || Math.abs(H - canvas.height) / canvas.height > 0.12;
      if (sizedLevel !== level || off) {
        sizedLevel = level;
        canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H);
        gl.uniform2f(uR, W, H);
        gl.uniform1f(uK, W / w);
      }
    };
    const t0 = performance.now() - 30_000; // start mid-motion
    // Time wraps after 4 hours only to keep the numbers on the GPU small; nobody watches that long.
    const draw = (now: number) => { size(); gl.uniform1f(uT, ((now - t0) / 1000) % 14_400); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    // Without a real GPU (software rasterizer) the shader would run on the CPU every frame: draw one still frame.
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    const reduce = still || software || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      gradeRef.current = (id) => { gl.uniform3fv(uG, waterGrade(id)); draw(performance.now()); };
      draw(performance.now());
      const ro = new ResizeObserver(() => draw(performance.now()));
      ro.observe(canvas);
      return () => { gradeRef.current = () => {}; ro.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
    }

    // Up to 60 fps. Every 40 frames the average frame time is checked: under ~45 fps the resolution drops one
    // step; past the last step the animation stops on its last frame.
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
    gradeRef.current = (id) => { gl.uniform3fv(uG, waterGrade(id)); if (stopped || pausedRef.current) draw(performance.now()); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; kick(); });
    io.observe(canvas);
    document.addEventListener("visibilitychange", kick);
    kick();
    return () => {
      kickRef.current = () => {}; gradeRef.current = () => {};
      cancelAnimationFrame(raf); io.disconnect(); document.removeEventListener("visibilitychange", kick);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [still]);

  return <canvas ref={ref} aria-hidden className="nx-water" data-testid="water" />;
}
