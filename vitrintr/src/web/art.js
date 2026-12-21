// Mağaza logosu, tek harfli yedek logo ve üretilen kapak görseli (v3.2'den, davranışı değişmeden).
import { createElement } from 'lucide';
import { ICONS } from './icons.js';

export const art = { remote: true };
const trLower = s => String(s).toLocaleLowerCase('tr-TR');

export function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function safeHttpsUrl(url) {
    try {
        const u = new URL(String(url || '').trim());
        return u.protocol === 'https:' ? u.href : null;
    } catch {
        return null;
    }
}

export function safeHexColor(col, fallback = '#E63946') {
    return /^#[0-9a-fA-F]{6}$/.test(String(col || '').trim()) ? String(col).trim() : fallback;
}

export function faviconUrl(domain) {
    const clean = String(domain || '').trim().replace(/^https?:\/\//i, '').split('/')[0];
    if (!clean) return '';
    return `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent('https://' + clean)}&size=128`;
}

export function getBrandMonogram(name) {
    const raw = String(name || 'VT').trim();
    const cleaned = raw.replace(/[&./\-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const parts = cleaned.split(' ').filter(Boolean);
    const ignoreSuffix = new Set(['türkiye', 'turkiye', 'tr', 'online', 'ekstra', 'kapıda', 'kapida']);
    if (parts.length >= 2 && !ignoreSuffix.has(trLower(parts[1]))) {
        return (parts[0][0] + parts[1][0]).toLocaleUpperCase('tr-TR');
    }
    return (parts[0] || raw).slice(0, 2).toLocaleUpperCase('tr-TR');
}

export function renderStoreLogo(store, size = 'md', onDark = false) {
    const brand = safeHexColor(store && store.brandColor);
    const name = (store && store.name) || 'VitrinTR';
    const monogram = getBrandMonogram(name);
    const customLogo = store && store.logoUrl ? safeHttpsUrl(store.logoUrl) : null;
    const src = art.remote ? customLogo || (store ? faviconUrl(store.domain) : '') : '';

    const sizeMap = {
        xs: { box: 'w-6 h-6 rounded-md p-0.5', text: 'text-[9px]' },
        sm: { box: 'w-8 h-8 rounded-lg p-1', text: 'text-[11px]' },
        md: { box: 'w-10 h-10 rounded-xl p-1.5', text: 'text-xs' },
        lg: { box: 'w-16 h-16 sm:w-20 sm:h-20 rounded-2xl p-2', text: 'text-xl sm:text-2xl' }
    };
    const cfg = sizeMap[size] || sizeMap.md;
    const borderCls = onDark ? '' : 'store-logo-light-border';

    if (!src) {
        return `
            <div data-logo-wrap data-css="--store-brand:${brand}" class="store-logo-frame is-monogram ${cfg.box} ${borderCls}">
                <span data-logo-monogram aria-hidden="true" class="store-monogram flex items-center justify-center ${cfg.text}">${escapeHtml(monogram)}</span>
            </div>
        `;
    }

    return `
        <div data-logo-wrap data-css="--store-brand:${brand}" class="store-logo-frame ${cfg.box} ${borderCls}">
            <img src="${escapeHtml(src)}"
                 alt=""
                 loading="lazy"
                 decoding="async"
                 data-brand-logo="true"
                 data-custom-logo="${customLogo ? 'true' : 'false'}"
                 class="store-logo-img">
            <span data-logo-monogram class="store-monogram hidden items-center justify-center ${cfg.text}" aria-hidden="true">${escapeHtml(monogram)}</span>
        </div>
    `;
}

export function showMonogramFallback(img) {
    const wrap = img.closest('[data-logo-wrap]');
    if (!wrap) return;
    const monogram = wrap.querySelector('[data-logo-monogram]');
    img.classList.add('hidden');
    img.setAttribute('aria-hidden', 'true');
    if (monogram) {
        monogram.classList.remove('hidden');
        monogram.classList.add('flex');
    }
    wrap.classList.add('is-monogram');
}

export function verifyLogoElement(img) {
    if (!img || img.getAttribute('data-brand-logo') !== 'true') return;
    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    const isCustom = img.getAttribute('data-custom-logo') === 'true';
    const src = img.currentSrc || img.src || '';
    const isSvg = /\.svg(\?|$)/i.test(src) || src.startsWith('data:image/svg+xml');

    // Hide broken or pixelated (< 48px) favicons and reveal sharp brand monogram
    if (w === 0 || h === 0 || (!(isCustom && isSvg) && (w < 48 || h < 48))) {
        showMonogramFallback(img);
        return;
    }

    const wrap = img.closest('[data-logo-wrap]');
    const monogram = wrap ? wrap.querySelector('[data-logo-monogram]') : null;
    img.classList.remove('hidden');
    img.removeAttribute('aria-hidden');
    if (monogram) {
        monogram.classList.add('hidden');
        monogram.classList.remove('flex');
        monogram.setAttribute('aria-hidden', 'true');
    }
    if (wrap) wrap.classList.remove('is-monogram');
}

export function verifyLogosIn(rootEl = document) {
    if (!rootEl || !rootEl.querySelectorAll) return;
    rootEl.querySelectorAll('img[data-brand-logo="true"]').forEach(img => {
        if (img.complete) verifyLogoElement(img);
    });
}

export function hashStringSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || 'VitrinTR');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

export function hexToHsl(hex) {
    const clean = safeHexColor(hex, '#E63946').slice(1);
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function fallbackImg(label, brandColor, showText = true) {
    const raw = String(label || 'VitrinTR').trim();
    const txt = (showText ? raw : '').slice(0, 24).replace(/[<>&"']/g, '');
    const baseColor = safeHexColor(brandColor, '#E63946');
    const seed = hashStringSeed(raw + '|' + baseColor);
    const [hue, sat, lum] = hexToHsl(baseColor);

    // Deterministic angle & harmonious accent hues derived from store name + brandColor
    const angle = (seed % 360);
    const hue2 = (hue + 28 + ((seed >>> 4) % 45)) % 360;
    const hue3 = (hue + 195 + ((seed >>> 8) % 40)) % 360;
    const darkBg1 = `hsl(${hue}, ${Math.min(58, Math.max(24, sat))}%, 12%)`;
    const darkBg2 = `hsl(${hue2}, ${Math.min(64, Math.max(28, sat))}%, 18%)`;
    const glowCol = `hsl(${hue}, ${Math.min(92, Math.max(55, sat))}%, ${Math.min(62, Math.max(44, lum))}%)`;
    const altCol  = `hsl(${hue3}, 75%, 58%)`;

    // 4 distinct geometric layout families selected deterministically by store seed
    const variant = seed % 4;
    const cx1 = 420 + (seed % 150);
    const cy1 = 40 + ((seed >>> 3) % 120);
    const cx2 = 60 + ((seed >>> 5) % 160);
    const cy2 = 220 + ((seed >>> 7) % 110);
    const r1 = 80 + ((seed >>> 9) % 55);
    const r2 = 55 + ((seed >>> 11) % 45);

    let patternSvg = '';
    if (variant === 0) {
        // Concentric orbital rings + glowing orb
        patternSvg = `
            <circle cx="${cx1}" cy="${cy1}" r="${r1}" fill="${glowCol}" opacity="0.26"/>
            <circle cx="${cx1}" cy="${cy1}" r="${r1 + 36}" fill="none" stroke="${glowCol}" stroke-width="2" opacity="0.32"/>
            <circle cx="${cx1}" cy="${cy1}" r="${r1 + 72}" fill="none" stroke="${altCol}" stroke-width="1.5" stroke-dasharray="8 8" opacity="0.26"/>
            <circle cx="${cx2}" cy="${cy2}" r="${r2}" fill="${altCol}" opacity="0.16"/>
        `;
    } else if (variant === 1) {
        // Diagonal architectural ribbons
        const shift = (seed >>> 6) % 90;
        patternSvg = `
            <polygon points="${340 + shift},0 ${470 + shift},0 ${310 + shift},360 ${180 + shift},360" fill="${glowCol}" opacity="0.20"/>
            <polygon points="${490 + shift},0 ${560 + shift},0 ${400 + shift},360 ${330 + shift},360" fill="${altCol}" opacity="0.16"/>
            <circle cx="${cx2}" cy="${cy1}" r="${r2}" fill="${glowCol}" opacity="0.22"/>
        `;
    } else if (variant === 2) {
        // Rotated geometric diamond & rounded frame
        const rot = 15 + ((seed >>> 4) % 55);
        patternSvg = `
            <rect x="${cx1 - r1}" y="${cy1 - r1}" width="${r1 * 2}" height="${r1 * 2}" rx="28" transform="rotate(${rot} ${cx1} ${cy1})" fill="${glowCol}" opacity="0.22"/>
            <rect x="${cx2 - r2}" y="${cy2 - r2}" width="${r2 * 2}" height="${r2 * 2}" rx="20" transform="rotate(${-rot} ${cx2} ${cy2})" fill="none" stroke="${altCol}" stroke-width="2.5" opacity="0.30"/>
        `;
    } else {
        // Wave bands + geometric accents
        const waveY = 210 + ((seed >>> 5) % 60);
        patternSvg = `
            <path d="M0,${waveY} Q180,${waveY - 65} 360,${waveY} T600,${waveY - 20} L600,360 L0,360 Z" fill="${glowCol}" opacity="0.22"/>
            <circle cx="${cx1}" cy="${cy1}" r="${r2}" fill="${altCol}" opacity="0.22"/>
            <circle cx="${cx2}" cy="${cy1 + 30}" r="28" fill="none" stroke="#FFFFFF" stroke-width="2" opacity="0.18"/>
        `;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="360" viewBox="0 0 600 360">`
        + `<defs><linearGradient id="g" gradientTransform="rotate(${angle} .5 .5)"><stop offset="0%" stop-color="${darkBg1}"/><stop offset="100%" stop-color="${darkBg2}"/></linearGradient></defs>`
        + `<rect width="600" height="360" fill="url(#g)"/>`
        + patternSvg
        + `<rect x="0" y="352" width="600" height="8" fill="${baseColor}"/>`
        + `<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#F9FAFB" font-family="Plus Jakarta Sans,Inter,sans-serif" font-size="25" font-weight="800" letter-spacing="-0.02em">${txt}</text>`
        + `</svg>`;
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

/** <i data-lucide="ad"> yer tutucularını yerel simge paketiyle değiştirir. */
export function createIcons(root) {
    root.querySelectorAll('i[data-lucide]').forEach(el => {
        const node = ICONS[el.dataset.lucide];
        if (!node) { el.remove(); return; }
        const svg = createElement(node, { class: `lucide ${el.className}`, 'aria-hidden': 'true' });
        if (el.id) svg.id = el.id;
        el.replaceWith(svg);
    });
}
