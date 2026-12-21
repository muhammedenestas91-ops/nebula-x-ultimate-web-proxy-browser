import { esc } from '../../shared/text.ts';
import { t, type Lang } from '../../shared/i18n.ts';
import { icon } from '../../shared/icons.gen.ts';
import { assetUrl } from '../routes/static.ts';
import type { Ctx } from '../app.ts';
import type { PublicStore } from '../../shared/catalog.ts';
import { safeHex } from '../../shared/urls.ts';

export interface PageOpts {
  title: string;
  description: string;
  path: string; // kanonik yol (sorgusuz veya izinli sorgu ile)
  noindex?: boolean;
  body: string;
  jsonLd?: unknown[];
  active?: 'explore' | 'categories' | 'deals' | 'favorites' | 'profile' | 'compare' | null;
  brandStores?: PublicStore[];
  status?: number;
  admin?: boolean;
}

export interface Site { origin: string; mode: string }

export function langHref(path: string, lang: Lang): string {
  const [p, q = ''] = path.split('?');
  const sp = new URLSearchParams(q);
  if (lang === 'en') sp.set('lang', 'en'); else sp.set('lang', 'tr');
  return `${p}?${sp.toString()}`;
}

/** Marka renkleri için tek bir nonce'lu stil bloğu (satır içi style özniteliği CSP ile kapalı). */
function brandStyles(stores: PublicStore[] = [], nonce: string): string {
  const rules = [...new Map(stores.map((s) => [s.id, s])).values()].map((s) => {
    const c = safeHex(s.brandColor);
    return c ? `.b-${s.id}{--brand:${c};--on-brand:${onColor(c)}}` : '';
  }).filter(Boolean).join('');
  return rules ? `<style nonce="${nonce}">${rules}</style>` : '';
}

/** Marka rengi üzerinde WCAG AA kontrastı veren yazı rengi (siyah veya beyaz). */
export function onColor(hex: string): string {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? '#000000' : '#ffffff';
}

function jsonForScript(v: unknown): string {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function layout(ctx: Ctx, site: Site, o: PageOpts): string {
  const L = ctx.lang;
  const canonical = `${site.origin}${o.path}`;
  const enUrl = `${site.origin}${o.path}${o.path.includes('?') ? '&' : '?'}lang=en`;
  const navItem = (key: NonNullable<PageOpts['active']>, href: string, ic: Parameters<typeof icon>[0], label: string) =>
    `<a href="${href}" class="bnav__item"${o.active === key ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(label)}</span></a>`;
  const boot = {
    lang: L, serverNow: ctx.now, demo: ctx.demo, mode: site.mode,
    user: ctx.user ? { id: ctx.user.id, displayName: ctx.user.displayName, role: ctx.user.role, emailVerified: ctx.user.emailVerified, historyEnabled: ctx.user.historyEnabled } : null,
    csrf: ctx.user?.csrf ?? null,
  };
  const robots = o.noindex || site.mode !== 'production' ? '<meta name="robots" content="noindex, nofollow">' : '';
  return `<!doctype html>
<html lang="${L}" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
${robots}
<link rel="canonical" href="${esc(L === 'en' ? enUrl : canonical)}">
${o.noindex ? '' : `<link rel="alternate" hreflang="tr" href="${esc(canonical)}"><link rel="alternate" hreflang="en" href="${esc(enUrl)}"><link rel="alternate" hreflang="x-default" href="${esc(canonical)}">`}
<meta property="og:type" content="website">
<meta property="og:site_name" content="VitrinTR">
<meta property="og:locale" content="${L === 'tr' ? 'tr_TR' : 'en_GB'}">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(site.origin)}/icons/og-1200x630.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#D12F3C" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#14161A" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/plus-jakarta-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assetUrl('app.css')}">
<script nonce="${ctx.cspNonce}">try{var t=localStorage.getItem('vt_theme');var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light'}catch(e){}</script>
${brandStyles(o.brandStores, ctx.cspNonce)}
${(o.jsonLd ?? []).map((j) => `<script type="application/ld+json" nonce="${ctx.cspNonce}">${jsonForScript(j)}</script>`).join('\n')}
</head>
<body${o.admin ? ' class="is-admin"' : ''}>
<a class="skip" href="#main">${esc(t(L, 'skip'))}</a>
${ctx.demo ? `<div class="demo-banner" role="note">${icon('triangle-alert')}<span>${esc(t(L, 'demo_banner'))}</span></div>` : ''}
<div class="offline-banner" id="offlineBanner" hidden role="status">${icon('wifi-off')}<span>${esc(t(L, 'offline'))}</span> <span id="offlineSince"></span></div>
<header class="topbar">
  <div class="topbar__inner">
    <a href="/" class="logo" aria-label="VitrinTR — ${esc(t(L, 'nav_explore'))}">${logoMark()}<span>Vitrin<b>TR</b></span></a>
    <nav class="topnav" aria-label="${L === 'tr' ? 'Ana menü' : 'Main menu'}">
      <a href="/"${o.active === 'explore' ? ' aria-current="page"' : ''}>${esc(t(L, 'nav_explore'))}</a>
      <a href="/#kategoriler"${o.active === 'categories' ? ' aria-current="page"' : ''}>${esc(t(L, 'nav_categories'))}</a>
      <a href="/firsatlar"${o.active === 'deals' ? ' aria-current="page"' : ''}>${esc(t(L, 'nav_deals'))}</a>
      <a href="/karsilastir"${o.active === 'compare' ? ' aria-current="page"' : ''}>${esc(t(L, 'nav_compare'))}</a>
      <a href="/favoriler"${o.active === 'favorites' ? ' aria-current="page"' : ''}>${esc(t(L, 'nav_favorites'))}</a>
    </nav>
    <div class="topbar__tools">
      <a class="iconbtn" href="${esc(langHref(o.path, L === 'tr' ? 'en' : 'tr'))}" hreflang="${L === 'tr' ? 'en' : 'tr'}" lang="${L === 'tr' ? 'en' : 'tr'}" aria-label="${L === 'tr' ? 'Switch to English' : 'Türkçeye geç'}">${icon('languages')}<span class="iconbtn__txt">${L === 'tr' ? 'EN' : 'TR'}</span></a>
      <button type="button" class="iconbtn" id="themeToggle" aria-label="${esc(t(L, 'theme'))}">${icon('moon', 'icon icon--moon')}${icon('sun', 'icon icon--sun')}</button>
      <a class="iconbtn topbar__account" href="/hesap" aria-label="${esc(t(L, 'nav_profile'))}"${o.active === 'profile' ? ' aria-current="page"' : ''}>${icon('user')}<span class="iconbtn__txt">${ctx.user ? esc(ctx.user.displayName.split(' ')[0]) : esc(t(L, 'login'))}</span></a>
    </div>
  </div>
</header>
<main id="main" tabindex="-1">
${o.body}
</main>
<footer class="footer">
  <div class="footer__inner">
    <p><strong>VitrinTR</strong> — ${esc(t(L, 'site_tagline'))}.</p>
    <p class="muted">${L === 'tr'
      ? 'Mağaza koşulları editörlerce kaynağından kontrol edilir; her bilginin yanında kaynak ve kontrol tarihi yazar. Satın alma ve ödeme mağazanın kendi sitesinde yapılır. Sponsorlu içerikler ayrıca işaretlenir.'
      : 'Store conditions are checked by editors against their sources; each fact shows its source and check date. Purchases and payments happen on the store’s own site. Sponsored content is labelled.'}</p>
    <nav aria-label="${L === 'tr' ? 'Alt menü' : 'Footer'}" class="footer__links">
      <a href="/iletisim">${esc(t(L, 'contact'))}</a><a href="/gizlilik">${esc(t(L, 'privacy'))}</a><a href="/hakkinda">${L === 'tr' ? 'Veri politikası' : 'Data policy'}</a>
    </nav>
  </div>
</footer>
<div class="comparebar" id="compareBar" hidden>
  <div class="comparebar__inner">
    <span id="compareCount" aria-live="polite"></span>
    <button type="button" class="btn btn--ghost btn--sm" id="compareClear">${esc(t(L, 'compare_clear'))}</button>
    <a class="btn btn--primary btn--sm" id="compareGo" href="/karsilastir">${icon('scale')}${esc(t(L, 'compare_open'))}</a>
  </div>
</div>
<nav class="bnav" aria-label="${L === 'tr' ? 'Alt gezinme' : 'Bottom navigation'}">
  ${navItem('explore', '/', 'compass', t(L, 'nav_explore'))}
  ${navItem('categories', '/#kategoriler', 'layout-grid', t(L, 'nav_categories'))}
  ${navItem('deals', '/firsatlar', 'ticket-percent', t(L, 'nav_deals'))}
  ${navItem('favorites', '/favoriler', 'heart', t(L, 'nav_favorites'))}
  ${navItem('profile', '/hesap', 'user', t(L, 'nav_profile'))}
</nav>
<div id="live" class="sr-only" aria-live="polite" aria-atomic="true"></div>
<div id="toast" class="toast" role="status" hidden></div>
<script type="application/json" id="vt-boot">${jsonForScript(boot)}</script>
<script type="module" src="${assetUrl(o.admin ? 'admin.js' : 'app.js')}"></script>
</body>
</html>`;
}

export function logoMark(): string {
  return `<svg class="logo__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="8" fill="currentColor"/><path d="M9 11h14l-1.2 11.2a2 2 0 0 1-2 1.8h-7.6a2 2 0 0 1-2-1.8L9 11Zm3.5 0V9.5a3.5 3.5 0 0 1 7 0V11" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
