// Kullanılan Lucide simgelerini (ISC) sabit sürümden src/server/views/icons.gen.ts dosyasına alır.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/server/config.ts';
const names = ['search', 'heart', 'scale', 'ticket-percent', 'user', 'compass', 'sun-moon', 'external-link', 'copy', 'check', 'x', 'sliders-horizontal', 'truck', 'undo-2', 'credit-card', 'package', 'share-2', 'flag', 'star', 'shield-check', 'clock', 'info', 'thumbs-up', 'thumbs-down', 'arrow-left', 'chevron-right', 'wifi-off', 'circle-help', 'store'];
const out = names.map((n) => {
  const svg = readFileSync(path.join(ROOT, `node_modules/lucide-static/icons/${n}.svg`), 'utf8');
  return `  ${JSON.stringify(n)}: ${JSON.stringify(svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/\s*\n\s*/g, ''))},`;
});
writeFileSync(path.join(ROOT, 'src/server/views/icons.gen.ts'), `// Üretilmiş dosya: npm run icons (Lucide, ISC)\nexport const ICONS = {\n${out.join('\n')}\n} as const;\n`);
