// Özgün v3.2 arayüzünün kabuğu: işaretleme src/web/body.html, davranış src/web/app.js.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.ts';
import { asset, envNote, headTags, type Ctx, type Page } from './layout.ts';
import { esc, html } from './html.ts';

const BODY = readFileSync(path.join(ROOT, 'src/web/body.html'), 'utf8');
/** `catalogJson` önceden kaçırılmış JSON'dur. Betik kapalıysa <noscript> içindeki sunucu sayfası görünür. */
export function spa(c: Ctx, p: Page, catalogJson: string): string {
  return `<!doctype html>\n<html lang="${c.lang}" data-lang="${c.lang}" data-v="${c.version}">\n<head>${headTags(c, p)}
<link rel="stylesheet" href="${asset(c, 'app.css')}"><noscript><link rel="stylesheet" href="${asset(c, 'style.css')}"><link rel="stylesheet" href="${asset(c, 'noscript.css')}"></noscript>
<script src="${asset(c, 'theme.js')}"></script><script type="module" src="${asset(c, 'app.js')}"></script></head>
${BODY.replace('{{env}}', () => (envNote(c) ? `<p class="envbar" role="note">${esc(envNote(c))}</p>` : ''))
    .replace('{{noscript}}', () => html`<noscript><div class="wrap"><p class="note">${c.L('Etkileşimli arayüz için tarayıcınızda JavaScript’i açın.', 'Turn on JavaScript for the interactive interface.')}</p>${p.body}<p><a href="${c.url('/iletisim')}">${c.L('İletişim', 'Contact')}</a> · <a href="${c.url('/gizlilik')}">${c.L('Gizlilik', 'Privacy')}</a></p></div></noscript>`.s)
    .replace('{{catalog}}', () => `<script type="application/json" id="katalog">${catalogJson}</script>`)}
</body></html>`;
}
export const safeJson = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c');
