/**
 * Layout of the phone tab overview, shared by the overview cards (Mobile.tsx) and the live page previews
 * (Viewport.tsx), so a preview sits exactly inside its card without measuring the DOM.
 */
export const TAB_GRID = { pad: 12, gap: 12, header: 56, title: 44, radius: 16 } as const;

export function tabGridLayout(width: number) {
  const { pad, gap, title } = TAB_GRID;
  const cw = Math.max(80, Math.floor((width - pad * 2 - gap) / 2));
  const ph = Math.round(cw * 1.3);
  const ch = ph + title;
  return {
    cw, ph, ch,
    pos: (i: number) => ({ x: pad + (i % 2) * (cw + gap), y: pad + Math.floor(i / 2) * (ch + gap) }),
    height: (n: number) => pad * 2 + Math.ceil(n / 2) * (ch + gap),
  };
}

/** Live previews exist for tabs whose page is mounted (not a New Tab page, not suspended). */
export const hasPreview = (t: { url: string | null; suspended?: boolean }) => !!t.url && !t.suspended;
