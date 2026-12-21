import type { Lang } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { html, icon, jsonLd, Raw } from './html.ts';

const LOGO = new Raw('<span class="logo-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg></span>');

export interface Ctx {
  lang: Lang; config: Config; path: string; now: number; assets: Record<string, string>; version: string;
  L: (tr: string, en: string) => string; url: (p: string) => string;
}
export interface Page { title: string; description?: string; body: Raw; index?: boolean; canonical?: string; ld?: unknown[]; nav?: string; search?: boolean; admin?: boolean; q?: string }

export function makeCtx(config: Config, lang: Lang, path: string, now: number, assets: Record<string, string>, version: string): Ctx {
  return { config, lang, path, now, assets, version, L: (tr, en) => (lang === 'tr' ? tr : en), url: (p) => (lang === 'en' ? (p === '/' ? '/en' : `/en${p}`) : p) };
}
export const asset = (c: Ctx, name: string) => `/assets/${c.assets[name] ?? name}`;

/** Her iki kabuğun ortak <head> etiketleri. */
export function headTags(c: Ctx, p: Page): Raw {
  const { L } = c, bare = c.path.split('?')[0]!, base = c.config.baseUrl;
  const alt = (l: Lang) => (l === 'en' ? (bare === '/' ? '/en' : `/en${bare}`) : bare);
  return html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${p.title} · VitrinTR</title><meta name="description" content="${p.description ?? L('Mağazaların kargo, iade ve ödeme koşullarını kaynağıyla karşılaştırın.', 'Compare store shipping, returns and payment terms with sources.')}">
${p.index && c.config.env === 'production' ? html`<link rel="canonical" href="${base + alt(c.lang) + (p.canonical ?? '')}"><link rel="alternate" hreflang="tr" href="${base + alt('tr')}"><link rel="alternate" hreflang="en" href="${base + alt('en')}"><link rel="alternate" hreflang="x-default" href="${base + alt('tr')}">` : html`<meta name="robots" content="noindex">`}
<meta property="og:title" content="${p.title}"><meta property="og:site_name" content="VitrinTR"><meta property="og:type" content="website"><meta property="og:image" content="${base}/icons/og.png"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icons/icon-192.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preload" href="${asset(c, 'inter-latin.woff2')}" as="font" type="font/woff2" crossorigin>
${(p.ld ?? []).map((x) => jsonLd(x))}`;
}
export const envNote = (c: Ctx) => (c.config.env === 'production' ? '' : c.config.env === 'development' ? c.L('Geliştirme ortamı', 'Development environment') : c.L('Demo ortamı: koşullar, kuponlar ve yorumlar örnektir, gerçek değildir.', 'Demo environment: terms, coupons and reviews are samples, not real.'));

/** Hesap, form, bilgi ve yönetim sayfaları. Keşif sayfaları spa.ts içindeki özgün arayüzü kullanır. */
export function layout(c: Ctx, p: Page): string {
  const { L } = c, bare = c.path.split('?')[0]!;
  const alt = (l: Lang) => (l === 'en' ? (bare === '/' ? '/en' : `/en${bare}`) : bare);
  const other = c.lang === 'tr' ? 'en' : 'tr', q = c.path.includes('?') ? c.path.slice(c.path.indexOf('?')) : '';
  const nav = (id: string, href: string, i: Parameters<typeof icon>[0], label: string) => html`<a href="${c.url(href)}"${new Raw(p.nav === id ? ' aria-current="page"' : '')}>${icon(i)}<span>${label}</span></a>`;
  const links = [nav('home', '/', 'compass', L('Keşfet', 'Explore')), nav('deals', '/firsatlar', 'ticket-percent', L('Fırsatlar', 'Deals')), nav('favs', '/favoriler', 'heart', L('Favoriler', 'Favourites')), nav('account', '/hesap', 'user', L('Profil', 'Profile'))];
  return '<!doctype html>' + html`<html lang="${c.lang}" data-lang="${c.lang}" data-v="${c.version}">
<head>${headTags(c, p)}
<link rel="stylesheet" href="${asset(c, 'style.css')}"><script src="${asset(c, 'theme.js')}"></script><script type="module" src="${asset(c, 'main.js')}"></script></head>
<body${new Raw(p.admin ? ' class="admin"' : '')}>
<a class="skip" href="#icerik">${L('İçeriğe geç', 'Skip to content')}</a>
${envNote(c) ? html`<p class="envbar" role="note">${envNote(c)}</p>` : ''}
<div id="offline" class="offline" role="status" hidden>${icon('wifi-off')}<span></span></div>
<header class="top"><div class="wrap top-in"><a class="logo" href="${c.url('/')}">${LOGO}<span>Vitrin<b>TR</b></span></a><span class="grow"></span>
<nav class="mainnav" aria-label="${L('Ana gezinme', 'Main')}">${links}</nav>
<div class="tools">${p.admin ? '' : html`<a class="iconbtn" href="${alt(other) + q}" hreflang="${other}" lang="${other}" data-setlang="${other}" aria-label="${other === 'en' ? 'English' : 'Türkçe'}">${other.toUpperCase()}</a>`}<button class="iconbtn" type="button" data-theme-toggle aria-label="${L('Açık/koyu tema', 'Light/dark theme')}">${icon('sun-moon')}</button></div></div></header>
<main id="icerik" class="wrap" tabindex="-1">${p.body}</main>
<footer class="foot"><div class="wrap"><p>${L('VitrinTR mağaza koşullarını kaynağıyla gösterir. Satış yapmaz, canlı fiyat sunmaz.', 'VitrinTR shows store terms with their sources. It does not sell or show live prices.')}</p>
<nav aria-label="${L('Alt bağlantılar', 'Footer')}"><a href="${c.url('/nasil-calisir')}">${L('Bilgiler nasıl doğrulanıyor?', 'How we verify')}</a><a href="${c.url('/iletisim')}">${L('İletişim', 'Contact')}</a><a href="${c.url('/iletisim?tur=suggest_store')}">${L('Mağaza öner', 'Suggest a store')}</a><a href="${c.url('/gizlilik')}">${L('Gizlilik', 'Privacy')}</a><button type="button" class="linkbtn" data-install hidden>${L('Uygulamayı yükle', 'Install app')}</button></nav></div></footer>
<nav class="bottomnav" aria-label="${L('Alt gezinme', 'Bottom')}">${links}</nav>
<div id="toast" class="toast" role="status" aria-live="polite"></div></body></html>`.s;
}

export function searchBox(c: Ctx, q: string, id: string, hero = false): Raw {
  const { L } = c;
  return html`<form class="search ${hero ? 'hero-search' : ''}" role="search" action="${c.url('/magazalar')}" data-search>
<label class="sr" for="q-${id}">${L('Mağaza veya ürün ara', 'Search stores or products')}</label>${icon('search')}
<input id="q-${id}" name="q" type="search" value="${q}" maxlength="120" autocomplete="off" enterkeyhint="search" placeholder="${L('Mağaza veya ürün, ör. kulaklık', 'Store or product, e.g. headphones')}" role="combobox" aria-expanded="false" aria-controls="sug-${id}" aria-autocomplete="list">
<button class="btn primary" type="submit">${L('Ara', 'Search')}</button><ul id="sug-${id}" class="suggest" role="listbox" aria-label="${L('Öneriler', 'Suggestions')}" hidden></ul></form>`;
}
export const empty = (title: string, text: Raw | string, actions: Raw | string = '') => html`<div class="empty"><h2>${title}</h2><p>${text}</p>${actions}</div>`;
