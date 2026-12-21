import { ICONS } from './icons.gen.ts';
/** Otomatik kaçışlı şablon: düz metin her zaman güvenli yazılır, yalnızca Raw olduğu gibi geçer. */
export class Raw { readonly s: string; constructor(s: string) { this.s = s; } toString() { return this.s; } }
type Val = Raw | string | number | boolean | null | undefined | Val[];
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const str = (v: Val): string => (v == null || typeof v === 'boolean' ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(str).join('') : esc(String(v)));
export function html(t: TemplateStringsArray, ...v: Val[]): Raw { return new Raw(t.reduce((o, s, i) => o + s + (i < v.length ? str(v[i]) : ''), '')); }
export const attr = (name: string, on: unknown) => new Raw(on ? ` ${name}` : '');
export const icon = (n: keyof typeof ICONS, cls = '') => new Raw(`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`);
/** <script type="application/ld+json"> içeriği yürütülmez; yine de kapanış etiketi kaçırılır. */
export const jsonLd = (o: unknown) => new Raw(`<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`);
