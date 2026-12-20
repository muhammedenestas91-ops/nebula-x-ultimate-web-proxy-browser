import { useEffect, useRef } from "react";

/*
 * Night-sea backdrop for the "elegant" style: a small WebGL fragment shader (procedural waves lit by
 * moonlight, with a few drifting motes). It is drawn at reduced resolution and scaled up by CSS (the
 * picture is soft anyway), at most 30 frames a second, and not at all while the page is hidden or the
 * canvas is off screen. With reduced motion or effects "off" it draws a single still frame. Without
 * WebGL the canvas stays transparent and the CSS gradient behind it shows.
 */

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec2 r; uniform float t;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
// Water height: a few octaves of noise drifting in different directions.
float sea(vec2 p){
  float a = 0.0, w = 0.5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { a += w * n(p + vec2(t*0.05*float(i+1), -t*0.03)); p = m*p; w *= 0.5; }
  return a;
}
void main(){
  vec2 uv = gl_FragCoord.xy / r; float asp = r.x / r.y;
  // Perspective: rows near the top of the screen are further away and compress.
  float depth = 1.0 / (0.35 + uv.y * 1.6);
  vec2 q = vec2((uv.x - 0.5) * asp * depth * 2.2, depth * 3.0 + t * 0.04);
  float e = 0.02;
  // Waves seen at a low angle are long across and short in depth.
  vec2 w = vec2(q.x * 0.9, q.y * 3.2);
  float s0 = sea(w), sx = sea(w + vec2(e,0)), sy = sea(w + vec2(0,e));
  vec3 nor = normalize(vec3((s0 - sx) * 2.0, 1.0, (s0 - sy) * 5.0));
  vec3 moon = normalize(vec3(-0.12, 0.62, 0.78)); // low moon ahead of the viewer
  vec3 view = normalize(vec3((uv.x - 0.5) * 0.6, 0.9, -1.0));
  vec3 refl = reflect(-view, nor);
  float spec = pow(max(dot(refl, moon), 0.0), 90.0);
  float glint = pow(max(dot(refl, moon), 0.0), 900.0) * 3.5;
  float fres = pow(1.0 - max(nor.y, 0.0), 2.0);
  vec3 deep = vec3(0.035, 0.060, 0.080), mid = vec3(0.120, 0.170, 0.210);
  vec3 col = mix(deep, mid, smoothstep(0.25, 0.85, s0));
  col += fres * vec3(0.16, 0.20, 0.24);
  // Moonlight path: brighter around a column of the screen, warm like the reference night sea.
  float path = exp(-pow((uv.x - 0.62) * 2.6, 2.0)) * (0.35 + 0.65 * uv.y);
  col += min(spec * 0.22 + glint * 0.9, 0.85) * vec3(1.0, 0.84, 0.60) * (0.08 + 0.7 * path);
  // Drifting motes.
  vec2 g = gl_FragCoord.xy / 90.0 + vec2(t * 0.15, t * 0.05);
  vec2 cell = floor(g); vec2 f = fract(g) - 0.5;
  float rnd = h(cell);
  float mote = step(0.95, rnd) * smoothstep(0.022, 0.0, length(f - (vec2(h(cell+3.1), h(cell+7.7)) - 0.5) * 0.6));
  col += mote * (0.5 + 0.5 * sin(t * 1.5 + rnd * 40.0)) * vec3(0.95, 0.96, 1.0);
  // Darken toward the bottom and top edges.
  col *= mix(0.7, 1.0, smoothstep(0.0, 0.3, uv.y)) * mix(1.0, 0.8, smoothstep(0.8, 1.0, uv.y));
  gl_FragColor = vec4(col, 1.0);
}`;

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
    const uR = gl.getUniformLocation(prog, "r"), uT = gl.getUniformLocation(prog, "t");

    // Reduced resolution: about 0.5 CSS px per pixel, never more than ~700 px wide.
    const size = () => {
      const w = canvas.clientWidth || 1, hgt = canvas.clientHeight || 1;
      const k = Math.min(0.5, 700 / w);
      const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(hgt * k));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); }
      gl.uniform2f(uR, W, H);
    };
    const t0 = performance.now() - 20000; // start mid-motion, not from a flat first frame
    const draw = (now: number) => { size(); gl.uniform1f(uT, (now - t0) / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    const reduce = still || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      draw(performance.now());
      const ro = new ResizeObserver(() => draw(performance.now()));
      ro.observe(canvas);
      return () => { ro.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
    }

    // If the device cannot keep up (frames keep arriving late), stop animating and keep the last frame.
    let raf = 0, last = 0, onScreen = true, slow = 0, stopped = false;
    const loop = (now: number) => {
      raf = 0;
      if (stopped || document.hidden || !onScreen) return;
      if (now - last >= 33) {
        if (last && now - last > 80) slow++; else slow = Math.max(0, slow - 1);
        if (slow > 25) { stopped = true; return; }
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
