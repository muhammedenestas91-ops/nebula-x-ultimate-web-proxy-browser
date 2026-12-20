import { useEffect, useRef } from "react";

/*
 * Night-sea backdrop for the "elegant" style: a WebGL fragment shader (procedural open water seen from a low
 * camera, lit by a low moon, with sky reflection, fresnel and fine glints). Original code, no video or image.
 *
 * Cost control:
 *  - drawn at a resolution scale that adapts: it starts near the screen's CSS resolution and steps down while
 *    frames arrive late; if even the lowest scale cannot keep up, the last frame stays as a still picture;
 *  - at most 30 frames a second, nothing while the tab is hidden or the canvas is off screen;
 *  - detail fades with distance (no shimmering, and fewer wasted octaves far away);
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

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// One train of waves: a warped sine raised to a power, which gives narrow crests and wide troughs.
float train(vec2 p, vec2 dir, float freq, float speed, float sharp){
  float x = dot(p, dir) * freq + t * speed + 1.7 * noise(p * freq * 0.35);
  return pow(0.5 + 0.5 * sin(x), sharp);
}

// Water height. 'lod' (0..1) removes the finest trains where a pixel covers a large area of water.
float sea(vec2 p, float lod){
  float h = 0.0, amp = 0.5, f = 0.55;
  vec2 d = normalize(vec2(0.35, 1.0));
  const mat2 turn = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    float fade = clamp(lod * 6.0 - float(i), 0.0, 1.0);
    h += amp * fade * train(p, d, f, 0.55 + 0.32 * float(i), 1.4 + 0.45 * float(i));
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
  // Level of detail from how much water one pixel covers.
  float lod = clamp(1.25 - dist * 0.045 / (k + 0.35), 0.15, 1.0);

  float e = 0.012 + dist * 0.0025;
  float h0 = sea(p, lod), hx = sea(p + vec2(e, 0.0), lod), hz = sea(p + vec2(0.0, e), lod);
  vec3 n = normalize(vec3(h0 - hx, e * 2.2, h0 - hz));
  // Far away the surface reads as smoother: lean normals toward up with distance.
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), clamp(dist * 0.02, 0.0, 0.55)));

  vec3 rf = reflect(rd, n);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
  vec3 deep = vec3(0.010, 0.026, 0.036) + vec3(0.020, 0.045, 0.055) * smoothstep(0.15, 0.75, h0);
  vec3 col = mix(deep, sky(rf, moon), clamp(fres, 0.0, 1.0));

  // Moon glints: sharp, and brightest along the moon's path on the water.
  float s = max(dot(rf, moon), 0.0);
  float path = exp(-pow(q.x + 0.06 + q.y * 0.05, 2.0) * 5.0);
  col += vec3(1.0, 0.84, 0.58) * (pow(s, 220.0) * 1.6 + pow(s, 1800.0) * 5.0) * (0.25 + 0.95 * path);
  // Soft sheen so nearby waves keep their shape where the moon is not reflected.
  col += vec3(0.30, 0.36, 0.42) * pow(s, 10.0) * 0.06 + vec3(0.05, 0.07, 0.09) * smoothstep(0.3, 0.9, h0) * (1.0 - fres);

  // A few slow motes in the air, sized in CSS pixels so they stay crisp at any resolution.
  vec2 g = gl_FragCoord.xy / (k * 70.0) + vec2(t * 0.05, t * 0.02);
  vec2 cell = floor(g); float rnd = hash(cell);
  float dm = length(fract(g) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.6) * 70.0;
  col += step(0.965, rnd) * smoothstep(1.6, 0.4, dm) * (0.35 + 0.35 * sin(t * 1.3 + rnd * 50.0)) * vec3(0.9, 0.92, 1.0);

  // Gentle vignette, tone map, gamma, and dither (dark gradients band without it).
  vec2 uv = gl_FragCoord.xy / r;
  col *= 0.78 + 0.22 * smoothstep(0.95, 0.25, length(uv - vec2(0.5, 0.55)));
  col = col / (1.0 + col);
  col = pow(col, vec3(0.88));
  col += (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const SCALES = [1, 0.8, 0.62, 0.48, 0.36];

export function Water({ still = false }: { still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "low-power", preserveDrawingBuffer: false });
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

    // Resolution: up to 1.25 buffer pixels per CSS pixel (sharp on phones too), at most 1600 px wide.
    let level = 0;
    const size = () => {
      const w = canvas.clientWidth || 1, hgt = canvas.clientHeight || 1;
      const base = Math.min(window.devicePixelRatio || 1, 1.25) * SCALES[level];
      const kk = Math.min(base, 1600 / w);
      const W = Math.max(1, Math.round(w * kk)), H = Math.max(1, Math.round(hgt * kk));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); }
      gl.uniform2f(uR, W, H);
      gl.uniform1f(uK, kk);
    };
    const t0 = performance.now() - 30000; // start mid-motion
    const draw = (now: number) => { size(); gl.uniform1f(uT, (now - t0) / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    // Without a real GPU (software rasterizer) the shader would run on the CPU every frame: draw one still frame.
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    const reduce = still || software || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      draw(performance.now());
      const ro = new ResizeObserver(() => draw(performance.now()));
      ro.observe(canvas);
      return () => { ro.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
    }

    // Adaptive quality: when frames keep arriving late, lower the resolution one step; past the last step,
    // keep the last frame and stop.
    let raf = 0, last = 0, onScreen = true, late = 0, stopped = false;
    const loop = (now: number) => {
      raf = 0;
      if (stopped || document.hidden || !onScreen) return;
      if (now - last >= 33) {
        if (last && now - last > 70) late++; else late = Math.max(0, late - 1);
        if (late > 8) {
          late = 0;
          if (level < SCALES.length - 1) level++;
          else { stopped = true; return; }
        }
        last = now; draw(now);
      }
      raf = requestAnimationFrame(loop);
    };
    const kick = () => { last = 0; if (!raf && !stopped && !document.hidden && onScreen) raf = requestAnimationFrame(loop); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; kick(); });
    io.observe(canvas);
    document.addEventListener("visibilitychange", kick);
    kick();
    return () => {
      cancelAnimationFrame(raf); io.disconnect(); document.removeEventListener("visibilitychange", kick);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [still]);

  return <canvas ref={ref} aria-hidden className="nx-water" data-testid="water" />;
}
