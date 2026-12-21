import { useId } from "react";

/**
 * The NEBULA X mark: two tapered blades crossing as an "X", an orbit that
 * passes behind and in front of them, and a bright star at the core.
 * Colours follow the active theme (--nx-primary / --nx-secondary / --nx-accent).
 *
 * tile  — draw it on its dark rounded tile (app icon look).
 * line  — thin outline version for the quiet "elegant" style (uses currentColor).
 */
export function Logo({ size = 32, tile = false, line = false, className, title }: { size?: number | string; tile?: boolean; line?: boolean; className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  const a11y = title ? { role: "img", "aria-label": title } : { "aria-hidden": true };
  const P = { stopColor: "var(--nx-primary)" }, S = { stopColor: "var(--nx-secondary)" }, A = { stopColor: "var(--nx-accent)" };
  const bladeA = "M14 13Q36 26 50 51Q28 38 14 13Z", bladeB = "M50 13Q28 26 14 51Q36 38 50 13Z";
  const star = "M32 25.5L33.2 30.8 38.5 32 33.2 33.2 32 38.5 30.8 33.2 25.5 32 30.8 30.8Z";

  if (line) {
    return (
      <svg viewBox="0 0 64 64" width={size} height={size} className={className} fill="none" stroke="currentColor" strokeLinejoin="round" {...a11y}>
        <ellipse cx="32" cy="32" rx="25" ry="8.5" transform="rotate(-24 32 32)" strokeWidth="1" opacity=".45" />
        <path d={bladeA} strokeWidth="1.3" />
        <path d={bladeB} strokeWidth="1.3" />
        <path d={star} fill="currentColor" stroke="none" />
        <circle cx="54.6" cy="21.6" r="1.6" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} {...a11y}>
      <defs>
        <linearGradient id={`${id}a`} x1="14" y1="13" x2="50" y2="51" gradientUnits="userSpaceOnUse"><stop offset="0" style={P} /><stop offset="1" style={S} /></linearGradient>
        <linearGradient id={`${id}b`} x1="50" y1="13" x2="14" y2="51" gradientUnits="userSpaceOnUse"><stop offset="0" style={S} /><stop offset=".55" style={P} /><stop offset="1" style={A} /></linearGradient>
        <linearGradient id={`${id}o`} x1="6" y1="0" x2="58" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" style={{ ...A, stopOpacity: 0 }} /><stop offset=".5" style={A} /><stop offset="1" style={S} /></linearGradient>
        <radialGradient id={`${id}c`}><stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="#e6f6ff" stopOpacity=".9" /><stop offset="1" style={{ ...S, stopOpacity: 0 }} /></radialGradient>
        {tile && <radialGradient id={`${id}g1`} cx=".25" cy=".2" r=".7"><stop offset="0" style={{ ...P, stopOpacity: 0.35 }} /><stop offset="1" style={{ ...P, stopOpacity: 0 }} /></radialGradient>}
        {tile && <radialGradient id={`${id}g2`} cx=".85" cy=".9" r=".6"><stop offset="0" style={{ ...S, stopOpacity: 0.25 }} /><stop offset="1" style={{ ...S, stopOpacity: 0 }} /></radialGradient>}
      </defs>
      {tile && (
        <>
          <rect width="64" height="64" rx="15" fill="#07080f" />
          <rect width="64" height="64" rx="15" fill={`url(#${id}g1)`} />
          <rect width="64" height="64" rx="15" fill={`url(#${id}g2)`} />
          <rect x=".5" y=".5" width="63" height="63" rx="14.5" fill="none" stroke="#fff" strokeOpacity=".08" />
        </>
      )}
      <g transform="rotate(-24 32 32)"><ellipse cx="32" cy="32" rx="25" ry="8.5" fill="none" stroke={`url(#${id}o)`} strokeWidth="1.4" /></g>
      <path d={bladeA} fill={`url(#${id}a)`} />
      <path d={bladeB} fill={`url(#${id}b)`} />
      <g transform="rotate(-24 32 32)"><path d="M7 32A25 8.5 0 0 0 57 32" fill="none" stroke={`url(#${id}o)`} strokeWidth="1.6" /></g>
      <circle cx="32" cy="32" r="9" fill={`url(#${id}c)`} />
      <path d={star} fill="#fff" />
      <circle cx="54.6" cy="21.6" r="1.8" style={{ fill: "var(--nx-secondary)" }} />
    </svg>
  );
}

/** Animated emblem: spinning gradient rings and a soft glow around the logo. */
export function LogoEmblem({ className = "h-20 w-20 sm:h-24 sm:w-24", logo = "h-[3.75rem] w-[3.75rem] sm:h-[4.5rem] sm:w-[4.5rem]" }: { className?: string; logo?: string }) {
  return (
    <div className={`relative grid place-items-center ${className}`} aria-hidden>
      <div className="nx-ring absolute inset-0 rounded-full" />
      <div className="nx-ring-dash absolute inset-2.5 rounded-full" />
      <div className="absolute inset-5 rounded-full bg-primary/25 blur-xl" />
      <Logo className={`relative drop-shadow-[0_0_12px_var(--nx-primary)] ${logo}`} />
    </div>
  );
}
