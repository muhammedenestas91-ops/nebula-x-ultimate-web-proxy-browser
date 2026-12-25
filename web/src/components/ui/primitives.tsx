import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from "react";
import { bundledIcon } from "../../lib/engineIcons.ts";
import { createPortal } from "react-dom";
import { Globe, X } from "lucide-react";
import { getState } from "../../lib/store.ts";
import { locale, tr } from "../../lib/i18n.ts";
import { IS_NATIVE } from "../../lib/native.ts";

/** Favicons are fetched through the proxy (never directly from the site); in the apps, by the app. */
function proxiedIcon(src: string, incognito?: boolean): string | null {
  const local = bundledIcon(src);
  if (local) return local;
  const s = getState();
  if (IS_NATIVE) {
    // The apps fetch icons themselves (without cookies, in the incognito profile for incognito tabs).
    if (/^https?:\/\//i.test(src)) return `/__icon?u=${encodeURIComponent(src)}${incognito ? "&i=1" : ""}`;
    return src.startsWith("data:image/") ? src : null;
  }
  const cap = incognito ? s.incognitoCap : s.boot?.cap;
  if (!cap) return null;
  try {
    const u = new URL(src);
    if (u.protocol !== "http:" && u.protocol !== "https:") return u.protocol === "data:" ? src : null;
    return `${s.boot?.contentOrigin ?? ""}/fp/${cap}/${u.protocol.slice(0, -1)}/${u.host}${u.pathname}${u.search}`;
  } catch { return null; }
}

export function cx(...c: Array<string | false | null | undefined>) { return c.filter(Boolean).join(" "); }

export function IconButton({ label, active, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button" aria-label={label} title={label}
      className={cx("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/8 hover:text-fg disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-primary", active && "bg-primary/18 text-fg", className)}
      {...rest}
    >{children}</button>
  );
}

export function Button({ variant = "ghost", className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline" }) {
  const v = {
    primary: "bg-primary text-white hover:brightness-110 shadow-[0_0_20px_-6px_var(--nx-primary)]",
    ghost: "bg-white/5 text-fg hover:bg-white/10",
    outline: "border border-line text-fg hover:bg-white/5",
    danger: "bg-red-500/15 text-red-300 hover:bg-red-500/25",
  }[variant];
  return <button type="button" className={cx("inline-flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:opacity-40", v, className)} {...rest}>{children}</button>;
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; description?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx("flex cursor-pointer items-start justify-between gap-4 py-2.5", disabled && "opacity-50")}>
      <span className="min-w-0">
        <span className="block text-sm text-fg">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </span>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-primary" : "bg-white/15")}
      >
        <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
    </label>
  );
}

export function Select<T extends string>({ value, onChange, options, label, className }: { value: T; onChange(v: T): void; options: { value: T; label: string; disabled?: boolean }[]; label?: string; className?: string }) {
  return (
    <select
      aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}
      className={cx("rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-sm text-fg outline-none focus:border-primary", className)}
    >
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
  );
}

/** Stable accent colour for a name, used by monogram fallbacks. */
export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 75% 60%)`;
}

function hostLabel(target: string | null | undefined): string | null {
  try { return target && /^https?:/.test(target) ? new URL(target).hostname.replace(/^www\./, "") : null; } catch { return null; }
}

/** Letter badge shown when a site's icon can't be loaded. */
export function Monogram({ label, color, size = 16, className }: { label: string; color?: string; size?: number; className?: string }) {
  const c = color ?? colorFor(label);
  const letter = (label.replace(/^(https?:\/\/)?(www\.)?/i, "").match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-md font-display font-bold text-white", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.58), background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 45%, #000))`, boxShadow: `0 0 ${Math.round(size * 0.6)}px -2px ${c}` }}>
      {letter}
    </span>
  );
}

export function Favicon({ src: target, size = 16, className, incognito, fallback }: { src: string | null | undefined; size?: number; className?: string; incognito?: boolean; fallback?: { label: string; color?: string } }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [target]);
  const src = target ? proxiedIcon(target, incognito) : null;
  if (!src || failed) {
    const label = fallback?.label ?? hostLabel(target);
    return label ? <Monogram label={label} color={fallback?.color} size={size} className={className} /> : <Globe size={size} className={cx("shrink-0 text-muted", className)} />;
  }
  return <img src={src} width={size} height={size} alt="" className={cx("shrink-0 rounded-sm", className)} onError={() => setFailed(true)} loading="lazy" referrerPolicy="no-referrer" />;
}

export interface MenuItem { label: string; icon?: ReactNode; onClick?(): void; danger?: boolean; disabled?: boolean; separator?: boolean; hint?: string; checked?: boolean }

/** Positioned context menu rendered in a portal, closes on outside click / Escape. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, innerHeight - r.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key); window.removeEventListener("blur", onClose); };
  }, [onClose]);
  return createPortal(
    <div ref={ref} role="menu" style={{ left: pos.x, top: pos.y }} className="nx-anim-pop glass neon-border fixed z-[100] min-w-52 rounded-xl p-1 text-sm shadow-2xl">
      {items.map((it, i) => it.separator ? <div key={i} className="my-1 h-px bg-line" /> : (
        <button
          key={i} role="menuitem" type="button" disabled={it.disabled}
          onClick={() => { onClose(); it.onClick?.(); }}
          className={cx("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-white/8 disabled:opacity-40", it.danger ? "text-red-300" : "text-fg")}
        >
          <span className="flex w-4 justify-center text-muted">{it.icon}</span>
          <span className="flex-1">{it.label}</span>
          {it.checked && <span className="text-secondary">●</span>}
          {it.hint && <span className="text-xs text-muted">{it.hint}</span>}
        </button>
      ))}
    </div>,
    document.body,
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="nx-anim-fade fixed inset-0 z-[90] grid place-items-center bg-black/60 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx("nx-anim-dialog glass neon-border w-full rounded-2xl p-5 shadow-2xl", wide ? "max-w-2xl" : "max-w-md")}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-wide">{title}</h2>
          <IconButton label={tr("Close")} onClick={onClose}><X size={16} /></IconButton>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-muted">{children}</kbd>;
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}
export function formatMs(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`;
}
export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  if (sec < 60) return tr("{s}s", { s: Math.round(sec) });
  if (sec < 3600) return tr("{m}m {s}s", { m: Math.floor(sec / 60), s: Math.round(sec % 60) });
  return tr("{h}h {m}m", { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60) });
}
export function timeAgo(ts: number): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return tr("just now");
  if (s < 3600) return tr("{n} min ago", { n: Math.floor(s / 60) });
  if (s < 86400) return tr("{n} h ago", { n: Math.floor(s / 3600) });
  return new Date(ts).toLocaleDateString(locale());
}
