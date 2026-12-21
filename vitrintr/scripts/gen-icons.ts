// Kullanılan Lucide simgelerini (ISC) src/shared/icons.gen.ts içine gömer. Sürüm package.json'da sabit.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ICONS = ['search', 'store', 'ticket-percent', 'heart', 'user', 'scale', 'x', 'check', 'copy', 'external-link', 'info', 'shield-check',
  'triangle-alert', 'clock', 'truck', 'rotate-ccw', 'credit-card', 'wallet', 'sun', 'moon', 'languages', 'sliders-horizontal', 'chevron-right', 'star',
  'flag', 'plus', 'minus', 'trash-2', 'mail', 'wifi-off', 'refresh-cw', 'menu', 'arrow-left', 'calendar', 'tag', 'house', 'layout-grid', 'log-out',
  'settings', 'inbox', 'users', 'chart-column', 'list', 'eye', 'eye-off', 'history', 'undo-2', 'badge-check', 'circle-help', 'calculator',
  'compass', 'sparkles', 'shopping-bag', 'cpu', 'shirt', 'sofa', 'shopping-cart', 'flower-2', 'dumbbell', 'baby', 'book-open', 'footprints', 'hammer', 'paw-print'];

const dir = join(process.cwd(), 'node_modules', 'lucide-static', 'icons');
const version = JSON.parse(readFileSync(join(process.cwd(), 'node_modules', 'lucide-static', 'package.json'), 'utf8')).version;
const out: Record<string, string> = {};
for (const name of ICONS) {
  const svg = readFileSync(join(dir, `${name}.svg`), 'utf8');
  const inner = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s+/g, ' ').trim();
  out[name] = inner;
}
const src = `// OTOMATİK ÜRETİLDİ: scripts/gen-icons.ts — lucide-static v${version} (ISC lisansı, https://lucide.dev)\n` +
  `export const ICON_PATHS: Record<string, string> = ${JSON.stringify(out, null, 1)};\n` +
  `export type IconName = ${ICONS.map((n) => `'${n}'`).join(' | ')};\n` +
  `export function icon(name: IconName, cls = 'icon', label?: string): string {\n` +
  `  const a = label ? \`role="img" aria-label="\${label.replace(/"/g, '&quot;')}"\` : 'aria-hidden="true" focusable="false"';\n` +
  `  return \`<svg class="\${cls}" \${a} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">\${ICON_PATHS[name]}</svg>\`;\n}\n`;
writeFileSync(join(process.cwd(), 'src', 'shared', 'icons.gen.ts'), src);
console.log(`${ICONS.length} simge yazıldı (lucide-static ${version})`);
