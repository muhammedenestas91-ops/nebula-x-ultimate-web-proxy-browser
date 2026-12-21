'use strict';

// ============================================================
// VitrinTR v3 — Core Storefront Application (Modular, Zero Inline Events)
// ============================================================
(function () {
    const D = window.VitrinData;
    const LS_PREFIX = 'vitrintr_v3_';
    const LEGACY_PREFIX = 'vitrintr_v2_1_';

    // ------------------------------------------------------------
    // 1. STORAGE, SECURITY & HELPER UTILITIES
    // ------------------------------------------------------------
    function loadLS(key, fallback, allowLegacy = true) {
        try {
            let raw = localStorage.getItem(LS_PREFIX + key);
            if (raw === null && allowLegacy) {
                raw = localStorage.getItem(LEGACY_PREFIX + key);
            }
            if (raw === null) return JSON.parse(JSON.stringify(fallback));
            const parsed = JSON.parse(raw);
            return parsed === null || parsed === undefined ? JSON.parse(JSON.stringify(fallback)) : parsed;
        } catch {
            return JSON.parse(JSON.stringify(fallback));
        }
    }

    function saveLS(key, val) {
        try {
            localStorage.setItem(LS_PREFIX + key, JSON.stringify(val));
        } catch {
            // Quota exceeded or restricted storage
        }
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeHttpsUrl(url) {
        try {
            const u = new URL(String(url || '').trim());
            return u.protocol === 'https:' ? u.href : null;
        } catch {
            return null;
        }
    }

    function safeHexColor(col, fallback = '#E63946') {
        return /^#[0-9a-fA-F]{6}$/.test(String(col || '').trim()) ? String(col).trim() : fallback;
    }

    function randomHex(bytes = 16) {
        const arr = new Uint8Array(bytes);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(arr);
        } else {
            for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
        }
        return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    }

    function sha256Fallback(ascii) {
        const rightRotate = (v, a) => (v >>> a) | (v << (32 - a));
        const maxWord = Math.pow(2, 32);
        const words = [];
        const bytes = new TextEncoder().encode(String(ascii));
        const bitLength = bytes.length * 8;
        const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
        const k = [
            0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
            0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
            0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
            0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
            0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
            0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
            0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
            0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ];
        for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << ((3 - (i % 4)) * 8);
        words[bytes.length >> 2] |= 0x80 << ((3 - (bytes.length % 4)) * 8);
        const paddedLen = (((bytes.length + 8) >> 6) + 1) * 16;
        while (words.length < paddedLen) words.push(0);
        words[paddedLen - 2] = Math.floor(bitLength / maxWord);
        words[paddedLen - 1] = bitLength >>> 0;

        for (let j = 0; j < words.length; j += 16) {
            const w = words.slice(j, j + 16);
            for (let i = 16; i < 64; i++) {
                const s0 = rightRotate(w[i - 15], 7) ^ rightRotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
                const s1 = rightRotate(w[i - 2], 17) ^ rightRotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }
            let [a, b, c, d, e, f, g, h] = hash;
            for (let i = 0; i < 64; i++) {
                const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
                const ch = (e & f) ^ ((~e) & g);
                const temp1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
                const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const temp2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + temp1) >>> 0;
                d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
            }
            hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0;
            hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
            hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0;
            hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
        }
        return hash.map(x => x.toString(16).padStart(8, '0')).join('');
    }

    async function hashPassword(password, salt) {
        if (window.crypto && window.crypto.subtle) {
            try {
                const enc = new TextEncoder();
                const keyMaterial = await window.crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
                const bits = await window.crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, keyMaterial, 256);
                return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
            } catch {}
        }
        let digest = sha256Fallback(`${salt}:${password}:vitrintr`);
        for (let i = 0; i < 2500; i++) {
            digest = sha256Fallback(`${digest}:${salt}:${i}`);
        }
        return 'fb:' + digest;
    }

    async function copyText(text) {
        const val = String(text || '');
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(val);
                return true;
            } catch {}
        }
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch {}
        document.body.removeChild(ta);
        return ok;
    }

    function trLower(str) {
        return String(str || '')
            .replace(/İ/g, 'i')
            .replace(/I/g, 'ı')
            .replace(/Ş/g, 'ş')
            .replace(/Ğ/g, 'ğ')
            .replace(/Ü/g, 'ü')
            .replace(/Ö/g, 'ö')
            .replace(/Ç/g, 'ç')
            .toLowerCase();
    }

    function trFold(str) {
        return trLower(str)
            .replace(/ı/g, 'i')
            .replace(/ş/g, 's')
            .replace(/ğ/g, 'g')
            .replace(/ü/g, 'u')
            .replace(/ö/g, 'o')
            .replace(/ç/g, 'c');
    }

    // ------------------------------------------------------------
    // 2. LIGHTWEIGHT FUZZY SEARCH ENGINE (TURKISH + DAMERAU-LEVENSHTEIN)
    // ------------------------------------------------------------
    function damerauLevenshtein(a, b, maxDist = 2) {
        const lenA = a.length;
        const lenB = b.length;
        if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
        if (a === b) return 0;
        if (lenA === 0) return lenB;
        if (lenB === 0) return lenA;

        const dp = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
        for (let i = 0; i <= lenA; i++) dp[i][0] = i;
        for (let j = 0; j <= lenB; j++) dp[0][j] = j;

        for (let i = 1; i <= lenA; i++) {
            let rowMin = maxDist + 1;
            for (let j = 1; j <= lenB; j++) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                let val = Math.min(
                    dp[i - 1][j] + 1,
                    dp[i][j - 1] + 1,
                    dp[i - 1][j - 1] + cost
                );
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    val = Math.min(val, dp[i - 2][j - 2] + 1);
                }
                dp[i][j] = val;
                if (val < rowMin) rowMin = val;
            }
            if (rowMin > maxDist) return maxDist + 1;
        }
        return dp[lenA][lenB];
    }

    function tokenizeFolded(str) {
        return trFold(str).split(/[^a-z0-9]+/).filter(Boolean);
    }

    function fuzzyMatchScore(haystack, needle) {
        const qRaw = String(needle || '').trim();
        if (!qRaw) return { score: 100, fuzzy: false };

        const hLower = trLower(haystack);
        const nLower = trLower(qRaw);
        if (hLower.includes(nLower)) return { score: 120, fuzzy: false };

        const hFold = trFold(haystack);
        const nFold = trFold(qRaw);
        if (hFold.includes(nFold)) return { score: 105, fuzzy: false };

        const qTokens = tokenizeFolded(nFold);
        if (!qTokens.length) return { score: 0, fuzzy: false };
        const hTokens = tokenizeFolded(hFold);
        if (!hTokens.length) return { score: 0, fuzzy: false };

        let totalScore = 0;
        let usedFuzzy = false;

        for (const qt of qTokens) {
            if (qt.length < 2) {
                if (hFold.includes(qt)) totalScore += 60;
                else return { score: 0, fuzzy: false };
                continue;
            }
            let bestTokScore = 0;
            let bestTokFuzzy = false;
            const maxDist = qt.length >= 7 ? 2 : (qt.length >= 4 ? 1 : 0);

            for (const ht of hTokens) {
                if (ht === qt) {
                    bestTokScore = 100;
                    bestTokFuzzy = false;
                    break;
                }
                if (ht.startsWith(qt)) {
                    if (85 > bestTokScore) { bestTokScore = 85; bestTokFuzzy = false; }
                    continue;
                }
                if (ht.includes(qt)) {
                    if (75 > bestTokScore) { bestTokScore = 75; bestTokFuzzy = false; }
                    continue;
                }
                if (maxDist > 0) {
                    let dist = damerauLevenshtein(qt, ht, maxDist);
                    if (dist > maxDist && ht.length > qt.length + 1) {
                        const prefixSlice = ht.slice(0, qt.length + 1);
                        dist = Math.min(dist, damerauLevenshtein(qt, prefixSlice, maxDist));
                        const eqSlice = ht.slice(0, qt.length);
                        dist = Math.min(dist, damerauLevenshtein(qt, eqSlice, maxDist));
                    }
                    if (dist <= maxDist) {
                        const fScore = dist === 1 ? 52 : 34;
                        if (fScore > bestTokScore) {
                            bestTokScore = fScore;
                            bestTokFuzzy = true;
                        }
                    }
                }
            }

            if (bestTokScore === 0) return { score: 0, fuzzy: false };
            totalScore += bestTokScore;
            if (bestTokFuzzy) usedFuzzy = true;
        }

        return { score: Math.round(totalScore / qTokens.length), fuzzy: usedFuzzy };
    }

    function trMatches(haystack, needle) {
        return fuzzyMatchScore(haystack, needle).score > 0;
    }

    function faviconUrl(domain) {
        const clean = String(domain || '').trim().replace(/^https?:\/\//i, '').split('/')[0];
        if (!clean) return '';
        return `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent('https://' + clean)}&size=128`;
    }

    function getBrandMonogram(name) {
        const raw = String(name || 'VT').trim();
        const cleaned = raw.replace(/[&./\-]+/g, ' ').replace(/\s+/g, ' ').trim();
        const parts = cleaned.split(' ').filter(Boolean);
        const ignoreSuffix = new Set(['türkiye', 'turkiye', 'tr', 'online', 'ekstra', 'kapıda', 'kapida']);
        if (parts.length >= 2 && !ignoreSuffix.has(trLower(parts[1]))) {
            return (parts[0][0] + parts[1][0]).toLocaleUpperCase('tr-TR');
        }
        return (parts[0] || raw).slice(0, 2).toLocaleUpperCase('tr-TR');
    }

    function renderStoreLogo(store, size = 'md', onDark = false) {
        const brand = safeHexColor(store && store.brandColor);
        const name = (store && store.name) || 'VitrinTR';
        const monogram = getBrandMonogram(name);
        const customLogo = store && store.logoUrl ? safeHttpsUrl(store.logoUrl) : null;
        const src = customLogo || (store ? faviconUrl(store.domain) : '');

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
                <div data-logo-wrap style="--store-brand:${brand}" class="store-logo-frame is-monogram ${cfg.box} ${borderCls}">
                    <span data-logo-monogram class="store-monogram flex items-center justify-center ${cfg.text}">${escapeHtml(monogram)}</span>
                </div>
            `;
        }

        return `
            <div data-logo-wrap style="--store-brand:${brand}" class="store-logo-frame ${cfg.box} ${borderCls}">
                <img src="${escapeHtml(src)}"
                     alt="${escapeHtml(name)}"
                     loading="lazy"
                     decoding="async"
                     data-brand-logo="true"
                     data-custom-logo="${customLogo ? 'true' : 'false'}"
                     class="store-logo-img">
                <span data-logo-monogram class="store-monogram hidden items-center justify-center ${cfg.text}" aria-hidden="true">${escapeHtml(monogram)}</span>
            </div>
        `;
    }

    function showMonogramFallback(img) {
        const wrap = img.closest('[data-logo-wrap]');
        if (!wrap) return;
        const monogram = wrap.querySelector('[data-logo-monogram]');
        img.classList.add('hidden');
        img.setAttribute('aria-hidden', 'true');
        if (monogram) {
            monogram.classList.remove('hidden');
            monogram.classList.add('flex');
            monogram.removeAttribute('aria-hidden');
        }
        wrap.classList.add('is-monogram');
    }

    function verifyLogoElement(img) {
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

    function verifyLogosIn(rootEl = document) {
        if (!rootEl || !rootEl.querySelectorAll) return;
        rootEl.querySelectorAll('img[data-brand-logo="true"]').forEach(img => {
            if (img.complete) verifyLogoElement(img);
        });
    }

    function hashStringSeed(str) {
        let h = 2166136261 >>> 0;
        const s = String(str || 'VitrinTR');
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
        }
        return h >>> 0;
    }

    function hexToHsl(hex) {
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

    function fallbackImg(label, brandColor) {
        const raw = String(label || 'VitrinTR').trim();
        const txt = raw.slice(0, 24).replace(/[<>&"']/g, '');
        const baseColor = safeHexColor(brandColor || (state && state.settings && state.settings.accentColor), '#E63946');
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

    function getTodayIso() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function isDealExpired(deal) {
        if (!deal || !deal.expires) return false;
        return String(deal.expires).trim() < getTodayIso();
    }

    function getActiveStoreDeals(storeId) {
        return state.deals.filter(d => d.active !== false && d.storeId === storeId && !isDealExpired(d));
    }

    function formatPaymentMethod(code, short = false) {
        const map = D.PAYMENT_METHOD_LABELS[code];
        if (!map) return code;
        if (short) return state.lang === 'tr' ? map.shortTr : map.shortEn;
        return state.lang === 'tr' ? map.tr : map.en;
    }

    function formatFreeShippingObj(amount) {
        const n = Math.max(0, Math.round(Number(amount) || 0));
        if (n === 0) return { amount: 0, tr: 'Koşulsuz Ücretsiz', en: 'Always Free' };
        return {
            amount: n,
            tr: `${n.toLocaleString('tr-TR')} TL+`,
            en: `${n.toLocaleString('en-US')} TL+`
        };
    }

    // ------------------------------------------------------------
    // 3. CENTRALIZED STATE
    // ------------------------------------------------------------
    const loginThrottle = { count: 0, lockedUntil: 0 };
    let searchDebounceTimer = null;
    let toastTimer = null;
    let deferredPwaPrompt = null;

    const state = {
        lang: loadLS('lang', 'tr'),
        theme: loadLS('theme', null),
        settings: Object.assign({}, D.DEFAULT_SETTINGS, loadLS('settings', D.DEFAULT_SETTINGS)),
        categories: loadLS('categories', D.DEFAULT_CATEGORIES),
        stores: loadLS('stores', D.DEFAULT_STORES, false),
        deals: loadLS('deals', D.DEFAULT_DEALS, false),
        users: loadLS('users', []),
        reviews: loadLS('reviews', D.DEFAULT_REVIEWS),
        messages: loadLS('messages', D.DEFAULT_MESSAGES),
        analytics: loadLS('analytics', D.DEFAULT_ANALYTICS),
        currentUserId: loadLS('session', null),
        recentlyViewed: loadLS('recentlyViewed', []),
        compareIds: loadLS('compareIds', []),
        helpfulVotes: loadLS('helpfulVotes', {}),
        couponVotes: loadLS('couponVotes', {}),

        // UI ephemeral state
        query: '',
        activeCat: 'all',
        favOnly: false,
        filters: {
            minVitrin: 0,
            minSv: 0,
            delivery: 'all',
            returns: 'all',
            payment: 'all',
            freeShipping: 'all',
            hasActiveCoupon: false,
            featuredOnly: false,
            verifiedOnly: false
        },
        visibleLimit: 24,
        dealsExpanded: false,
        showExpiredDeals: false,
        activeStoreId: null,
        lastScrollY: 0,
        editingReviewId: null,
        selectedStar: 5,
        reviewSort: 'newest',
        profileTab: 'favorites',
        adminTab: 'overview',
        adminStoreCatFilter: 'all',
        adminStoreQuery: '',
        adminInboxFilter: 'all',
        editingStoreId: null,
        editingCatId: null,
        editingDealId: null,
        charts: {},
        acActiveIndex: -1,
        acSource: null,
        _lastSearchUsedFuzzy: false,
        _openAdminAfterLogin: false,
        _suppressHashEvent: false
    };

    function hydrateStores() {
        const seedStoreMap = new Map(D.DEFAULT_STORES.map(s => [s.id, s]));
        const seedDealMap = new Map(D.DEFAULT_DEALS.map(d => [d.id, d]));

        state.stores.forEach((s, idx) => {
            const seed = seedStoreMap.get(s.id);
            if (typeof s.verified === 'undefined') s.verified = true;
            if (typeof s.active === 'undefined') s.active = true;
            if (!s.sikayetvarScore) s.sikayetvarScore = 3.6;
            if (!s.sikayetvarSlug) s.sikayetvarSlug = s.id;
            if (!s.brandColor) s.brandColor = (seed && seed.brandColor) || '#E63946';
            if (!s.freeShippingLimit) {
                s.freeShippingLimit = (seed && seed.freeShippingLimit) || { amount: 500, tr: '500 TL+', en: '500 TL+' };
            }
            if (!Array.isArray(s.paymentMethods) || !s.paymentMethods.length) {
                s.paymentMethods = (seed && seed.paymentMethods) ? [...seed.paymentMethods] : ['card', 'troy'];
            }
            if (!s.photo) {
                const pool = D.PHOTO_POOLS[s.category] || D.PHOTO_POOLS['pazaryerleri'];
                s.photo = pool[idx % pool.length];
            }
        });

        state.deals.forEach(d => {
            const seedD = seedDealMap.get(d.id);
            if (typeof d.workedCount !== 'number') d.workedCount = (seedD && seedD.workedCount) || 0;
            if (typeof d.failedCount !== 'number') d.failedCount = (seedD && seedD.failedCount) || 0;
        });

        state.reviews.forEach(r => {
            if (typeof r.helpfulCount !== 'number') r.helpfulCount = 0;
        });
    }

    function getUser() {
        if (!state.currentUserId) return null;
        return state.users.find(u => u.id === state.currentUserId && u.status !== 'suspended') || null;
    }

    function isAdmin() {
        const u = getUser();
        return !!(u && u.role === 'admin');
    }

    // ------------------------------------------------------------
    // 4. INTERNATIONALIZATION (TR / EN)
    // ------------------------------------------------------------
    const I18N = {
        tr: {
            nav_categories: 'Kategoriler',
            nav_stores: 'Mağazalar',
            nav_deals: 'Fırsatlar',
            nav_favorites: 'Favoriler',
            nav_contact: 'İletişim',
            mob_explore: 'Keşfet',
            mob_account: 'Hesap',
            btn_install_app: 'Uygulamayı Yükle',
            btn_login: 'Giriş Yap',
            btn_register: 'Üye Ol',
            btn_search: 'Ara',
            btn_reset: 'Filtreleri Temizle',
            btn_clear: 'Temizle',
            btn_send_msg: 'Mesaj Gönder',
            btn_copy: 'Kopyala',
            btn_fill: 'Doldur',
            btn_save: 'Kaydet',
            btn_edit: 'Düzenle',
            btn_delete: 'Sil',
            btn_cancel: 'İptal',
            btn_publish: 'Gönder',
            btn_open_mailto: 'E-posta ile de Gönder ↗',
            btn_new_msg: 'Yeni Mesaj',
            btn_share: 'Paylaş',
            btn_report: 'Hatalı Bilgi / Kırık Link Bildir',
            btn_report_send: 'Bildirimi Gönder',
            menu_favorites: 'Favorilerim',
            menu_reviews: 'Değerlendirmelerim',
            menu_logout: 'Çıkış Yap',
            admin_panel_btn: 'Yönetici Paneli',
            admin_short: 'Panel',
            admin_back_site: 'Siteye Dön',
            admin_demo_title: 'Demo Yönetici Girişi',
            search_placeholder: 'Ürün, kategori veya mağaza ara (örn. televizyon, koltuk, telefon, Bellona)...',
            header_search_ph: 'Ürün, kategori veya mağaza ara...',
            price_compare_label: 'Tek Tıkla Fiyat Karşılaştır:',
            ac_price_compare: 'Fiyat Karşılaştırma Siteleri',
            fuzzy_badge: 'Yazım hatası tolere edildi',
            recent_title: 'Son İnceledikleriniz',
            deals_title: 'Güncel Kampanyalar & Kuponlar',
            deals_sub: 'Kupon kodunu tek tıkla kopyala, çalışıp çalışmadığını oyla ve mağazada kullan.',
            deals_show_all: 'Tüm Fırsatlar',
            deals_show_less: 'Daha Az Göster',
            deals_show_expired: 'Süresi Dolanları Göster',
            deals_hide_expired: 'Süresi Dolanları Gizle',
            deals_expired_badge: 'Süresi Doldu',
            deals_worked: 'Çalıştı',
            deals_failed: 'Çalışmadı',
            deals_success_rate: 'çalışıyor',
            deals_votes_unit: 'oy',
            deals_expires: 'Son Tarih',
            cat_section_title: 'Alışveriş Kategorileri',
            cat_section_sub: 'İhtiyacına göre kategori seç, ilgili tüm mağazaları hemen listele.',
            show_all_cats: 'Tüm Mağazalar',
            show_all_cats_btn: 'Tümünü Göster',
            show_all_remaining: 'Tümünü Listele',
            load_more: 'Daha Fazla Göster',
            all_stores: 'Tüm Mağazalar',
            stores_unit: 'Mağaza',
            filter_advanced: 'Filtreler',
            filter_favs: 'Favorilerim',
            f_all: 'Tümü',
            f_min_vitrin: 'Min. VitrinTR Puanı',
            f_min_sv: 'Min. Şikayetvar Puanı',
            f_delivery: 'Hızlı Teslimat',
            f_del_sameday: 'Aynı Gün Teslimat',
            f_del_fast: 'Aynı Gün / 1-2 Gün',
            f_returns: 'İade Süresi',
            f_ret_14: '14+ Gün Ücretsiz İade',
            f_ret_30: '30 Gün Uzun İade',
            f_payment: 'Ödeme Yöntemi',
            f_free_ship: 'Ücretsiz Kargo',
            f_ship_always: 'Koşulsuz Ücretsiz',
            f_ship_500: '500 TL ve Altı',
            f_active_coupon: 'Aktif Kuponu Olanlar',
            f_active_coupon_short: 'Kuponlu',
            f_featured_only: 'Yalnızca Öne Çıkanlar',
            f_verified_only: 'Yalnızca Doğrulanmış Mağazalar',
            pay_troy: 'TROY',
            pay_cod: 'Kapıda Ödeme',
            pay_wallet: 'Dijital Cüzdan',
            pay_bank: 'Havale / EFT',
            free_shipping_lbl: 'Ücretsiz Kargo',
            payment_methods_lbl: 'Ödeme Yöntemleri',
            active_coupon_badge: 'Kupon',
            sort_popular: 'Önerilen',
            sort_rating: 'VitrinTR Puanı (Yüksek)',
            sort_sikayetvar: 'Şikayetvar Puanı (Yüksek)',
            sort_reviews: 'En Çok Yorum',
            sort_az: 'A - Z',
            vitrintr_score: 'VitrinTR Puanı',
            sikayetvar_score: 'Şikayetvar Puanı',
            sikayetvar_short: 'Şikayetvar',
            view_on_sikayetvar: "Şikayetvar'da Gör ↗",
            sikayetvar_note: 'Gösterilen Şikayetvar puanı referans niteliğindedir; güncel şikayet ve çözüm oranları için Şikayetvar sayfasını doğrudan inceleyebilirsiniz.',
            verified_badge: 'Doğrulanmış',
            featured_badge: 'Öne Çıkan',
            compare_btn: 'Karşılaştır',
            compare_added: 'Seçildi',
            compare_modal_title: 'Mağaza Karşılaştırma',
            compare_empty: 'Karşılaştırmak için en az 1 mağaza seçin.',
            compare_limit: 'En fazla 4 mağaza karşılaştırabilirsiniz.',
            empty_title: 'Sonuç bulunamadı',
            empty_sub: 'Farklı bir ürün veya mağaza adı deneyebilir, filtreleri temizleyebilirsiniz.',
            footer_desc: "Türkiye'nin önde gelen alışveriş sitelerini tek çatı altında keşfetmeni sağlayan bağımsız mağaza rehberi.",
            footer_contact_title: 'İletişim & Öneri',
            footer_contact_sub: 'İstek, öneri ve mağaza başvurularınız için bize her zaman yazabilirsiniz.',
            footer_rights: 'Tüm hakları saklıdır.',
            direct_search_prefix: 'için mağazalarda doğrudan ara:',
            ac_stores: 'Mağazalar',
            ac_categories: 'Kategoriler',
            ac_direct: 'Doğrudan Mağaza İçi Arama',
            ac_no_match: 'Eşleşen mağaza bulunamadı, doğrudan büyük pazaryerlerinde arayın:',
            visit_store: 'Siteye Git ↗',
            visit_official: 'Resmi Siteye Git ↗',
            back_to_stores: 'Mağazalara Dön',
            about_store: 'Mağaza Hakkında',
            store_info: 'Mağaza Bilgileri',
            store_coupons: 'Bu Mağazanın Aktif Kuponları',
            official_domain: 'Resmi Alan Adı',
            category_lbl: 'Kategori',
            add_to_fav: 'Favorilere Ekle',
            in_favs: 'Favorilerde',
            inspect: 'İncele',
            search_in_store: 'Bu mağazada ürün ara',
            search_in_store_ph: 'Ürün adı yazın...',
            delivery: 'Teslimat',
            installment: 'Taksit',
            returns: 'İade',
            similar_stores: 'Benzer Mağazalar',
            reviews_title: 'Müşteri Değerlendirmeleri',
            rev_sort_newest: 'En Yeni',
            rev_sort_highest: 'En Yüksek Puan',
            rev_sort_helpful: 'En Faydalı',
            helpful_btn: 'Faydalı Buldum',
            review_gate_title: 'Bu mağaza hakkında değerlendirme yazmak için üye girişi yapmanız gerekir.',
            write_review: 'Değerlendirme Yaz',
            edit_review: 'Değerlendirmeni Düzenle',
            review_ph: 'Alışveriş deneyiminizi paylaşın (en az 10 karakter)...',
            no_reviews: 'Henüz değerlendirme yapılmamış. İlk yorumu siz yazın!',
            report_title: 'Hatalı Bilgi / Kırık Link Bildir',
            report_store_lbl: 'Bildirilen Mağaza',
            report_reason_lbl: 'Sorun Türü',
            report_note_lbl: 'Açıklama',
            rep_broken: 'Kırık veya açılmayan bağlantı',
            rep_info: 'Yanlış teslimat / iade bilgisi',
            rep_cat: 'Yanlış kategori veya açıklama',
            rep_closed: 'Mağaza faaliyetini durdurdu',
            profile_title: 'Hesabım',
            contact_modal_title: 'İletişim, İstek & Öneri',
            contact_direct_lbl: 'Doğrudan E-posta',
            contact_sent_ok: 'Mesajınız bize ulaştı!',
            contact_sent_sub: 'İsterseniz kendi e-posta uygulamanızla da doğrudan gönderebilirsiniz.',
            lbl_email: 'E-posta',
            lbl_password: 'Şifre',
            lbl_pass2: 'Şifre Tekrar',
            lbl_first: 'Ad',
            lbl_last: 'Soyad',
            lbl_terms: 'Üyelik koşullarını okudum ve kabul ediyorum.',
            pass_hint: 'En az 8 karakter, harf ve rakam içermelidir.',
            lbl_name: 'Ad Soyad',
            lbl_subject: 'Konu',
            lbl_message: 'Mesajınız',
            lbl_store_url: 'Önerilen Mağaza Adresi (https://)',
            type_suggestion: 'İstek & Öneri',
            type_store: 'Yeni Mağaza Tavsiyesi',
            type_bug: 'Hata Bildirimi',
            type_partner: 'İş Birliği / Reklam',
            maint_title: 'Kısa Süreli Bakımdayız',
            maint_desc: 'Daha iyi bir alışveriş deneyimi için sitemizi güncelliyoruz. Kısa süre içinde tekrar yayındayız.',
            quick_chips: ['Televizyon', 'Koltuk Takımı', 'Telefon', 'Laptop', 'Spor Ayakkabı', 'Parfüm', 'Kahve Makinesi', 'Kedi Maması'],
            toast_copied: 'Panoya kopyalandı!',
            toast_coupon_copied: 'Kupon kodu kopyalandı:',
            toast_coupon_voted: 'Kupon geri bildiriminiz kaydedildi. Teşekkürler!',
            toast_link_copied: 'Mağaza bağlantısı kopyalandı!',
            toast_report_sent: 'Bildiriminiz yönetici gelen kutusuna iletildi. Teşekkürler!',
            toast_fav_login: 'Favori eklemek için giriş yapın.',
            toast_fav_add: 'Favorilere eklendi.',
            toast_fav_rem: 'Favorilerden çıkarıldı.',
            toast_review_saved: 'Değerlendirmeniz kaydedildi.',
            toast_review_deleted: 'Değerlendirmeniz silindi.',
            toast_welcome: 'Hoş geldiniz!',
            toast_logout: 'Çıkış yapıldı.',
            toast_saved: 'Değişiklikler kaydedildi.',
            adm_overview: 'Genel Bakış & Analizler',
            adm_cms: 'Site Düzenleme (CMS)',
            adm_stores: 'Mağaza Yönetimi',
            adm_cats: 'Kategori Yönetimi',
            adm_deals: 'Kampanya & Kuponlar',
            adm_users: 'Üye Yönetimi',
            adm_reviews: 'Yorum Yönetimi',
            adm_inbox: 'Gelen Kutusu',
            adm_settings: 'Yedekleme & Ayarlar'
        },
        en: {
            nav_categories: 'Categories',
            nav_stores: 'Stores',
            nav_deals: 'Deals',
            nav_favorites: 'Favorites',
            nav_contact: 'Contact',
            mob_explore: 'Explore',
            mob_account: 'Account',
            btn_install_app: 'Install App',
            btn_login: 'Sign In',
            btn_register: 'Sign Up',
            btn_search: 'Search',
            btn_reset: 'Clear Filters',
            btn_clear: 'Clear',
            btn_send_msg: 'Send Message',
            btn_copy: 'Copy',
            btn_fill: 'Fill',
            btn_save: 'Save',
            btn_edit: 'Edit',
            btn_delete: 'Delete',
            btn_cancel: 'Cancel',
            btn_publish: 'Submit',
            btn_open_mailto: 'Also Send via Email ↗',
            btn_new_msg: 'New Message',
            btn_share: 'Share',
            btn_report: 'Report Wrong Info / Broken Link',
            btn_report_send: 'Submit Report',
            menu_favorites: 'My Favorites',
            menu_reviews: 'My Reviews',
            menu_logout: 'Sign Out',
            admin_panel_btn: 'Admin Panel',
            admin_short: 'Admin',
            admin_back_site: 'Back to Site',
            admin_demo_title: 'Demo Admin Login',
            search_placeholder: 'Search products, categories, or stores (e.g. TV, sofa, phone, Bellona)...',
            header_search_ph: 'Search products, categories, or stores...',
            price_compare_label: 'One-Click Price Compare:',
            ac_price_compare: 'Price Comparison Engines',
            fuzzy_badge: 'Typo tolerance active',
            recent_title: 'Recently Viewed',
            deals_title: 'Latest Deals & Coupons',
            deals_sub: 'Copy coupon codes in one click, vote if they worked, and apply at checkout.',
            deals_show_all: 'All Deals',
            deals_show_less: 'Show Less',
            deals_show_expired: 'Show Expired',
            deals_hide_expired: 'Hide Expired',
            deals_expired_badge: 'Expired',
            deals_worked: 'Worked',
            deals_failed: 'Failed',
            deals_success_rate: 'working',
            deals_votes_unit: 'votes',
            deals_expires: 'Expires',
            cat_section_title: 'Shopping Categories',
            cat_section_sub: 'Choose a category to instantly browse all matching stores.',
            show_all_cats: 'All Stores',
            show_all_cats_btn: 'Show All',
            show_all_remaining: 'Show All',
            load_more: 'Load More',
            all_stores: 'All Stores',
            stores_unit: 'Stores',
            filter_advanced: 'Filters',
            filter_favs: 'Favorites',
            f_all: 'All',
            f_min_vitrin: 'Min. VitrinTR Rating',
            f_min_sv: 'Min. Şikayetvar Rating',
            f_delivery: 'Fast Delivery',
            f_del_sameday: 'Same Day Delivery',
            f_del_fast: 'Same Day / 1-2 Days',
            f_returns: 'Return Policy',
            f_ret_14: '14+ Days Free Returns',
            f_ret_30: '30 Days Extended Returns',
            f_payment: 'Payment Method',
            f_free_ship: 'Free Shipping',
            f_ship_always: 'Always Free',
            f_ship_500: '500 TL & Under',
            f_active_coupon: 'Has Active Coupon',
            f_active_coupon_short: 'Coupons',
            f_featured_only: 'Featured Stores Only',
            f_verified_only: 'Verified Stores Only',
            pay_troy: 'TROY',
            pay_cod: 'Cash on Delivery',
            pay_wallet: 'Digital Wallet',
            pay_bank: 'Bank Transfer',
            free_shipping_lbl: 'Free Shipping',
            payment_methods_lbl: 'Payment Methods',
            active_coupon_badge: 'Coupon',
            sort_popular: 'Recommended',
            sort_rating: 'VitrinTR Rating (High)',
            sort_sikayetvar: 'Şikayetvar Rating (High)',
            sort_reviews: 'Most Reviewed',
            sort_az: 'A - Z',
            vitrintr_score: 'VitrinTR Score',
            sikayetvar_score: 'Şikayetvar Score',
            sikayetvar_short: 'Şikayetvar',
            view_on_sikayetvar: 'View on Şikayetvar ↗',
            sikayetvar_note: 'Şikayetvar score shown is a reference rating; visit the Şikayetvar page directly for live complaint stats.',
            verified_badge: 'Verified',
            featured_badge: 'Featured',
            compare_btn: 'Compare',
            compare_added: 'Added',
            compare_modal_title: 'Store Comparison',
            compare_empty: 'Select at least 1 store to compare.',
            compare_limit: 'You can compare up to 4 stores at once.',
            empty_title: 'No results found',
            empty_sub: 'Try another product or store name, or clear your filters.',
            footer_desc: "Independent directory helping you discover Turkey's leading online stores in one place.",
            footer_contact_title: 'Contact & Feedback',
            footer_contact_sub: 'Write to us anytime for requests, suggestions, or store submissions.',
            footer_rights: 'All rights reserved.',
            direct_search_prefix: '— search directly in stores:',
            ac_stores: 'Stores',
            ac_categories: 'Categories',
            ac_direct: 'Quick Direct In-Store Search',
            ac_no_match: 'No exact store match — search directly on major marketplaces:',
            visit_store: 'Visit Store ↗',
            visit_official: 'Visit Official Site ↗',
            back_to_stores: 'Back to Stores',
            about_store: 'About This Store',
            store_info: 'Store Information',
            store_coupons: 'Active Coupons for This Store',
            official_domain: 'Official Domain',
            category_lbl: 'Category',
            add_to_fav: 'Add to Favorites',
            in_favs: 'In Favorites',
            inspect: 'Details',
            search_in_store: 'Search inside this store',
            search_in_store_ph: 'Type a product...',
            delivery: 'Delivery',
            installment: 'Installments',
            returns: 'Returns',
            similar_stores: 'Similar Stores',
            reviews_title: 'Customer Reviews',
            rev_sort_newest: 'Newest',
            rev_sort_highest: 'Highest Rated',
            rev_sort_helpful: 'Most Helpful',
            helpful_btn: 'Helpful',
            review_gate_title: 'Please sign in to write a review for this store.',
            write_review: 'Write a Review',
            edit_review: 'Edit Your Review',
            review_ph: 'Share your shopping experience (at least 10 characters)...',
            no_reviews: 'No reviews yet. Be the first to review!',
            report_title: 'Report Wrong Info / Broken Link',
            report_store_lbl: 'Reported Store',
            report_reason_lbl: 'Issue Type',
            report_note_lbl: 'Details',
            rep_broken: 'Broken or unreachable link',
            rep_info: 'Wrong delivery / return details',
            rep_cat: 'Wrong category or description',
            rep_closed: 'Store is permanently closed',
            profile_title: 'My Account',
            contact_modal_title: 'Contact, Requests & Feedback',
            contact_direct_lbl: 'Direct Email',
            contact_sent_ok: 'Your message has been received!',
            contact_sent_sub: 'You can also send it directly using your email app.',
            lbl_email: 'Email',
            lbl_password: 'Password',
            lbl_pass2: 'Confirm Password',
            lbl_first: 'First Name',
            lbl_last: 'Last Name',
            lbl_terms: 'I agree to the membership terms.',
            pass_hint: 'At least 8 characters with letters and numbers.',
            lbl_name: 'Full Name',
            lbl_subject: 'Subject',
            lbl_message: 'Message',
            lbl_store_url: 'Suggested Store URL (https://)',
            type_suggestion: 'Request & Suggestion',
            type_store: 'Suggest a New Store',
            type_bug: 'Report a Bug',
            type_partner: 'Partnership / Ads',
            maint_title: 'Under Maintenance',
            maint_desc: 'We are updating the site for a better experience. We will be back shortly.',
            quick_chips: ['TV', 'Sofa', 'Phone', 'Laptop', 'Sneakers', 'Perfume', 'Coffee Maker', 'Pet Food'],
            toast_copied: 'Copied to clipboard!',
            toast_coupon_copied: 'Coupon copied:',
            toast_coupon_voted: 'Coupon feedback saved. Thank you!',
            toast_link_copied: 'Store link copied!',
            toast_report_sent: 'Your report has been sent to the Admin Inbox. Thank you!',
            toast_fav_login: 'Please sign in to save favorites.',
            toast_fav_add: 'Added to favorites.',
            toast_fav_rem: 'Removed from favorites.',
            toast_review_saved: 'Your review has been saved.',
            toast_review_deleted: 'Your review has been deleted.',
            toast_welcome: 'Welcome!',
            toast_logout: 'Signed out.',
            toast_saved: 'Changes saved.',
            adm_overview: 'Overview & Analytics',
            adm_cms: 'Site Settings (CMS)',
            adm_stores: 'Manage Stores',
            adm_cats: 'Manage Categories',
            adm_deals: 'Deals & Coupons',
            adm_users: 'Manage Members',
            adm_reviews: 'Manage Reviews',
            adm_inbox: 'Inbox',
            adm_settings: 'Backup & Settings'
        }
    };

    const t = key => (I18N[state.lang] && I18N[state.lang][key]) || I18N.tr[key] || key;

    // ------------------------------------------------------------
    // 5. MODAL FOCUS TRAP STACK (ACCESSIBILITY)
    // ------------------------------------------------------------
    const FOCUSABLE_SELECTOR = [
        'a[href]:not([tabindex="-1"])',
        'button:not([disabled]):not([tabindex="-1"])',
        'input:not([disabled]):not([type="hidden"]):not(.hp-field):not([tabindex="-1"])',
        'select:not([disabled]):not([tabindex="-1"])',
        'textarea:not([disabled]):not([tabindex="-1"])',
        '[tabindex]:not([tabindex="-1"])'
    ].join(',');

    const modalStack = [];

    function getVisibleFocusables(container) {
        if (!container) return [];
        return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
            if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
            return !el.closest('.hidden');
        });
    }

    function registerModalOpen(modalId) {
        const el = document.getElementById(modalId);
        if (!el) return;
        const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const existingIdx = modalStack.findIndex(m => m.id === modalId);
        if (existingIdx > -1) modalStack.splice(existingIdx, 1);
        modalStack.push({ id: modalId, prevFocus: prev });
        requestAnimationFrame(() => {
            const focusables = getVisibleFocusables(el);
            if (focusables.length) focusables[0].focus();
        });
    }

    function registerModalClose(modalId) {
        const idx = modalStack.findIndex(m => m.id === modalId);
        if (idx === -1) return;
        const [entry] = modalStack.splice(idx, 1);
        if (entry && entry.prevFocus && document.contains(entry.prevFocus)) {
            requestAnimationFrame(() => {
                try { entry.prevFocus.focus(); } catch {}
            });
        }
    }

    function handleModalFocusTrap(e) {
        if (e.key !== 'Tab' || !modalStack.length) return;
        const top = modalStack[modalStack.length - 1];
        const container = document.getElementById(top.id);
        if (!container || container.classList.contains('hidden')) return;
        const focusables = getVisibleFocusables(container);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
            if (document.activeElement === first || !container.contains(document.activeElement)) {
                e.preventDefault();
                last.focus();
            }
        } else {
            if (document.activeElement === last || !container.contains(document.activeElement)) {
                e.preventDefault();
                first.focus();
            }
        }
    }

    function openModal(id) {
        const m = document.getElementById(id);
        if (!m) return;
        m.classList.remove('hidden');
        m.classList.add('flex');
        registerModalOpen(id);
    }

    function closeModal(id) {
        const m = document.getElementById(id);
        if (!m) return;
        m.classList.add('hidden');
        m.classList.remove('flex');
        registerModalClose(id);
    }

    // ------------------------------------------------------------
    // 6. SEED USERS, ANALYTICS & JSON-LD SYNC
    // ------------------------------------------------------------
    async function ensureSeedUsers() {
        const hasAdmin = state.users.some(u => u.email === 'vitrin.tr72@gmail.com');
        if (!hasAdmin) {
            const salt = randomHex(16);
            const hash = await hashPassword('Admin123!', salt);
            state.users.unshift({
                id: 'u-admin-1',
                first: 'VitrinTR',
                last: 'Admin',
                email: 'vitrin.tr72@gmail.com',
                role: 'admin',
                status: 'active',
                joined: '2026-01-01',
                salt,
                hash,
                favorites: ['trendyol', 'amazon-tr', 'decathlon']
            });
            saveLS('users', state.users);
        }
    }

    function trackVisit() {
        state.analytics.totalVisits = (state.analytics.totalVisits || 0) + 1;
        if (state.analytics.daily && state.analytics.daily.length) {
            state.analytics.daily[state.analytics.daily.length - 1].visits += 1;
        }
        saveLS('analytics', state.analytics);
    }

    function trackStoreClick(storeId, catId) {
        if (storeId) state.analytics.storeClicks[storeId] = (state.analytics.storeClicks[storeId] || 0) + 1;
        if (catId) state.analytics.catClicks[catId] = (state.analytics.catClicks[catId] || 0) + 1;
        if (state.analytics.daily && state.analytics.daily.length) {
            state.analytics.daily[state.analytics.daily.length - 1].clicks += 1;
        }
        saveLS('analytics', state.analytics);
        if (storeId) recordRecentlyViewed(storeId);
    }

    function trackCategoryClick(catId) {
        if (!catId || catId === 'all') return;
        state.analytics.catClicks[catId] = (state.analytics.catClicks[catId] || 0) + 1;
        saveLS('analytics', state.analytics);
    }

    function trackSearchTerm(term) {
        const clean = trLower(String(term || '').trim()).slice(0, 50);
        if (clean.length < 2) return;
        state.analytics.searches[clean] = (state.analytics.searches[clean] || 0) + 1;
        saveLS('analytics', state.analytics);
    }

    function recordRecentlyViewed(storeId) {
        if (!storeId) return;
        state.recentlyViewed = [storeId, ...state.recentlyViewed.filter(id => id !== storeId)].slice(0, 6);
        saveLS('recentlyViewed', state.recentlyViewed);
        renderRecentlyViewed();
    }

    function clearRecentlyViewed() {
        state.recentlyViewed = [];
        saveLS('recentlyViewed', []);
        renderRecentlyViewed();
    }

    function syncJsonLd() {
        const el = document.getElementById('vitrintrJsonLd');
        if (!el) return;
        const activeStores = state.stores.filter(s => s.active !== false);
        const baseUrl = (window.location.origin && window.location.origin !== 'null')
            ? window.location.origin + window.location.pathname
            : 'https://vitrintr.com/';
        const siteName = state.settings.siteName || 'VitrinTR';
        const graph = {
            '@context': 'https://schema.org',
            '@graph': [
                {
                    '@type': 'WebSite',
                    '@id': baseUrl + '#website',
                    name: siteName,
                    url: baseUrl,
                    inLanguage: ['tr-TR', 'en-US'],
                    potentialAction: {
                        '@type': 'SearchAction',
                        target: {
                            '@type': 'EntryPoint',
                            urlTemplate: baseUrl + '#ara/{search_term_string}'
                        },
                        'query-input': 'required name=search_term_string'
                    }
                },
                {
                    '@type': 'ItemList',
                    '@id': baseUrl + '#store-directory',
                    name: state.lang === 'tr' ? 'Türkiye Online Alışveriş Mağaza Rehberi' : 'Turkey Online Store Directory',
                    numberOfItems: activeStores.length,
                    itemListElement: activeStores.map((s, idx) => {
                        const stats = getStoreStats(s.id);
                        return {
                            '@type': 'ListItem',
                            position: idx + 1,
                            item: {
                                '@type': 'OnlineStore',
                                name: s.name,
                                url: s.url,
                                description: s.desc[state.lang] || s.desc.tr,
                                aggregateRating: {
                                    '@type': 'AggregateRating',
                                    ratingValue: stats.avg,
                                    bestRating: '5',
                                    worstRating: '1',
                                    ratingCount: String(Math.max(1, stats.count + 10))
                                }
                            }
                        };
                    })
                }
            ]
        };
        el.textContent = JSON.stringify(graph);
    }

    // ------------------------------------------------------------
    // 7. STATS, STARS, TOAST & ROUTING
    // ------------------------------------------------------------
    function getStoreStats(storeId) {
        const st = state.stores.find(s => s.id === storeId);
        const revs = state.reviews.filter(r => r.storeId === storeId && !r.hidden);
        const dist = [0, 0, 0, 0, 0];
        revs.forEach(r => {
            const idx = 5 - Math.min(5, Math.max(1, Math.round(r.rating)));
            dist[idx] += 1;
        });
        const base = st && st.baseRating ? Number(st.baseRating) : 4.5;
        if (!revs.length) {
            return { avg: base.toFixed(1), numericAvg: base, count: 0, dist };
        }
        const revSum = revs.reduce((acc, r) => acc + Number(r.rating || 5), 0);
        const blended = (base * 3 + revSum) / (3 + revs.length);
        return { avg: blended.toFixed(1), numericAvg: blended, count: revs.length, dist };
    }

    function renderStars(score, sizeClass = 'w-3.5 h-3.5') {
        const n = Math.round(Number(score) || 0);
        let html = `<span class="inline-flex items-center gap-0.5 text-amber-400" aria-label="${escapeHtml(score)} / 5">`;
        for (let i = 1; i <= 5; i++) {
            html += `<svg class="${sizeClass} ${i <= n ? 'text-amber-400' : 'text-gray-300 dark:text-gray-600'}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
        }
        html += '</span>';
        return html;
    }

    function getSvColorClass(score) {
        const v = Number(score) || 0;
        if (v >= 4.0) return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30';
        if (v >= 3.5) return 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30';
        return 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30';
    }

    function showToast(msg, isError = false) {
        const el = document.getElementById('toast');
        const box = document.getElementById('toastBox');
        if (!el || !box) return;
        box.textContent = msg;
        box.className = isError
            ? 'px-4 py-3 rounded-xl bg-red-600 text-white text-xs font-semibold shadow-2xl flex items-center gap-2'
            : 'px-4 py-3 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-semibold shadow-2xl flex items-center gap-2';
        el.classList.remove('translate-y-24', 'opacity-0', 'pointer-events-none');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.classList.add('translate-y-24', 'opacity-0', 'pointer-events-none');
        }, 2800);
    }

    function updateDocumentTitle() {
        const site = state.settings.siteName || 'VitrinTR';
        if (state.activeStoreId) {
            const st = state.stores.find(s => s.id === state.activeStoreId);
            if (st) {
                document.title = `${st.name} — ${site}`;
                return;
            }
        }
        if (state.activeCat && state.activeCat !== 'all') {
            const c = state.categories.find(x => x.id === state.activeCat);
            if (c) {
                document.title = `${state.lang === 'tr' ? c.tr : c.en} — ${site}`;
                return;
            }
        }
        document.title = state.lang === 'tr'
            ? `${site} — Türkiye Alışveriş ve Mağaza Rehberi`
            : `${site} — Turkey Online Shopping & Store Directory`;
    }

    function setHashSilently(hash) {
        state._suppressHashEvent = true;
        try {
            if (hash) {
                if (window.location.hash !== hash) window.history.pushState(null, '', hash);
            } else if (window.location.hash) {
                window.history.pushState(null, '', window.location.pathname + window.location.search);
            }
        } catch {
            if (hash) window.location.hash = hash;
        }
        setTimeout(() => { state._suppressHashEvent = false; }, 0);
    }

    function handleHashRoute() {
        if (state._suppressHashEvent) return;
        const raw = decodeURIComponent(window.location.hash || '').replace(/^#/, '');
        if (raw.startsWith('magaza/')) {
            const id = raw.slice('magaza/'.length).trim();
            const exists = state.stores.find(s => s.id === id && s.active !== false);
            if (exists) {
                openStoreModal(id, false);
                return;
            }
        }
        const modal = document.getElementById('storeModal');
        if (modal && !modal.classList.contains('hidden')) {
            closeStoreModal(false);
        }
        if (raw.startsWith('ara/')) {
            const q = raw.slice('ara/'.length).trim();
            if (q) {
                syncSearch(q);
                const sec = document.getElementById('storesSection');
                if (sec) sec.scrollIntoView({ behavior: 'smooth' });
                return;
            }
        }
        if (raw.startsWith('kategori/')) {
            const catId = raw.slice('kategori/'.length).trim();
            const catExists = state.categories.some(c => c.id === catId && c.visible !== false);
            if (catExists) {
                state.activeCat = catId;
                state.visibleLimit = 24;
                renderCategoryGrid();
                renderCategoryPills();
                renderStores();
                updateDocumentTitle();
                const sec = document.getElementById('storesSection');
                if (sec) sec.scrollIntoView({ behavior: 'smooth' });
                return;
            }
        } else if (raw === 'firsatlar') {
            const sec = document.getElementById('dealsSection');
            if (sec) sec.scrollIntoView({ behavior: 'smooth' });
        } else if (!raw || raw === 'top') {
            if (state.activeCat !== 'all') {
                state.activeCat = 'all';
                renderCategoryGrid();
                renderCategoryPills();
                renderStores();
            }
            updateDocumentTitle();
        }
    }

    // ------------------------------------------------------------
    // 8. TRANSLATIONS, SITE SETTINGS & HEADER STATE
    // ------------------------------------------------------------
    function applyTranslations() {
        document.documentElement.lang = state.lang;
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (key) el.textContent = t(key);
        });
        const heroInput = document.getElementById('heroSearch');
        const headerInput = document.getElementById('headerSearch');
        if (heroInput) heroInput.placeholder = t('search_placeholder');
        if (headerInput) headerInput.placeholder = t('header_search_ph');

        const isTR = state.lang === 'tr';
        const trBtn = document.getElementById('langBtnTR');
        const enBtn = document.getElementById('langBtnEN');
        if (trBtn && enBtn) {
            trBtn.className = isTR
                ? 'px-2 py-1 rounded-lg bg-white dark:bg-[#0D1117] text-gray-900 dark:text-white shadow-sm transition-colors'
                : 'px-2 py-1 rounded-lg v-muted hover:text-gray-900 dark:hover:text-white transition-colors';
            enBtn.className = !isTR
                ? 'px-2 py-1 rounded-lg bg-white dark:bg-[#0D1117] text-gray-900 dark:text-white shadow-sm transition-colors'
                : 'px-2 py-1 rounded-lg v-muted hover:text-gray-900 dark:hover:text-white transition-colors';
        }

        const chipsWrap = document.getElementById('quickChipsContainer');
        if (chipsWrap) {
            chipsWrap.innerHTML = (t('quick_chips') || []).map(ch => `
                <button type="button" data-action="quick-search" data-value="${escapeHtml(ch)}" class="px-3 py-1 rounded-full v-elev hover:border-brand border v-border text-xs font-medium v-sub hover:v-text transition-colors">${escapeHtml(ch)}</button>
            `).join('');
        }
        updateDocumentTitle();
    }

    function applySiteSettings() {
        const s = state.settings;
        const root = document.documentElement;
        const col = safeHexColor(s.accentColor, '#E63946');
        root.style.setProperty('--brand', col);
        root.style.setProperty('--brand-hover', col);
        root.style.setProperty('--brand-soft', `color-mix(in srgb, ${col} ${root.classList.contains('dark') ? '18%' : '11%'}, transparent)`);
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) metaTheme.setAttribute('content', col);

        const siteName = s.siteName || 'VitrinTR';
        ['headerSiteName', 'footerSiteName', 'footerCopyName'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.textContent = siteName;
        });

        const email = s.contactEmail || 'vitrin.tr72@gmail.com';
        ['footerEmailLink', 'modalEmailLink'].forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.textContent = email; el.href = 'mailto:' + email; }
        });

        const annBar = document.getElementById('announcementBar');
        const annText = document.getElementById('announcementText');
        if (annBar && annText) {
            annBar.classList.toggle('hidden', !s.showAnnouncement);
            annText.textContent = state.lang === 'tr' ? (s.announcementTr || '') : (s.announcementEn || '');
        }

        const hTitle = document.getElementById('heroTitleEl');
        const hSub = document.getElementById('heroSubEl');
        if (hTitle) hTitle.textContent = state.lang === 'tr' ? s.heroTitleTr : s.heroTitleEn;
        if (hSub) hSub.textContent = state.lang === 'tr' ? s.heroSubTr : s.heroSubEn;

        const hintBox = document.getElementById('adminHintBox');
        if (hintBox) {
            hintBox.classList.toggle('hidden', s.showAdminHint === false);
        }

        const maint = document.getElementById('maintenanceOverlay');
        if (maint) {
            const showMaint = !!s.maintenanceMode && !isAdmin();
            maint.classList.toggle('hidden', !showMaint);
            maint.classList.toggle('flex', showMaint);
        }

        const activeStoresCount = state.stores.filter(x => x.active !== false).length;
        const visCatsCount = state.categories.filter(x => x.visible !== false).length;
        const badge = document.getElementById('heroStatsBadge');
        if (badge) {
            badge.textContent = state.lang === 'tr'
                ? `${activeStoresCount} Doğrulanmış Mağaza · ${visCatsCount} Kategori`
                : `${activeStoresCount} Verified Stores · ${visCatsCount} Categories`;
        }
        updateDocumentTitle();
    }

    function setLang(lang) {
        state.lang = lang === 'en' ? 'en' : 'tr';
        saveLS('lang', state.lang);
        applyTranslations();
        applySiteSettings();
        renderAll();
        syncJsonLd();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
        if (!document.getElementById('adminOverlay').classList.contains('hidden') && window.VitrinAdmin) {
            window.VitrinAdmin.renderAdminPanel();
        }
    }

    function renderHeaderUser() {
        const u = getUser();
        const guest = document.getElementById('guestControls');
        const member = document.getElementById('memberControls');
        const hAdmin = document.getElementById('headerAdminBtn');
        const ddAdmin = document.getElementById('ddAdminBtn');

        if (!u) {
            guest.classList.remove('hidden');
            member.classList.add('hidden');
            hAdmin.classList.add('hidden');
            hAdmin.classList.remove('inline-flex');
        } else {
            guest.classList.add('hidden');
            member.classList.remove('hidden');
            const initials = ((u.first[0] || 'V') + (u.last[0] || 'T')).toUpperCase();
            document.getElementById('userAvatarBadge').textContent = initials;
            document.getElementById('userNameLabel').textContent = u.first;
            document.getElementById('ddFullName').textContent = `${u.first} ${u.last}`;
            document.getElementById('ddEmail').textContent = u.email;
            const admin = u.role === 'admin';
            hAdmin.classList.toggle('hidden', !admin);
            hAdmin.classList.toggle('inline-flex', admin);
            ddAdmin.classList.toggle('hidden', !admin);
        }
    }

    // ------------------------------------------------------------
    // 9. CORE RENDERERS (RECENT, DEALS + VOTING, CATEGORIES, BRAND CARDS)
    // ------------------------------------------------------------
    function renderRecentlyViewed() {
        const sec = document.getElementById('recentlyViewedSection');
        const listEl = document.getElementById('recentlyViewedList');
        if (!sec || !listEl) return;
        const items = state.recentlyViewed
            .map(id => state.stores.find(s => s.id === id && s.active !== false))
            .filter(Boolean);
        if (!items.length) {
            sec.classList.add('hidden');
            return;
        }
        sec.classList.remove('hidden');
        listEl.innerHTML = items.map(s => {
            const st = getStoreStats(s.id);
            const brand = safeHexColor(s.brandColor);
            return `
                <button type="button" data-action="open-store" data-id="${escapeHtml(s.id)}" style="--store-brand:${brand}" class="shrink-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl v-card border v-border hover:border-brand transition-colors text-left min-w-[190px] max-w-[230px]">
                    ${renderStoreLogo(s, 'sm', false)}
                    <div class="min-w-0 flex-1">
                        <div class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</div>
                        <div class="text-[11px] v-muted flex items-center gap-1 mt-0.5">
                            <span class="text-amber-500 font-bold">★ ${st.avg}</span>
                            <span>·</span>
                            <span class="truncate">${escapeHtml(s.delivery[state.lang])}</span>
                        </div>
                    </div>
                </button>
            `;
        }).join('');
        verifyLogosIn(listEl);
    }

    function renderCouponVoteRow(d) {
        const worked = Number(d.workedCount || 0);
        const failed = Number(d.failedCount || 0);
        const total = worked + failed;
        const pct = total > 0 ? Math.round((worked / total) * 100) : null;
        const voterKey = (state.currentUserId || 'guest') + '_' + d.id;
        const userVote = state.couponVotes[voterKey] || null;
        const rateCls = pct === null
            ? 'v-muted'
            : (pct >= 75 ? 'text-emerald-600 dark:text-emerald-400' : (pct >= 45 ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'));

        return `
            <div class="space-y-1.5">
                <div class="flex items-center justify-between gap-2 text-[11px]">
                    <span class="font-semibold ${rateCls}">
                        ${pct !== null ? `✓ %${pct} ${t('deals_success_rate')} · ${total} ${t('deals_votes_unit')}` : (state.lang === 'tr' ? 'Henüz oylanmadı' : 'No votes yet')}
                    </span>
                </div>
                <div class="grid grid-cols-2 gap-1.5">
                    <button type="button" data-action="vote-coupon" data-id="${escapeHtml(d.id)}" data-vote="worked"
                        class="px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors ${userVote === 'worked' ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'v-border v-elev v-sub hover:border-emerald-400'}">
                        <span>👍</span>
                        <span>${t('deals_worked')}</span>
                        <span class="opacity-80">(${worked})</span>
                    </button>
                    <button type="button" data-action="vote-coupon" data-id="${escapeHtml(d.id)}" data-vote="failed"
                        class="px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors ${userVote === 'failed' ? 'border-red-500 bg-red-50 dark:bg-red-500/20 text-red-700 dark:text-red-300' : 'v-border v-elev v-sub hover:border-red-400'}">
                        <span>👎</span>
                        <span>${t('deals_failed')}</span>
                        <span class="opacity-80">(${failed})</span>
                    </button>
                </div>
            </div>
        `;
    }

    function voteCoupon(dealId, voteType) {
        const d = state.deals.find(x => x.id === dealId);
        if (!d) return;
        const voterKey = (state.currentUserId || 'guest') + '_' + dealId;
        const prev = state.couponVotes[voterKey] || null;

        if (prev === voteType) {
            delete state.couponVotes[voterKey];
            if (voteType === 'worked') d.workedCount = Math.max(0, (d.workedCount || 0) - 1);
            else d.failedCount = Math.max(0, (d.failedCount || 0) - 1);
        } else {
            if (prev === 'worked') d.workedCount = Math.max(0, (d.workedCount || 0) - 1);
            if (prev === 'failed') d.failedCount = Math.max(0, (d.failedCount || 0) - 1);
            state.couponVotes[voterKey] = voteType;
            if (voteType === 'worked') d.workedCount = (d.workedCount || 0) + 1;
            else d.failedCount = (d.failedCount || 0) + 1;
        }

        saveLS('couponVotes', state.couponVotes);
        saveLS('deals', state.deals);
        renderDealsSection();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
        showToast(t('toast_coupon_voted'));
    }

    function renderDealsSection() {
        const grid = document.getElementById('dealsGrid');
        const btn = document.getElementById('toggleAllDealsBtn');
        const expBtn = document.getElementById('toggleExpiredDealsBtn');
        const sec = document.getElementById('dealsSection');
        if (!grid || !sec) return;

        const enabledDeals = state.deals.filter(d => d.active !== false);
        if (!enabledDeals.length) {
            sec.classList.add('hidden');
            return;
        }
        sec.classList.remove('hidden');

        const expiredDeals = enabledDeals.filter(d => isDealExpired(d));
        const liveDeals = enabledDeals.filter(d => !isDealExpired(d));
        const visiblePool = state.showExpiredDeals ? [...liveDeals, ...expiredDeals] : liveDeals;

        if (expBtn) {
            if (expiredDeals.length > 0) {
                expBtn.classList.remove('hidden');
                expBtn.textContent = state.showExpiredDeals
                    ? t('deals_hide_expired')
                    : `${t('deals_show_expired')} (${expiredDeals.length})`;
            } else {
                expBtn.classList.add('hidden');
            }
        }

        const shown = state.dealsExpanded ? visiblePool : visiblePool.slice(0, 4);
        if (btn) {
            btn.classList.toggle('hidden', visiblePool.length <= 4);
            btn.textContent = state.dealsExpanded ? t('deals_show_less') : `${t('deals_show_all')} (${visiblePool.length})`;
        }

        grid.innerHTML = shown.map(d => {
            const st = state.stores.find(s => s.id === d.storeId);
            const stName = st ? st.name : (d.storeId || 'VitrinTR');
            const brand = safeHexColor(st ? st.brandColor : '#E63946');
            const safeLink = safeHttpsUrl(d.url || (st ? st.url : '')) || '#';
            const expired = isDealExpired(d);
            const initials = stName.slice(0, 2).toUpperCase();

            return `
                <article style="--store-brand:${brand}" class="min-w-0 max-w-full v-card border v-border rounded-2xl overflow-hidden flex flex-col justify-between transition-colors ${expired ? 'deal-card-expired border-red-200 dark:border-red-500/30' : 'hover:border-brand/60'}">
                    <div class="store-card-accent"></div>
                    <div class="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div class="space-y-2.5">
                            <div class="flex items-center justify-between gap-2">
                                <button type="button" data-action="open-store" data-id="${escapeHtml(d.storeId || '')}" class="flex items-center gap-2 min-w-0 text-left hover:opacity-85">
                                    ${st ? renderStoreLogo(st, 'sm', false) : renderStoreLogo({ name: stName, brandColor: '#E63946', domain: '' }, 'sm', false)}
                                    <span class="text-xs font-bold v-text truncate">${escapeHtml(stName)}</span>
                                </button>
                                <div class="flex items-center gap-1 shrink-0">
                                    ${expired ? `<span class="px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300 text-[10px] font-extrabold">${t('deals_expired_badge')}</span>` : `<span class="px-2.5 py-1 rounded-full bg-brand-soft text-brand text-[11px] font-extrabold">${escapeHtml(d.discount)}</span>`}
                                </div>
                            </div>
                            <div>
                                <h3 class="text-sm font-bold v-text leading-snug">${escapeHtml(d.title[state.lang] || d.title.tr)}</h3>
                                <p class="text-xs v-muted mt-1 leading-relaxed line-clamp-2">${escapeHtml(d.desc[state.lang] || d.desc.tr)}</p>
                            </div>
                        </div>

                        <div class="space-y-2.5 pt-2.5 border-t v-border">
                            ${d.code ? `
                                <button type="button" data-action="copy-coupon" data-code="${escapeHtml(d.code)}" ${expired ? 'disabled' : ''} class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed ${expired ? 'border-gray-300 dark:border-gray-700 v-elev opacity-60 cursor-not-allowed' : 'border-brand/50 bg-brand-soft hover:opacity-90'} transition-opacity">
                                    <span class="font-mono text-xs font-extrabold tracking-wider ${expired ? 'v-muted line-through' : 'text-brand'}">${escapeHtml(d.code)}</span>
                                    <span class="text-[11px] font-semibold v-text inline-flex items-center gap-1"><i data-lucide="copy" class="w-3 h-3"></i>${t('btn_copy')}</span>
                                </button>
                            ` : ''}

                            ${renderCouponVoteRow(d)}

                            <div class="flex items-center justify-between gap-2 text-[11px] pt-1">
                                <span class="${expired ? 'text-red-500 font-semibold' : 'v-muted'}">${t('deals_expires')}: <strong class="${expired ? 'text-red-600 dark:text-red-400' : 'v-sub'}">${escapeHtml(d.expires || '-')}</strong></span>
                                <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(d.storeId || '')}" data-cat="${st ? escapeHtml(st.category) : ''}" class="font-bold text-brand hover:underline">${t('visit_store')}</a>
                            </div>
                        </div>
                    </div>
                </article>
            `;
        }).join('');
        verifyLogosIn(grid);
    }

    function renderCategoryGrid() {
        const grid = document.getElementById('categoryGrid');
        if (!grid) return;
        const visibleCats = state.categories.filter(c => c.visible !== false);
        grid.innerHTML = visibleCats.map(c => {
            const count = state.stores.filter(s => s.active !== false && s.category === c.id).length;
            const active = state.activeCat === c.id;
            const name = state.lang === 'tr' ? c.tr : c.en;
            return `
                <button type="button" data-action="select-category" data-id="${escapeHtml(c.id)}" data-scroll="true" class="cat-card min-w-0 max-w-full group relative h-28 sm:h-36 rounded-2xl overflow-hidden text-left border-2 ${active ? 'border-brand shadow-lg ring-2 ring-red-500/20' : 'border-transparent'} bg-gray-900">
                    <img src="${c.photo}" alt="${escapeHtml(name)}" loading="lazy" data-fallback="svg" data-fallback-label="${escapeHtml(name)}" class="absolute inset-0 w-full h-full object-cover opacity-80">
                    <div class="absolute inset-0 bg-gradient-to-t from-gray-950/90 via-gray-950/40 to-transparent"></div>
                    <div class="relative z-10 h-full p-3.5 sm:p-4 flex flex-col justify-end">
                        <span class="text-xs sm:text-sm font-extrabold text-white leading-tight drop-shadow">${escapeHtml(name)}</span>
                        <span class="text-[11px] font-medium text-gray-200 mt-0.5">${count} ${t('stores_unit')}</span>
                    </div>
                    ${active ? '<span class="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-brand-static ring-4 ring-white/30"></span>' : ''}
                </button>
            `;
        }).join('');
    }

    function renderCategoryPills() {
        const bar = document.getElementById('catPillBar');
        if (!bar) return;
        const visibleCats = state.categories.filter(c => c.visible !== false);
        const allActive = state.activeCat === 'all';
        let html = `
            <button type="button" data-action="select-category" data-id="all" data-scroll="false" class="px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${allActive ? 'bg-brand-static text-white shadow-sm' : 'v-card border v-border v-sub hover:border-brand'}">
                ${t('all_stores')}
            </button>
        `;
        html += visibleCats.map(c => {
            const act = state.activeCat === c.id;
            const name = state.lang === 'tr' ? c.tr : c.en;
            return `
                <button type="button" data-action="select-category" data-id="${escapeHtml(c.id)}" data-scroll="false" class="px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${act ? 'bg-brand-static text-white shadow-sm' : 'v-card border v-border v-sub hover:border-brand'}">
                    ${escapeHtml(name)}
                </button>
            `;
        }).join('');
        bar.innerHTML = html;
    }

    function renderDirectSearchBar() {
        const bar = document.getElementById('directSearchBar');
        const label = document.getElementById('directSearchLabel');
        const links = document.getElementById('directSearchLinks');
        const cmpLinks = document.getElementById('priceCompareLinks');
        if (!bar || !label || !links || !cmpLinks) return;

        const q = state.query.trim();
        if (q.length < 2) {
            bar.classList.add('hidden');
            return;
        }

        let pool = state.stores.filter(s => s.active !== false && s.searchUrl && s.searchUrl.includes('{q}'));
        if (state.activeCat !== 'all') {
            const catPool = pool.filter(s => s.category === state.activeCat);
            if (catPool.length >= 2) pool = catPool;
        } else {
            const matched = pool
                .map(s => ({ s, m: fuzzyMatchScore(`${s.name} ${(s.tags || []).join(' ')} ${s.desc.tr} ${s.desc.en}`, q) }))
                .filter(x => x.m.score > 0)
                .sort((a, b) => b.m.score - a.m.score)
                .map(x => x.s);
            const marketplaces = pool.filter(s => ['trendyol', 'hepsiburada', 'amazon-tr', 'n11'].includes(s.id));
            const combined = [...marketplaces, ...matched];
            const seen = new Set();
            pool = combined.filter(s => { if (seen.has(s.id)) return false; seen.add(s.id); return true; });
        }

        const top = pool.slice(0, 6);
        bar.classList.remove('hidden');
        label.innerHTML = `<span class="text-brand">"${escapeHtml(q)}"</span> ${t('direct_search_prefix')}`;

        links.innerHTML = top.map(s => {
            const href = safeHttpsUrl(s.searchUrl.replace('{q}', encodeURIComponent(q))) || safeHttpsUrl(s.url) || '#';
            return `
                <a href="${href}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl v-card border v-border hover:border-brand text-xs font-semibold v-text transition-colors">
                    <img src="${s.logoUrl || faviconUrl(s.domain)}" loading="lazy" decoding="async" data-fallback="hide" alt="" class="w-4 h-4 rounded-sm object-contain">
                    <span>${escapeHtml(s.name)} ↗</span>
                </a>
            `;
        }).join('');

        cmpLinks.innerHTML = D.PRICE_COMPARE_ENGINES.map(eng => {
            const href = safeHttpsUrl(eng.searchUrl.replace('{q}', encodeURIComponent(q))) || '#';
            return `
                <a href="${href}" target="_blank" rel="noopener noreferrer" style="--engine-color:${safeHexColor(eng.color)}" data-action="track-search-click" class="compare-engine-pill inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold">
                    <span class="w-2 h-2 rounded-full shrink-0" style="background:${safeHexColor(eng.color)}"></span>
                    <span>${escapeHtml(eng.name)}</span>
                    <span class="opacity-70">↗</span>
                </a>
            `;
        }).join('');
    }

    function matchesDeliveryFilter(store, mode) {
        if (mode === 'all') return true;
        const d = trLower((store.delivery && store.delivery.tr) || '');
        if (mode === 'same-day') return d.includes('aynı gün');
        if (mode === 'fast') return d.includes('aynı gün') || d.includes('1-2') || d.includes('1 gün');
        return true;
    }

    function matchesReturnsFilter(store, mode) {
        if (mode === 'all') return true;
        const r = String((store.returns && store.returns.tr) || '');
        const m = r.match(/(\d+)/);
        const days = m ? parseInt(m[1], 10) : 0;
        if (mode === '30') return days >= 30;
        if (mode === '14') return days >= 14;
        return true;
    }

    function matchesFreeShippingFilter(store, mode) {
        if (mode === 'all') return true;
        const amt = store.freeShippingLimit ? Number(store.freeShippingLimit.amount) : 99999;
        if (mode === 'always') return amt === 0;
        if (mode === 'lte500') return amt <= 500;
        return true;
    }

    function getFilteredStores() {
        const q = state.query.trim();
        const u = getUser();
        const favSet = new Set(u ? (u.favorites || []) : []);
        const sortBy = document.getElementById('sortSelect') ? document.getElementById('sortSelect').value : 'popular';
        const scoreMap = new Map();
        let usedFuzzy = false;

        let list = state.stores.filter(s => {
            if (s.active === false) return false;
            if (state.activeCat !== 'all' && s.category !== state.activeCat) return false;
            if (state.favOnly && !favSet.has(s.id)) return false;

            const stats = getStoreStats(s.id);
            if (state.filters.minVitrin > 0 && stats.numericAvg < state.filters.minVitrin) return false;
            if (state.filters.minSv > 0 && Number(s.sikayetvarScore || 0) < state.filters.minSv) return false;
            if (!matchesDeliveryFilter(s, state.filters.delivery)) return false;
            if (!matchesReturnsFilter(s, state.filters.returns)) return false;
            if (state.filters.payment !== 'all' && !(s.paymentMethods || []).includes(state.filters.payment)) return false;
            if (!matchesFreeShippingFilter(s, state.filters.freeShipping)) return false;
            if (state.filters.hasActiveCoupon && getActiveStoreDeals(s.id).length === 0) return false;
            if (state.filters.featuredOnly && !s.featured) return false;
            if (state.filters.verifiedOnly && !s.verified) return false;

            if (q) {
                const catObj = state.categories.find(c => c.id === s.category);
                const nameMatch = fuzzyMatchScore(`${s.name} ${s.domain}`, q);
                const bodyBlob = [
                    s.desc.tr, s.desc.en,
                    (s.tags || []).join(' '),
                    catObj ? `${catObj.tr} ${catObj.en} ${catObj.kw || ''}` : ''
                ].join(' ');
                const bodyMatch = fuzzyMatchScore(bodyBlob, q);
                const bestScore = Math.max(nameMatch.score * 1.25, bodyMatch.score);
                if (bestScore <= 0) return false;
                if ((nameMatch.score > 0 ? nameMatch.fuzzy : bodyMatch.fuzzy) && nameMatch.score < 100 && bodyMatch.score < 100) {
                    usedFuzzy = true;
                }
                scoreMap.set(s.id, bestScore);
            }
            return true;
        });

        state._lastSearchUsedFuzzy = Boolean(q && usedFuzzy);

        list.sort((a, b) => {
            const sa = getStoreStats(a.id);
            const sb = getStoreStats(b.id);
            if (sortBy === 'rating') return sb.numericAvg - sa.numericAvg;
            if (sortBy === 'sikayetvar') return (b.sikayetvarScore || 0) - (a.sikayetvarScore || 0);
            if (sortBy === 'reviews') return sb.count - sa.count || sb.numericAvg - sa.numericAvg;
            if (sortBy === 'az') return a.name.localeCompare(b.name, 'tr');

            const qa = q ? (scoreMap.get(a.id) || 0) * 1.4 : 0;
            const qb = q ? (scoreMap.get(b.id) || 0) * 1.4 : 0;
            const ca = qa + (a.featured ? 45 : 0) + sa.numericAvg * 10 + (state.analytics.storeClicks[a.id] || 0) * 0.05;
            const cb = qb + (b.featured ? 45 : 0) + sb.numericAvg * 10 + (state.analytics.storeClicks[b.id] || 0) * 0.05;
            return cb - ca;
        });

        return list;
    }

    function renderActiveFilterChips() {
        const wrap = document.getElementById('activeFilterChips');
        const badge = document.getElementById('advFilterCountBadge');
        const toggleBtn = document.getElementById('advFilterToggleBtn');
        const couponBtn = document.getElementById('couponQuickBtn');
        if (!wrap) return;

        const chips = [];
        let advCount = 0;

        if (state.activeCat !== 'all') {
            const c = state.categories.find(x => x.id === state.activeCat);
            if (c) chips.push({ label: state.lang === 'tr' ? c.tr : c.en, action: 'select-category', id: 'all' });
        }
        if (state.query.trim()) {
            chips.push({ label: `"${state.query.trim()}"`, action: 'clear-search' });
        }
        if (state.favOnly) {
            chips.push({ label: t('filter_favs'), action: 'toggle-fav-filter' });
        }
        if (state.filters.minVitrin > 0) {
            advCount++;
            chips.push({ label: `VitrinTR ${state.filters.minVitrin}+ ★`, action: 'clear-filter', key: 'minVitrin', val: '0' });
        }
        if (state.filters.minSv > 0) {
            advCount++;
            chips.push({ label: `Şikayetvar ${state.filters.minSv}+`, action: 'clear-filter', key: 'minSv', val: '0' });
        }
        if (state.filters.delivery !== 'all') {
            advCount++;
            chips.push({ label: state.filters.delivery === 'same-day' ? t('f_del_sameday') : t('f_del_fast'), action: 'clear-filter', key: 'delivery', val: 'all' });
        }
        if (state.filters.returns !== 'all') {
            advCount++;
            chips.push({ label: state.filters.returns === '30' ? t('f_ret_30') : t('f_ret_14'), action: 'clear-filter', key: 'returns', val: 'all' });
        }
        if (state.filters.payment !== 'all') {
            advCount++;
            chips.push({ label: formatPaymentMethod(state.filters.payment), action: 'clear-filter', key: 'payment', val: 'all' });
        }
        if (state.filters.freeShipping !== 'all') {
            advCount++;
            chips.push({ label: state.filters.freeShipping === 'always' ? t('f_ship_always') : t('f_ship_500'), action: 'clear-filter', key: 'freeShipping', val: 'all' });
        }
        if (state.filters.hasActiveCoupon) {
            advCount++;
            chips.push({ label: t('f_active_coupon'), action: 'clear-filter', key: 'hasActiveCoupon', val: 'false' });
        }
        if (state.filters.featuredOnly) {
            advCount++;
            chips.push({ label: t('f_featured_only'), action: 'clear-filter', key: 'featuredOnly', val: 'false' });
        }
        if (state.filters.verifiedOnly) {
            advCount++;
            chips.push({ label: t('f_verified_only'), action: 'clear-filter', key: 'verifiedOnly', val: 'false' });
        }

        if (badge && toggleBtn) {
            badge.textContent = advCount;
            badge.classList.toggle('hidden', advCount === 0);
            toggleBtn.classList.toggle('border-brand', advCount > 0);
            toggleBtn.classList.toggle('text-brand', advCount > 0);
        }

        if (couponBtn) {
            couponBtn.className = state.filters.hasActiveCoupon
                ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-brand bg-brand-soft text-xs font-semibold text-brand transition-colors'
                : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border v-border v-card hover:opacity-90 text-xs font-semibold v-sub transition-colors';
        }

        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
        const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
        setVal('fMinVitrin', state.filters.minVitrin);
        setVal('fMinSv', state.filters.minSv);
        setVal('fDelivery', state.filters.delivery);
        setVal('fReturns', state.filters.returns);
        setVal('fPayment', state.filters.payment);
        setVal('fFreeShip', state.filters.freeShipping);
        setChk('fActiveCoupon', state.filters.hasActiveCoupon);
        setChk('fFeatured', state.filters.featuredOnly);
        setChk('fVerified', state.filters.verifiedOnly);

        if (!chips.length) {
            wrap.classList.add('hidden');
            wrap.classList.remove('flex');
            wrap.innerHTML = '';
            return;
        }
        wrap.classList.remove('hidden');
        wrap.classList.add('flex');
        wrap.innerHTML = chips.map(ch => `
            <button type="button" data-action="${ch.action}" ${ch.id ? `data-id="${escapeHtml(ch.id)}"` : ''} ${ch.key ? `data-key="${escapeHtml(ch.key)}" data-value="${escapeHtml(ch.val)}"` : ''} class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-soft text-brand text-xs font-semibold hover:opacity-80 transition-opacity">
                <span>${escapeHtml(ch.label)}</span>
                <span aria-hidden="true" class="font-bold">×</span>
            </button>
        `).join('') + `
            <button type="button" data-action="reset-filters" class="text-xs font-semibold v-muted hover:text-brand underline ml-1">${t('btn_reset')}</button>
        `;
    }

    function renderStores() {
        const grid = document.getElementById('storesGrid');
        const empty = document.getElementById('emptyState');
        const loadWrap = document.getElementById('loadMoreWrap');
        const loadLabel = document.getElementById('loadMoreLabel');
        const heading = document.getElementById('storesHeading');
        const countPill = document.getElementById('storesCountPill');
        const fuzzyBadge = document.getElementById('fuzzyNoticeBadge');
        const resetCatBtn = document.getElementById('resetCatBtn');
        const favBtn = document.getElementById('favFilterBtn');

        const catObj = state.categories.find(c => c.id === state.activeCat);
        if (heading) heading.textContent = catObj ? (state.lang === 'tr' ? catObj.tr : catObj.en) : t('all_stores');
        if (resetCatBtn) resetCatBtn.classList.toggle('hidden', state.activeCat === 'all');
        if (favBtn) {
            favBtn.className = state.favOnly
                ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-brand bg-brand-soft text-xs font-semibold text-brand transition-colors'
                : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border v-border v-card hover:opacity-90 text-xs font-semibold v-sub transition-colors';
        }

        renderActiveFilterChips();

        const list = getFilteredStores();
        if (countPill) countPill.textContent = list.length;
        if (fuzzyBadge) {
            fuzzyBadge.textContent = t('fuzzy_badge');
            fuzzyBadge.classList.toggle('hidden', !state._lastSearchUsedFuzzy || list.length === 0);
        }

        if (!list.length) {
            grid.innerHTML = '';
            empty.classList.remove('hidden');
            loadWrap.classList.add('hidden');
            if (window.lucide) lucide.createIcons();
            return;
        }
        empty.classList.add('hidden');

        const u = getUser();
        const favSet = new Set(u ? (u.favorites || []) : []);
        const cmpSet = new Set(state.compareIds);
        const visibleList = list.slice(0, state.visibleLimit);
        const remaining = list.length - visibleList.length;

        if (remaining > 0) {
            loadWrap.classList.remove('hidden');
            loadLabel.textContent = `${t('load_more')} (+${Math.min(24, remaining)} / ${remaining})`;
        } else {
            loadWrap.classList.add('hidden');
        }

        grid.innerHTML = visibleList.map(s => {
            const stats = getStoreStats(s.id);
            const isFav = favSet.has(s.id);
            const isCmp = cmpSet.has(s.id);
            const c = state.categories.find(x => x.id === s.category);
            const cName = c ? (state.lang === 'tr' ? c.tr : c.en) : '';
            const safeLink = safeHttpsUrl(s.url) || '#';
            const brand = safeHexColor(s.brandColor);
            const pool = (D.PHOTO_POOLS && D.PHOTO_POOLS[s.category]) || [];
            const coverPhoto = safeHttpsUrl(s.photo) || pool[0] || fallbackImg(s.name);
            const activeCoupons = getActiveStoreDeals(s.id);
            const freeShipText = s.freeShippingLimit ? (s.freeShippingLimit[state.lang] || s.freeShippingLimit.tr) : '';
            const highlightedPays = (s.paymentMethods || []).filter(p => p !== 'card').slice(0, 3);

            return `
                <article style="--store-brand:${brand}" class="store-card min-w-0 max-w-full rounded-2xl border overflow-hidden flex flex-col">
                    <!-- Rectangular Cover Photo (h-32) with Dark Gradient & Subtle Brand Color Accent -->
                    <div class="store-card-cover relative h-32 w-full max-w-full overflow-hidden cursor-pointer" data-action="open-store" data-id="${escapeHtml(s.id)}">
                        <img src="${escapeHtml(coverPhoto)}"
                             alt="${escapeHtml(s.name)}"
                             loading="lazy"
                             decoding="async"
                             data-fallback="svg"
                             data-fallback-label="${escapeHtml(s.name)}"
                             data-brand-color="${brand}"
                             class="store-cover-img w-full h-full object-cover opacity-85">
                        <div class="store-cover-overlay absolute inset-0"></div>
                        <div class="store-cover-brand-line absolute inset-x-0 bottom-0 z-20"></div>

                        <!-- Top Badges & Compare/Favorite Controls -->
                        <div class="absolute top-2.5 left-2.5 right-2.5 z-10 min-w-0 flex items-start justify-between gap-2">
                            <div class="min-w-0 flex items-center gap-1 flex-wrap">
                                ${s.featured ? `<span class="px-2 py-0.5 rounded-full bg-amber-400 text-gray-950 text-[10px] font-extrabold shadow-sm">★ ${t('featured_badge')}</span>` : ''}
                                ${s.verified ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-500/90 text-white text-[10px] font-bold backdrop-blur-sm" title="${t('verified_badge')}">✓</span>` : ''}
                                ${activeCoupons.length ? `<span class="px-2 py-0.5 rounded-full bg-brand-static text-white text-[10px] font-extrabold shadow-sm inline-flex items-center gap-1"><i data-lucide="ticket-percent" class="w-3 h-3"></i>${activeCoupons.length} ${t('active_coupon_badge')}</span>` : ''}
                            </div>
                            <div class="flex items-center gap-1 shrink-0">
                                <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" title="${t('compare_btn')}" aria-label="${t('compare_btn')}" class="w-7 h-7 rounded-lg backdrop-blur-md flex items-center justify-center transition-colors ${isCmp ? 'bg-brand-static text-white' : 'bg-gray-950/55 hover:bg-gray-950/80 text-white'}">
                                    <i data-lucide="scale" class="w-3.5 h-3.5"></i>
                                </button>
                                <button type="button" data-action="toggle-favorite" data-id="${escapeHtml(s.id)}" title="${isFav ? t('in_favs') : t('add_to_fav')}" aria-label="${t('add_to_fav')}" class="w-7 h-7 rounded-lg backdrop-blur-md flex items-center justify-center transition-colors ${isFav ? 'bg-red-500 text-white' : 'bg-gray-950/55 hover:bg-gray-950/80 text-white'}">
                                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                                </button>
                            </div>
                        </div>

                        <!-- Bottom Overlay: Crisp Logo/Monogram + Store Name + Category -->
                        <div class="absolute bottom-2.5 left-3 right-3 z-10 min-w-0 flex items-center gap-2.5">
                            ${renderStoreLogo(s, 'md', true)}
                            <div class="min-w-0 flex-1 text-white">
                                <h3 class="text-sm font-extrabold truncate leading-tight drop-shadow-sm">${escapeHtml(s.name)}</h3>
                                <p class="text-[11px] text-gray-200 truncate">${escapeHtml(cName)}</p>
                            </div>
                        </div>
                    </div>

                    <div class="p-3.5 pt-3 min-w-0 flex-1 flex flex-col justify-between gap-3">
                        <div class="min-w-0 space-y-2.5">
                            <div class="min-w-0 flex items-center justify-between gap-2 text-xs">
                                <div class="min-w-0 inline-flex items-center gap-1 font-bold v-text">
                                    <span class="text-amber-400">★</span>
                                    <span>${stats.avg}</span>
                                    <span class="v-muted font-normal text-[11px]">(${stats.count})</span>
                                </div>
                                <span class="px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${getSvColorClass(s.sikayetvarScore)}">
                                    ${t('sikayetvar_short')}: ${Number(s.sikayetvarScore || 3.5).toFixed(1)}
                                </span>
                            </div>

                            <p class="text-xs v-sub leading-relaxed line-clamp-2 break-words">${escapeHtml(s.desc[state.lang])}</p>

                            <div class="min-w-0 flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span class="px-2 py-0.5 rounded-md v-elev v-sub font-medium max-w-full truncate">${escapeHtml(s.delivery[state.lang])}</span>
                                <span class="px-2 py-0.5 rounded-md v-elev v-muted max-w-full truncate">${escapeHtml(s.returns[state.lang])}</span>
                                ${freeShipText ? `<span class="px-2 py-0.5 rounded-md max-w-full truncate ${s.freeShippingLimit && s.freeShippingLimit.amount === 0 ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold' : 'v-elev v-muted'}">🚚 ${escapeHtml(freeShipText)}</span>` : ''}
                            </div>

                            ${highlightedPays.length ? `
                                <div class="min-w-0 flex flex-wrap items-center gap-1 text-[10px]">
                                    ${highlightedPays.map(pm => `<span class="px-1.5 py-0.5 rounded border v-border v-muted font-semibold">${escapeHtml(formatPaymentMethod(pm, true))}</span>`).join('')}
                                </div>
                            ` : ''}
                        </div>

                        <div class="pt-2.5 border-t v-border min-w-0 flex items-center gap-2">
                            <button type="button" data-action="open-store" data-id="${escapeHtml(s.id)}" class="min-w-0 flex-1 py-2 px-3 rounded-xl v-elev hover:opacity-85 text-xs font-semibold v-text truncate transition-opacity">${t('inspect')}</button>
                            <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="min-w-0 flex-1 py-2 px-3 rounded-xl bg-brand text-white text-xs font-semibold text-center truncate transition-colors">${t('visit_store')}</a>
                        </div>
                    </div>
                </article>
            `;
        }).join('');

        verifyLogosIn(grid);
        if (window.lucide) lucide.createIcons();
    }

    function renderAll() {
        renderHeaderUser();
        renderRecentlyViewed();
        renderDealsSection();
        renderCategoryGrid();
        renderCategoryPills();
        renderDirectSearchBar();
        renderStores();
        renderCompareBar();
        if (window.lucide) lucide.createIcons();
    }

    // ------------------------------------------------------------
    // 10. KEYBOARD-NAVIGABLE AUTOCOMPLETE (ArrowUp/ArrowDown/Enter/Esc)
    // ------------------------------------------------------------
    function handleSearchInput(val, source) {
        state.query = val;
        const h1 = document.getElementById('heroSearch');
        const h2 = document.getElementById('headerSearch');
        if (h1 && h1.value !== val) h1.value = val;
        if (h2 && h2.value !== val) h2.value = val;
        const clr = document.getElementById('heroClearBtn');
        if (clr) clr.classList.toggle('hidden', !val.trim());

        renderAutocomplete(source);

        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            state.visibleLimit = 24;
            renderDirectSearchBar();
            renderStores();
        }, 140);
    }

    function openAutocomplete(source) {
        if (state.query.trim().length >= 1) {
            renderAutocomplete(source);
        }
    }

    function closeAllAutocompletes() {
        state.acActiveIndex = -1;
        state.acSource = null;
        ['heroAutocomplete', 'headerAutocomplete'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.classList.add('hidden');
        });
        ['heroSearch', 'headerSearch'].forEach(id => {
            const inp = document.getElementById(id);
            if (inp) {
                inp.setAttribute('aria-expanded', 'false');
                inp.removeAttribute('aria-activedescendant');
            }
        });
    }

    function setAutocompleteActiveIndex(idx) {
        if (!state.acSource) return;
        const panelId = state.acSource === 'header' ? 'headerAutocomplete' : 'heroAutocomplete';
        const inputId = state.acSource === 'header' ? 'headerSearch' : 'heroSearch';
        const panel = document.getElementById(panelId);
        const input = document.getElementById(inputId);
        if (!panel || panel.classList.contains('hidden')) return;

        const items = Array.from(panel.querySelectorAll('.ac-item'));
        if (!items.length) {
            state.acActiveIndex = -1;
            return;
        }
        const wrapped = ((idx % items.length) + items.length) % items.length;
        state.acActiveIndex = wrapped;

        items.forEach((el, i) => {
            const active = i === wrapped;
            el.classList.toggle('ac-item-active', active);
            el.setAttribute('aria-selected', active ? 'true' : 'false');
            if (active) {
                el.scrollIntoView({ block: 'nearest' });
                if (input) input.setAttribute('aria-activedescendant', el.id);
            }
        });
    }

    function handleAutocompleteKeydown(e, source) {
        const panelId = source === 'header' ? 'headerAutocomplete' : 'heroAutocomplete';
        const panel = document.getElementById(panelId);
        const isOpen = panel && !panel.classList.contains('hidden');

        if (e.key === 'ArrowDown') {
            if (!isOpen && state.query.trim().length >= 1) renderAutocomplete(source);
            e.preventDefault();
            setAutocompleteActiveIndex(state.acActiveIndex + 1);
            return true;
        }
        if (e.key === 'ArrowUp') {
            if (!isOpen) return false;
            e.preventDefault();
            setAutocompleteActiveIndex(state.acActiveIndex <= 0 ? -1 : state.acActiveIndex - 1);
            return true;
        }
        if (e.key === 'Enter' && isOpen && state.acActiveIndex >= 0) {
            const items = Array.from(panel.querySelectorAll('.ac-item'));
            const activeItem = items[state.acActiveIndex];
            if (activeItem) {
                e.preventDefault();
                activeItem.click();
                return true;
            }
        }
        if (e.key === 'Escape' && isOpen) {
            e.preventDefault();
            closeAllAutocompletes();
            return true;
        }
        return false;
    }

    function renderAutocomplete(source) {
        const panelId = source === 'header' ? 'headerAutocomplete' : 'heroAutocomplete';
        const otherId = source === 'header' ? 'heroAutocomplete' : 'headerAutocomplete';
        const inputId = source === 'header' ? 'headerSearch' : 'heroSearch';
        const panel = document.getElementById(panelId);
        const other = document.getElementById(otherId);
        const input = document.getElementById(inputId);
        if (other) other.classList.add('hidden');
        if (!panel) return;

        const q = state.query.trim();
        if (q.length < 1) {
            closeAllAutocompletes();
            return;
        }

        const matchedStores = state.stores
            .filter(s => s.active !== false)
            .map(s => ({ s, m: fuzzyMatchScore(`${s.name} ${s.domain} ${(s.tags || []).join(' ')}`, q) }))
            .filter(x => x.m.score > 0)
            .sort((a, b) => b.m.score - a.m.score)
            .slice(0, 5)
            .map(x => x.s);

        const matchedCats = state.categories
            .filter(c => c.visible !== false)
            .map(c => ({ c, m: fuzzyMatchScore(`${c.tr} ${c.en} ${c.kw || ''}`, q) }))
            .filter(x => x.m.score > 0)
            .sort((a, b) => b.m.score - a.m.score)
            .slice(0, 3)
            .map(x => x.c);

        const directTargets = state.stores
            .filter(s => ['trendyol', 'hepsiburada', 'amazon-tr', 'n11'].includes(s.id) && s.active !== false && s.searchUrl && s.searchUrl.includes('{q}'));

        let optIdx = 0;
        let html = '<div class="divide-y v-border">';

        if (matchedStores.length) {
            html += `<div class="p-2.5">
                <div class="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider v-muted">${t('ac_stores')}</div>
                ${matchedStores.map(s => {
                    const st = getStoreStats(s.id);
                    const idAttr = `ac-opt-${source}-${optIdx++}`;
                    const brand = safeHexColor(s.brandColor);
                    return `
                        <button type="button" id="${idAttr}" role="option" aria-selected="false" data-action="ac-open-store" data-id="${escapeHtml(s.id)}" style="--store-brand:${brand}" class="ac-item w-full px-2.5 py-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#1F2630] flex items-center justify-between gap-2.5 text-left">
                            <div class="flex items-center gap-2.5 min-w-0">
                                ${renderStoreLogo(s, 'sm', false)}
                                <div class="min-w-0">
                                    <div class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</div>
                                    <div class="text-[11px] v-muted truncate">${escapeHtml(s.domain)}</div>
                                </div>
                            </div>
                            <span class="text-xs font-bold text-amber-500 shrink-0">★ ${st.avg}</span>
                        </button>
                    `;
                }).join('')}
            </div>`;
        }

        if (matchedCats.length) {
            html += `<div class="p-2.5">
                <div class="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider v-muted">${t('ac_categories')}</div>
                ${matchedCats.map(c => {
                    const cnt = state.stores.filter(s => s.active !== false && s.category === c.id).length;
                    const idAttr = `ac-opt-${source}-${optIdx++}`;
                    return `
                        <button type="button" id="${idAttr}" role="option" aria-selected="false" data-action="ac-select-cat" data-id="${escapeHtml(c.id)}" class="ac-item w-full px-2.5 py-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#1F2630] flex items-center justify-between gap-2 text-left">
                            <span class="text-xs font-semibold v-text">${escapeHtml(state.lang === 'tr' ? c.tr : c.en)}</span>
                            <span class="text-[11px] v-muted">${cnt} ${t('stores_unit')}</span>
                        </button>
                    `;
                }).join('')}
            </div>`;
        }

        html += `<div class="p-2.5">
            <div class="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider v-muted">${matchedStores.length || matchedCats.length ? t('ac_direct') : t('ac_no_match')}</div>
            <div class="flex flex-wrap gap-1.5 px-1.5 pt-0.5">
                ${directTargets.map(s => {
                    const href = safeHttpsUrl(s.searchUrl.replace('{q}', encodeURIComponent(q))) || safeHttpsUrl(s.url) || '#';
                    const idAttr = `ac-opt-${source}-${optIdx++}`;
                    return `
                        <a id="${idAttr}" role="option" aria-selected="false" href="${href}" target="_blank" rel="noopener noreferrer" data-action="ac-direct-link" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="ac-item inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl v-elev border v-border hover:border-brand text-xs font-semibold v-text">
                            <img src="${faviconUrl(s.domain)}" data-fallback="hide" alt="" class="w-3.5 h-3.5 rounded-sm">
                            <span>${escapeHtml(s.name)}: "${escapeHtml(q.slice(0, 18))}" ↗</span>
                        </a>
                    `;
                }).join('')}
            </div>
        </div>`;

        html += `<div class="p-2.5">
            <div class="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider v-muted">${t('ac_price_compare')}</div>
            <div class="flex flex-wrap gap-1.5 px-1.5 pt-0.5">
                ${D.PRICE_COMPARE_ENGINES.map(eng => {
                    const href = safeHttpsUrl(eng.searchUrl.replace('{q}', encodeURIComponent(q))) || '#';
                    const idAttr = `ac-opt-${source}-${optIdx++}`;
                    return `
                        <a id="${idAttr}" role="option" aria-selected="false" href="${href}" target="_blank" rel="noopener noreferrer" style="--engine-color:${safeHexColor(eng.color)}" data-action="ac-price-compare" class="ac-item compare-engine-pill inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold">
                            <span class="w-2 h-2 rounded-full shrink-0" style="background:${safeHexColor(eng.color)}"></span>
                            <span>${escapeHtml(eng.name)}: "${escapeHtml(q.slice(0, 16))}" ↗</span>
                        </a>
                    `;
                }).join('')}
            </div>
        </div>`;

        html += '</div>';
        panel.innerHTML = html;
        verifyLogosIn(panel);
        panel.classList.remove('hidden');
        state.acActiveIndex = -1;
        state.acSource = source;
        if (input) input.setAttribute('aria-expanded', 'true');
    }

    function focusSmartSearch() {
        const headerEl = document.getElementById('headerSearch');
        const heroEl = document.getElementById('heroSearch');
        if (window.scrollY > 260 && headerEl && window.innerWidth >= 768) {
            headerEl.focus();
            headerEl.select();
        } else if (heroEl) {
            heroEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => { heroEl.focus(); heroEl.select(); }, 180);
        }
    }

    // ------------------------------------------------------------
    // 11. COMPARE TOOL (UP TO 4 STORES)
    // ------------------------------------------------------------
    function toggleCompare(storeId) {
        const idx = state.compareIds.indexOf(storeId);
        if (idx > -1) {
            state.compareIds.splice(idx, 1);
        } else {
            if (state.compareIds.length >= 4) {
                showToast(t('compare_limit'), true);
                return;
            }
            state.compareIds.push(storeId);
        }
        saveLS('compareIds', state.compareIds);
        renderCompareBar();
        renderStores();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
    }

    function clearCompare() {
        state.compareIds = [];
        saveLS('compareIds', []);
        renderCompareBar();
        renderStores();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
    }

    function renderCompareBar() {
        const bar = document.getElementById('compareBar');
        const itemsEl = document.getElementById('compareBarItems');
        const btnText = document.getElementById('compareBarBtnText');
        if (!bar || !itemsEl || !btnText) return;

        const valid = state.compareIds
            .map(id => state.stores.find(s => s.id === id && s.active !== false))
            .filter(Boolean);

        if (!valid.length) {
            bar.classList.add('hidden');
            return;
        }
        bar.classList.remove('hidden');
        btnText.textContent = `${t('compare_btn')} (${valid.length}/4)`;
        itemsEl.innerHTML = valid.map(s => `
            <div class="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-xl v-elev border v-border shrink-0">
                <span class="w-2 h-2 rounded-full shrink-0" style="background:${safeHexColor(s.brandColor)}"></span>
                <span class="text-xs font-semibold v-text max-w-[90px] truncate">${escapeHtml(s.name)}</span>
                <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" class="w-5 h-5 rounded-md hover:bg-red-500/15 hover:text-red-500 v-muted flex items-center justify-center font-bold" aria-label="Kaldır">×</button>
            </div>
        `).join('');
        if (window.lucide) lucide.createIcons();
    }

    function openCompareModal() {
        const valid = state.compareIds
            .map(id => state.stores.find(s => s.id === id && s.active !== false))
            .filter(Boolean);
        const body = document.getElementById('compareModalBody');
        if (!valid.length) {
            showToast(t('compare_empty'), true);
            return;
        }

        const rows = [
            {
                label: t('vitrintr_score'),
                render: s => {
                    const st = getStoreStats(s.id);
                    return `<div class="flex items-center gap-1.5 font-extrabold text-sm v-text"><span class="text-amber-400">★</span>${st.avg} <span class="text-xs font-normal v-muted">(${st.count})</span></div>`;
                }
            },
            {
                label: t('sikayetvar_score'),
                render: s => `<span class="inline-block px-2.5 py-1 rounded-lg border text-xs font-bold ${getSvColorClass(s.sikayetvarScore)}">${Number(s.sikayetvarScore || 3.5).toFixed(1)} / 5.0</span>`
            },
            {
                label: t('category_lbl'),
                render: s => {
                    const c = state.categories.find(x => x.id === s.category);
                    return `<span class="text-xs font-semibold v-sub">${escapeHtml(c ? (state.lang === 'tr' ? c.tr : c.en) : '-')}</span>`;
                }
            },
            {
                label: t('delivery'),
                render: s => `<span class="text-xs font-semibold v-text">${escapeHtml(s.delivery[state.lang])}</span>`
            },
            {
                label: t('free_shipping_lbl'),
                render: s => `<span class="text-xs font-semibold ${s.freeShippingLimit && s.freeShippingLimit.amount === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'v-text'}">${escapeHtml(s.freeShippingLimit ? s.freeShippingLimit[state.lang] : '-')}</span>`
            },
            {
                label: t('payment_methods_lbl'),
                render: s => `<div class="flex flex-wrap gap-1">${(s.paymentMethods || []).map(pm => `<span class="px-2 py-0.5 rounded-md v-elev text-[11px] font-medium v-sub">${escapeHtml(formatPaymentMethod(pm, true))}</span>`).join('')}</div>`
            },
            {
                label: t('installment'),
                render: s => `<span class="text-xs font-semibold v-text">${escapeHtml(s.installments[state.lang])}</span>`
            },
            {
                label: t('returns'),
                render: s => `<span class="text-xs font-semibold v-text">${escapeHtml(s.returns[state.lang])}</span>`
            },
            {
                label: t('f_active_coupon_short'),
                render: s => {
                    const cnt = getActiveStoreDeals(s.id).length;
                    return cnt > 0
                        ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-soft text-brand text-xs font-bold">🎟️ ${cnt}</span>`
                        : `<span class="text-xs v-muted">—</span>`;
                }
            },
            {
                label: t('verified_badge'),
                render: s => s.verified
                    ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold">✓ ${t('verified_badge')}</span>`
                    : `<span class="text-xs v-muted">—</span>`
            }
        ];

        body.innerHTML = `
            <div class="overflow-x-auto">
                <table class="w-full min-w-[640px] border-collapse text-left">
                    <thead>
                        <tr class="border-b v-border">
                            <th class="py-3 pr-4 text-xs font-bold uppercase tracking-wider v-muted w-40 align-bottom">${state.lang === 'tr' ? 'Özellik' : 'Feature'}</th>
                            ${valid.map(s => `
                                <th class="py-3 px-3 align-top min-w-[165px]">
                                    <div class="flex items-start justify-between gap-2">
                                        <div class="flex items-center gap-2 min-w-0">
                                            ${renderStoreLogo(s, 'md', false)}
                                            <div class="min-w-0">
                                                <div class="text-sm font-extrabold v-text truncate">${escapeHtml(s.name)}</div>
                                                <div class="text-[11px] font-normal v-muted truncate">${escapeHtml(s.domain)}</div>
                                            </div>
                                        </div>
                                        <button type="button" data-action="remove-compare-modal" data-id="${escapeHtml(s.id)}" aria-label="Kaldır" class="text-xs v-muted hover:text-red-500 font-bold px-1">×</button>
                                    </div>
                                </th>
                            `).join('')}
                        </tr>
                    </thead>
                    <tbody class="divide-y v-border">
                        ${rows.map(r => `
                            <tr>
                                <td class="py-3 pr-4 text-xs font-bold v-sub align-top">${escapeHtml(r.label)}</td>
                                ${valid.map(s => `<td class="py-3 px-3 align-top">${r.render(s)}</td>`).join('')}
                            </tr>
                        `).join('')}
                        <tr>
                            <td class="py-4 pr-4 text-xs font-bold v-sub"></td>
                            ${valid.map(s => {
                                const safeLink = safeHttpsUrl(s.url) || '#';
                                return `
                                    <td class="py-4 px-3">
                                        <div class="flex flex-col gap-1.5">
                                            <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="w-full py-2 px-3 rounded-xl bg-brand text-white text-xs font-semibold text-center">${t('visit_store')}</a>
                                            <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(s.id)}" data-close="compareModal" class="w-full py-2 px-3 rounded-xl v-elev text-xs font-semibold v-text">${t('inspect')}</button>
                                        </div>
                                    </td>
                                `;
                            }).join('')}
                        </tr>
                    </tbody>
                </table>
            </div>
        `;
        verifyLogosIn(body);
        openModal('compareModal');
        if (window.lucide) lucide.createIcons();
    }

    // ------------------------------------------------------------
    // 12. FULL-SCREEN STORE DETAIL VIEW, SHARE, REPORT & REVIEWS
    // ------------------------------------------------------------
    function openStoreModal(storeId, pushHash = true) {
        const modal = document.getElementById('storeModal');
        const wasHidden = modal.classList.contains('hidden');
        if (wasHidden) state.lastScrollY = window.scrollY || 0;

        state.activeStoreId = storeId;
        state.editingReviewId = null;
        state.selectedStar = 5;
        recordRecentlyViewed(storeId);
        renderStoreModal();
        modal.classList.remove('hidden');
        modal.scrollTop = 0;
        document.body.style.overflow = 'hidden';
        if (wasHidden) registerModalOpen('storeModal');
        if (pushHash) setHashSilently('#magaza/' + encodeURIComponent(storeId));
        updateDocumentTitle();
    }

    function closeStoreModal(updateHash = true) {
        const modal = document.getElementById('storeModal');
        modal.classList.add('hidden');
        state.activeStoreId = null;
        document.body.style.overflow = '';
        registerModalClose('storeModal');
        if (updateHash) {
            if (state.activeCat && state.activeCat !== 'all') {
                setHashSilently('#kategori/' + encodeURIComponent(state.activeCat));
            } else {
                setHashSilently('');
            }
        }
        updateDocumentTitle();
        if (typeof state.lastScrollY === 'number') {
            window.scrollTo(0, state.lastScrollY);
        }
    }

    async function shareStoreLink(storeId) {
        const st = state.stores.find(s => s.id === storeId);
        const url = `${window.location.origin}${window.location.pathname}#magaza/${encodeURIComponent(storeId)}`;
        if (navigator.share && st) {
            try {
                await navigator.share({ title: `${st.name} — ${state.settings.siteName}`, url });
                return;
            } catch {}
        }
        await copyText(url);
        showToast(t('toast_link_copied'));
    }

    function openReportModal(storeId) {
        const st = state.stores.find(s => s.id === storeId);
        if (!st) return;
        document.getElementById('reportForm').reset();
        document.getElementById('repStoreId').value = st.id;
        document.getElementById('repStoreName').textContent = `${st.name} (${st.domain})`;
        const u = getUser();
        if (u) document.getElementById('repEmail').value = u.email;
        openModal('reportModal');
        if (window.lucide) lucide.createIcons();
    }

    function handleReportSubmit(e) {
        e.preventDefault();
        if (document.getElementById('repHp').value) return;
        const storeId = document.getElementById('repStoreId').value;
        const st = state.stores.find(s => s.id === storeId);
        const reason = document.getElementById('repReason').value;
        const note = document.getElementById('repNote').value.trim();
        const email = document.getElementById('repEmail').value.trim() || 'anonim@vitrintr.local';
        if (!note) return;

        const u = getUser();
        state.messages.unshift({
            id: 'msg-' + Date.now(),
            name: u ? `${u.first} ${u.last}` : (state.lang === 'tr' ? 'Ziyaretçi Bildirimi' : 'Visitor Report'),
            email,
            type: 'broken_link',
            storeId: st ? st.id : '',
            storeName: st ? st.name : '',
            storeUrl: st ? st.url : '',
            message: `[${reason}] ${note}`,
            date: new Date().toISOString().slice(0, 16).replace('T', ' '),
            status: 'unread'
        });
        saveLS('messages', state.messages);
        closeModal('reportModal');
        showToast(t('toast_report_sent'));
    }

    function toggleHelpfulVote(revId) {
        const r = state.reviews.find(x => x.id === revId);
        if (!r) return;
        const voterKey = (state.currentUserId || 'guest') + '_' + revId;
        if (state.helpfulVotes[voterKey]) {
            delete state.helpfulVotes[voterKey];
            r.helpfulCount = Math.max(0, (r.helpfulCount || 0) - 1);
        } else {
            state.helpfulVotes[voterKey] = true;
            r.helpfulCount = (r.helpfulCount || 0) + 1;
        }
        saveLS('helpfulVotes', state.helpfulVotes);
        saveLS('reviews', state.reviews);
        renderStoreModal();
    }

    function renderStoreModal() {
        const s = state.stores.find(x => x.id === state.activeStoreId);
        if (!s) return;
        const stats = getStoreStats(s.id);
        const u = getUser();
        const isFav = u && (u.favorites || []).includes(s.id);
        const isCmp = state.compareIds.includes(s.id);
        const catObj = state.categories.find(c => c.id === s.category);
        const catName = catObj ? (state.lang === 'tr' ? catObj.tr : catObj.en) : '';
        const safeLink = safeHttpsUrl(s.url) || '#';
        const svLink = `https://www.sikayetvar.com/${encodeURIComponent(s.sikayetvarSlug || s.id)}`;
        const storeDeals = getActiveStoreDeals(s.id);
        const brand = safeHexColor(s.brandColor);
        const initials = s.name.slice(0, 2).toUpperCase();

        let revs = state.reviews.filter(r => r.storeId === s.id && !r.hidden);
        if (state.reviewSort === 'highest') {
            revs = [...revs].sort((a, b) => b.rating - a.rating || b.date.localeCompare(a.date));
        } else if (state.reviewSort === 'helpful') {
            revs = [...revs].sort((a, b) => (b.helpfulCount || 0) - (a.helpfulCount || 0) || b.date.localeCompare(a.date));
        } else {
            revs = [...revs].sort((a, b) => b.date.localeCompare(a.date));
        }

        const myRev = u ? revs.find(r => r.userId === u.id) : null;
        const similar = state.stores.filter(x => x.active !== false && x.category === s.category && x.id !== s.id).slice(0, 5);

        let reviewFormHtml = '';
        if (!u) {
            reviewFormHtml = `
                <div class="p-6 rounded-2xl v-elev border v-border text-center space-y-3">
                    <p class="text-sm font-medium v-sub">${t('review_gate_title')}</p>
                    <div class="flex items-center justify-center gap-2.5">
                        <button type="button" data-action="open-auth" data-tab="login" class="px-4 py-2.5 rounded-xl border v-border v-card text-xs font-semibold v-text hover:border-brand">${t('btn_login')}</button>
                        <button type="button" data-action="open-auth" data-tab="register" class="px-4 py-2.5 rounded-xl bg-brand text-white text-xs font-semibold">${t('btn_register')}</button>
                    </div>
                </div>
            `;
        } else if (!myRev || state.editingReviewId === myRev.id) {
            const editObj = state.editingReviewId ? myRev : null;
            reviewFormHtml = `
                <form data-form="review" class="p-5 rounded-2xl v-elev border v-border space-y-3.5">
                    <div class="flex items-center justify-between gap-2">
                        <h4 class="text-sm font-bold v-text">${editObj ? t('edit_review') : t('write_review')}</h4>
                        <div class="flex items-center gap-1">
                            ${[1,2,3,4,5].map(n => `
                                <button type="button" data-action="select-star" data-value="${n}" aria-label="${n} yıldız" class="p-0.5 ${n <= state.selectedStar ? 'text-amber-400' : 'text-gray-300 dark:text-gray-600'}">
                                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                                </button>
                            `).join('')}
                        </div>
                    </div>
                    <textarea id="revText" rows="3" required minlength="10" maxlength="600" placeholder="${t('review_ph')}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm ring-brand">${editObj ? escapeHtml(editObj.text) : ''}</textarea>
                    <div class="flex justify-end gap-2">
                        ${editObj ? `<button type="button" data-action="cancel-edit-review" class="px-4 py-2 rounded-xl border v-border v-card text-xs font-semibold v-sub">${t('btn_cancel')}</button>` : ''}
                        <button type="submit" class="px-5 py-2 rounded-xl bg-brand text-white text-xs font-semibold">${editObj ? t('btn_save') : t('btn_publish')}</button>
                    </div>
                </form>
            `;
        }

        document.getElementById('storeModalBody').innerHTML = `
            <div class="sticky top-0 z-30 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md border-b v-border">
                <div class="max-w-[1200px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <button type="button" data-action="close-store" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl v-elev hover:opacity-85 text-xs sm:text-sm font-semibold v-text transition-opacity shrink-0">
                            <i data-lucide="arrow-left" class="w-4 h-4"></i>
                            <span class="hidden sm:inline">${t('back_to_stores')}</span>
                        </button>
                        <div class="flex items-center gap-2 pl-2 sm:pl-3 border-l v-border min-w-0">
                            ${renderStoreLogo(s, 'sm', false)}
                            <span class="text-sm font-bold v-text truncate">${escapeHtml(s.name)}</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <button type="button" data-action="share-store" data-id="${escapeHtml(s.id)}" title="${t('btn_share')}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border v-border v-card hover:border-brand text-xs font-semibold v-sub">
                            <i data-lucide="share-2" class="w-4 h-4"></i>
                            <span class="hidden md:inline">${t('btn_share')}</span>
                        </button>
                        <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" title="${t('compare_btn')}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold ${isCmp ? 'border-brand bg-brand-soft text-brand' : 'v-border v-card v-sub'}">
                            <i data-lucide="scale" class="w-4 h-4"></i>
                            <span class="hidden md:inline">${isCmp ? t('compare_added') : t('compare_btn')}</span>
                        </button>
                        <button type="button" data-action="toggle-favorite-modal" data-id="${escapeHtml(s.id)}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold ${isFav ? 'text-red-500 border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10' : 'v-border v-card v-sub'}">
                            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                            <span class="hidden lg:inline">${isFav ? t('in_favs') : t('add_to_fav')}</span>
                        </button>
                        <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="px-3.5 sm:px-4 py-2 rounded-xl bg-brand text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors">
                            ${t('visit_official')}
                        </a>
                    </div>
                </div>
            </div>

            <div class="max-w-[1200px] mx-auto w-full px-4 sm:px-6 py-6 sm:py-8 space-y-6 flex-1">
                <div style="--store-brand:${brand}" class="store-detail-hero relative min-h-[220px] sm:min-h-[260px] rounded-3xl overflow-hidden flex items-end shadow-md border border-white/10">
                    <img src="${escapeHtml(safeHttpsUrl(s.photo) || ((D.PHOTO_POOLS && D.PHOTO_POOLS[s.category] && D.PHOTO_POOLS[s.category][0]) || fallbackImg(s.name)))}"
                         alt="${escapeHtml(s.name)}"
                         loading="lazy"
                         decoding="async"
                         data-fallback="svg"
                         data-fallback-label="${escapeHtml(s.name)}"
                         data-brand-color="${brand}"
                         class="absolute inset-0 w-full h-full object-cover opacity-70">
                    <div class="store-detail-overlay absolute inset-0"></div>
                    <div class="store-cover-brand-line absolute inset-x-0 bottom-0 z-20"></div>
                    <div class="relative z-10 w-full p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-5">
                        <div class="flex items-start sm:items-end gap-4">
                            ${renderStoreLogo(s, 'lg', true)}
                            <div class="text-white space-y-1.5">
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur-sm text-xs font-semibold">${escapeHtml(catName)}</span>
                                    ${s.verified ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/85 text-white text-xs font-semibold">✓ ${t('verified_badge')}</span>` : ''}
                                    ${storeDeals.length ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400 text-gray-950 text-xs font-extrabold">🎟️ ${storeDeals.length} ${t('active_coupon_badge')}</span>` : ''}
                                </div>
                                <h1 class="text-2xl sm:text-4xl font-extrabold tracking-tight">${escapeHtml(s.name)}</h1>
                                <p class="text-xs sm:text-sm text-gray-200 max-w-2xl leading-relaxed">${escapeHtml(s.desc[state.lang])}</p>
                            </div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                            <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" data-cat="${escapeHtml(s.category)}" class="px-5 py-3 rounded-xl bg-brand text-white text-xs sm:text-sm font-semibold shadow-md transition-colors">${t('visit_official')}</a>
                            <a href="${svLink}" target="_blank" rel="noopener noreferrer" class="px-4 py-3 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-sm text-white text-xs sm:text-sm font-semibold border border-white/25 transition-colors">${t('view_on_sikayetvar')}</a>
                        </div>
                    </div>
                </div>

                <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('vitrintr_score')}</div>
                        <div class="mt-2 flex items-baseline gap-2">
                            <span class="text-2xl sm:text-3xl font-extrabold v-text">${stats.avg}</span>
                            <span class="text-xs font-semibold v-muted">/ 5.0</span>
                        </div>
                        <div class="mt-1.5 flex items-center gap-1.5">
                            ${renderStars(stats.avg, 'w-3.5 h-3.5')}
                            <span class="text-xs v-muted">(${stats.count})</span>
                        </div>
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('sikayetvar_score')}</div>
                        <div class="mt-2 flex items-center gap-2">
                            <span class="text-2xl sm:text-3xl font-extrabold v-text">${Number(s.sikayetvarScore || 3.5).toFixed(1)}</span>
                            <span class="px-2 py-0.5 rounded-lg border text-xs font-bold ${getSvColorClass(s.sikayetvarScore || 3.5)}">/ 5.0</span>
                        </div>
                        <a href="${svLink}" target="_blank" rel="noopener noreferrer" class="inline-block mt-1.5 text-xs font-semibold text-brand hover:underline">${t('view_on_sikayetvar')}</a>
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('delivery')} & ${t('free_shipping_lbl')}</div>
                        <div class="mt-2 text-lg sm:text-xl font-extrabold v-text">${escapeHtml(s.delivery[state.lang])}</div>
                        <div class="mt-1 text-xs font-semibold ${s.freeShippingLimit && s.freeShippingLimit.amount === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'v-muted'}">🚚 ${escapeHtml(s.freeShippingLimit ? s.freeShippingLimit[state.lang] : '-')}</div>
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('returns')} & ${t('installment')}</div>
                        <div class="mt-2 text-lg sm:text-xl font-extrabold v-text">${escapeHtml(s.returns[state.lang])}</div>
                        <div class="mt-1 text-xs v-muted">${escapeHtml(s.installments[state.lang])}</div>
                    </div>
                </div>

                <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    <div class="lg:col-span-8 space-y-6">
                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-3.5">
                            <h2 class="text-base font-extrabold v-text">${t('search_in_store')}</h2>
                            <form data-form="in-store-search" data-store-id="${escapeHtml(s.id)}" class="flex gap-2">
                                <input id="inStoreQ" type="text" maxlength="100" placeholder="${t('search_in_store_ph')}" class="flex-1 px-4 py-2.5 rounded-xl border v-border v-input text-sm ring-brand">
                                <button type="submit" class="px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold shrink-0">${t('btn_search')} ↗</button>
                            </form>
                            <div class="flex flex-wrap gap-1.5">
                                ${(s.tags || []).map(tag => `
                                    <button type="button" data-action="search-tag-in-store" data-id="${escapeHtml(s.id)}" data-value="${escapeHtml(tag)}" class="px-3 py-1 rounded-full v-elev hover:border-brand border v-border text-xs font-medium v-sub transition-colors">${escapeHtml(tag)} ↗</button>
                                `).join('')}
                            </div>
                        </div>

                        ${storeDeals.length ? `
                            <div class="v-card p-5 sm:p-6 rounded-2xl border border-brand/30 space-y-3">
                                <div class="flex items-center gap-2">
                                    <i data-lucide="ticket-percent" class="w-4 h-4 text-brand"></i>
                                    <h2 class="text-base font-extrabold v-text">${t('store_coupons')}</h2>
                                </div>
                                <div class="space-y-3">
                                    ${storeDeals.map(d => `
                                        <div class="p-4 rounded-xl v-elev border v-border space-y-3">
                                            <div class="flex flex-wrap items-center justify-between gap-3">
                                                <div>
                                                    <div class="flex items-center gap-2">
                                                        <span class="px-2 py-0.5 rounded-md bg-brand-soft text-brand text-[11px] font-extrabold">${escapeHtml(d.discount)}</span>
                                                        <span class="text-xs font-bold v-text">${escapeHtml(d.title[state.lang] || d.title.tr)}</span>
                                                    </div>
                                                    <p class="text-xs v-muted mt-1">${escapeHtml(d.desc[state.lang] || d.desc.tr)}</p>
                                                </div>
                                                ${d.code ? `<button type="button" data-action="copy-coupon" data-code="${escapeHtml(d.code)}" class="px-3.5 py-2 rounded-xl border border-dashed border-brand text-brand bg-brand-soft font-mono text-xs font-extrabold">${escapeHtml(d.code)} · ${t('btn_copy')}</button>` : ''}
                                            </div>
                                            <div class="pt-2 border-t v-border">
                                                ${renderCouponVoteRow(d)}
                                            </div>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}

                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-3">
                            <h2 class="text-base font-extrabold v-text">${t('about_store')}</h2>
                            <p class="text-sm v-sub leading-relaxed">${escapeHtml(s.desc[state.lang])}</p>
                            <p class="text-xs v-muted leading-relaxed">${t('sikayetvar_note')}</p>
                        </div>

                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-5">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <h2 class="text-base font-extrabold v-text">${t('reviews_title')} (${revs.length})</h2>
                                <div class="flex items-center gap-2">
                                    <select data-change-action="review-sort" aria-label="Yorum Sıralama" class="px-3 py-1.5 rounded-xl border v-border v-input text-xs font-semibold">
                                        <option value="newest" ${state.reviewSort==='newest'?'selected':''}>${t('rev_sort_newest')}</option>
                                        <option value="highest" ${state.reviewSort==='highest'?'selected':''}>${t('rev_sort_highest')}</option>
                                        <option value="helpful" ${state.reviewSort==='helpful'?'selected':''}>${t('rev_sort_helpful')}</option>
                                    </select>
                                    <span class="text-sm font-bold v-text">${stats.avg} / 5.0</span>
                                </div>
                            </div>

                            <div class="p-4 rounded-2xl v-elev border v-border space-y-1.5">
                                ${[5,4,3,2,1].map((st, idx) => {
                                    const cnt = stats.dist[idx] || 0;
                                    const pct = stats.count ? Math.round((cnt / stats.count) * 100) : 0;
                                    return `
                                        <div class="flex items-center gap-3 text-xs">
                                            <span class="w-7 v-sub font-semibold">${st}★</span>
                                            <div class="flex-1 h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden"><div class="h-full bg-amber-400 rounded-full" style="width:${pct}%"></div></div>
                                            <span class="w-7 text-right v-muted font-medium">${cnt}</span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>

                            ${reviewFormHtml}

                            <div class="space-y-3">
                                ${!revs.length ? `<p class="text-sm v-muted py-6 text-center">${t('no_reviews')}</p>` : revs.map(r => {
                                    const isOwn = u && r.userId === u.id;
                                    const voterKey = (state.currentUserId || 'guest') + '_' + r.id;
                                    const voted = !!state.helpfulVotes[voterKey];
                                    return `
                                        <div class="p-4 rounded-2xl border v-border space-y-2.5">
                                            <div class="flex items-center justify-between gap-2">
                                                <div class="flex items-center gap-2">
                                                    <span class="text-sm font-bold v-text">${escapeHtml(r.author)}</span>
                                                    <span class="text-xs v-muted">${escapeHtml(r.date)}</span>
                                                </div>
                                                ${renderStars(r.rating)}
                                            </div>
                                            <p class="text-sm v-sub leading-relaxed">${escapeHtml(r.text)}</p>
                                            <div class="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                                                <button type="button" data-action="vote-helpful" data-id="${escapeHtml(r.id)}" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors font-semibold ${voted ? 'border-brand bg-brand-soft text-brand' : 'v-border v-elev v-sub hover:border-brand'}">
                                                    <span>👍</span>
                                                    <span>${t('helpful_btn')}</span>
                                                    <span>(${r.helpfulCount || 0})</span>
                                                </button>
                                                ${isOwn ? `
                                                    <div class="flex items-center gap-3 font-semibold">
                                                        <button type="button" data-action="edit-review" data-id="${escapeHtml(r.id)}" data-rating="${r.rating}" class="text-brand hover:underline">${t('btn_edit')}</button>
                                                        <button type="button" data-action="delete-review" data-id="${escapeHtml(r.id)}" class="text-red-500 hover:underline">${t('btn_delete')}</button>
                                                    </div>
                                                ` : ''}
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    </div>

                    <div class="lg:col-span-4 space-y-6">
                        <div class="v-card p-5 rounded-2xl border v-border space-y-3.5">
                            <h3 class="text-sm font-extrabold v-text">${t('store_info')}</h3>
                            <div class="divide-y v-border text-xs">
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('official_domain')}</span>
                                    <a href="${safeLink}" target="_blank" rel="noopener noreferrer" class="font-semibold text-brand hover:underline truncate">${escapeHtml(s.domain)}</a>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('category_lbl')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(catName)}</span>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('delivery')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(s.delivery[state.lang])}</span>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('free_shipping_lbl')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(s.freeShippingLimit ? s.freeShippingLimit[state.lang] : '-')}</span>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('installment')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(s.installments[state.lang])}</span>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('returns')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(s.returns[state.lang])}</span>
                                </div>
                                <div class="py-2.5 space-y-1.5">
                                    <div class="v-muted">${t('payment_methods_lbl')}</div>
                                    <div class="flex flex-wrap gap-1.5">
                                        ${(s.paymentMethods || []).map(pm => `<span class="px-2 py-0.5 rounded-md v-elev border v-border text-[11px] font-semibold v-text">${escapeHtml(formatPaymentMethod(pm, false))}</span>`).join('')}
                                    </div>
                                </div>
                            </div>
                            <div class="pt-2 space-y-2">
                                <button type="button" data-action="share-store" data-id="${escapeHtml(s.id)}" class="w-full py-2.5 px-3 rounded-xl v-elev hover:opacity-85 border v-border text-xs font-semibold v-text inline-flex items-center justify-center gap-2">
                                    <i data-lucide="share-2" class="w-3.5 h-3.5"></i>
                                    <span>${t('btn_share')}</span>
                                </button>
                                <button type="button" data-action="open-report" data-id="${escapeHtml(s.id)}" class="w-full py-2.5 px-3 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-red-500/10 hover:opacity-85 text-xs font-semibold text-red-600 dark:text-red-400 inline-flex items-center justify-center gap-2">
                                    <i data-lucide="flag" class="w-3.5 h-3.5"></i>
                                    <span>${t('btn_report')}</span>
                                </button>
                            </div>
                        </div>

                        ${similar.length ? `
                            <div class="v-card p-5 rounded-2xl border v-border space-y-3">
                                <h3 class="text-sm font-extrabold v-text">${t('similar_stores')}</h3>
                                <div class="space-y-2">
                                    ${similar.map(sim => `
                                        <button type="button" data-action="open-store" data-id="${escapeHtml(sim.id)}" style="--store-brand:${safeHexColor(sim.brandColor)}" class="w-full p-3 rounded-xl border v-border v-elev hover:border-brand text-left flex items-center justify-between gap-3 transition-colors">
                                            <div class="flex items-center gap-2.5 min-w-0">
                                                ${renderStoreLogo(sim, 'sm', false)}
                                                <div class="min-w-0">
                                                    <div class="text-xs font-bold v-text truncate">${escapeHtml(sim.name)}</div>
                                                    <div class="text-[11px] v-muted truncate">${escapeHtml(sim.domain)}</div>
                                                </div>
                                            </div>
                                            <i data-lucide="chevron-right" class="w-4 h-4 v-muted shrink-0"></i>
                                        </button>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                </div>
            </div>
        `;
        verifyLogosIn(document.getElementById('storeModalBody'));
        if (window.lucide) lucide.createIcons();
    }

    function handleInStoreSearch(e, storeId) {
        if (e && e.preventDefault) e.preventDefault();
        const qEl = document.getElementById('inStoreQ');
        const q = qEl ? qEl.value.trim() : '';
        const s = state.stores.find(x => x.id === storeId);
        if (!s) return;
        if (q) trackSearchTerm(q);
        trackStoreClick(s.id, s.category);
        const target = q && s.searchUrl && s.searchUrl.includes('{q}') ? s.searchUrl.replace('{q}', encodeURIComponent(q)) : s.url;
        const safe = safeHttpsUrl(target);
        if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
    }

    function handleReviewSubmit(e) {
        e.preventDefault();
        const u = getUser();
        if (!u) { openAuthModal('login'); return; }
        const text = document.getElementById('revText').value.trim();
        if (text.length < 10) return;

        if (state.editingReviewId) {
            const idx = state.reviews.findIndex(r => r.id === state.editingReviewId && r.userId === u.id);
            if (idx > -1) {
                state.reviews[idx].rating = state.selectedStar;
                state.reviews[idx].text = text;
            }
            state.editingReviewId = null;
        } else {
            state.reviews.unshift({
                id: 'rev-' + Date.now(),
                storeId: state.activeStoreId,
                userId: u.id,
                author: `${u.first} ${u.last[0].toUpperCase()}.`,
                rating: state.selectedStar,
                text,
                date: getTodayIso(),
                hidden: false,
                helpfulCount: 0
            });
        }
        saveLS('reviews', state.reviews);
        renderStoreModal();
        renderStores();
        showToast(t('toast_review_saved'));
    }

    function deleteReview(revId) {
        const u = getUser();
        if (!u) return;
        state.reviews = state.reviews.filter(r => !(r.id === revId && r.userId === u.id));
        saveLS('reviews', state.reviews);
        renderStoreModal();
        renderStores();
        showToast(t('toast_review_deleted'));
    }

    // ------------------------------------------------------------
    // 13. AUTHENTICATION, PROFILE & CONTACT
    // ------------------------------------------------------------
    function openAuthModal(tab = 'login') {
        switchAuthTab(tab);
        applySiteSettings();
        openModal('authModal');
    }

    function switchAuthTab(tab) {
        const isLogin = tab === 'login';
        document.getElementById('authTitle').textContent = isLogin ? t('btn_login') : t('btn_register');
        document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
        document.getElementById('registerForm').classList.toggle('hidden', isLogin);
        document.getElementById('authTabLogin').className = isLogin ? 'py-3 text-brand border-b-2 border-brand' : 'py-3 v-muted';
        document.getElementById('authTabReg').className = !isLogin ? 'py-3 text-brand border-b-2 border-brand' : 'py-3 v-muted';
        document.getElementById('loginErr').classList.add('hidden');
        document.getElementById('regErr').classList.add('hidden');
    }

    function updateStrength(pw) {
        let score = 0;
        if (pw.length >= 8) score++;
        if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(pw)) score++;
        if (/\d/.test(pw)) score++;
        if (/[^a-zA-Z0-9]/.test(pw) || pw.length >= 12) score++;
        const colors = ['bg-red-500', 'bg-orange-400', 'bg-blue-500', 'bg-emerald-500'];
        for (let i = 1; i <= 4; i++) {
            document.getElementById('sb' + i).className = 'h-1 rounded ' + (i <= score ? colors[score - 1] : 'bg-gray-200 dark:bg-gray-700');
        }
    }

    async function handleRegister(e) {
        e.preventDefault();
        if (document.getElementById('regHp').value) return;
        const err = document.getElementById('regErr');
        const fail = m => { err.textContent = m; err.classList.remove('hidden'); };
        err.classList.add('hidden');

        const first = document.getElementById('regFirst').value.trim();
        const last = document.getElementById('regLast').value.trim();
        const email = document.getElementById('regEmail').value.trim().toLowerCase();
        const pass = document.getElementById('regPass').value;
        const pass2 = document.getElementById('regPass2').value;
        const terms = document.getElementById('regTerms').checked;

        if (first.length < 2 || last.length < 2) return fail(state.lang === 'tr' ? 'Ad ve soyad en az 2 karakter olmalıdır.' : 'First and last name must be at least 2 characters.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(state.lang === 'tr' ? 'Geçerli bir e-posta adresi girin.' : 'Enter a valid email address.');
        if (state.users.some(u => u.email === email)) return fail(state.lang === 'tr' ? 'Bu e-posta adresi zaten kayıtlı.' : 'This email is already registered.');
        if (pass.length < 8 || !/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(pass) || !/\d/.test(pass)) return fail(t('pass_hint'));
        if (pass !== pass2) return fail(state.lang === 'tr' ? 'Şifreler eşleşmiyor.' : 'Passwords do not match.');
        if (!terms) return fail(state.lang === 'tr' ? 'Üyelik koşullarını onaylayın.' : 'Please accept the terms.');

        const salt = randomHex(16);
        const hash = await hashPassword(pass, salt);
        const newUser = { id: 'u-' + Date.now(), first, last, email, role: 'member', status: 'active', joined: getTodayIso(), salt, hash, favorites: [] };
        state.users.push(newUser);
        state.currentUserId = newUser.id;
        saveLS('users', state.users);
        saveLS('session', newUser.id);

        e.target.reset();
        closeModal('authModal');
        renderAll();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
        showToast(t('toast_welcome'));
    }

    async function handleLogin(e) {
        e.preventDefault();
        if (document.getElementById('loginHp').value) return;
        const err = document.getElementById('loginErr');
        const fail = m => { err.textContent = m; err.classList.remove('hidden'); };
        err.classList.add('hidden');

        const rem = Math.ceil((loginThrottle.lockedUntil - Date.now()) / 1000);
        if (rem > 0) return fail(state.lang === 'tr' ? `Çok fazla deneme. Lütfen ${rem} saniye bekleyin.` : `Too many attempts. Wait ${rem} seconds.`);

        const email = document.getElementById('loginEmail').value.trim().toLowerCase();
        const pass = document.getElementById('loginPass').value;
        const user = state.users.find(u => u.email === email);
        if (!user) { recordLoginFail(); return fail(state.lang === 'tr' ? 'E-posta veya şifre hatalı.' : 'Invalid email or password.'); }
        if (user.status === 'suspended') return fail(state.lang === 'tr' ? 'Bu hesap askıya alınmıştır.' : 'This account has been suspended.');

        const hash = await hashPassword(pass, user.salt);
        if (hash !== user.hash) { recordLoginFail(); return fail(state.lang === 'tr' ? 'E-posta veya şifre hatalı.' : 'Invalid email or password.'); }

        loginThrottle.count = 0;
        loginThrottle.lockedUntil = 0;
        state.currentUserId = user.id;
        saveLS('session', user.id);
        e.target.reset();
        closeModal('authModal');
        applySiteSettings();
        renderAll();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
        showToast(t('toast_welcome'));
        if (user.role === 'admin' && state._openAdminAfterLogin && window.VitrinAdmin) {
            state._openAdminAfterLogin = false;
            window.VitrinAdmin.openAdminPanel();
        }
    }

    function recordLoginFail() {
        loginThrottle.count++;
        if (loginThrottle.count >= 5) {
            loginThrottle.lockedUntil = Date.now() + 60000;
            loginThrottle.count = 0;
        }
    }

    function logout() {
        state.currentUserId = null;
        state.favOnly = false;
        saveLS('session', null);
        document.getElementById('userDropdown').classList.add('hidden');
        if (window.VitrinAdmin) window.VitrinAdmin.closeAdminPanel();
        applySiteSettings();
        renderAll();
        if (!document.getElementById('storeModal').classList.contains('hidden')) renderStoreModal();
        showToast(t('toast_logout'));
    }

    function openProfileModal(tab) {
        const u = getUser();
        if (!u) return openAuthModal('login');
        if (tab === 'favorites' || tab === 'reviews') state.profileTab = tab;
        document.getElementById('userDropdown').classList.add('hidden');
        const favStores = (u.favorites || []).map(id => state.stores.find(s => s.id === id)).filter(Boolean);
        const myRevs = state.reviews.filter(r => r.userId === u.id);
        const isFavTab = state.profileTab !== 'reviews';

        document.getElementById('profileModalBody').innerHTML = `
            <div class="flex items-center justify-between gap-3 pb-4 border-b v-border">
                <div class="flex items-center gap-3 min-w-0">
                    <div class="w-12 h-12 rounded-2xl bg-brand-static text-white text-base font-bold flex items-center justify-center shrink-0">${escapeHtml((u.first[0] + u.last[0]).toUpperCase())}</div>
                    <div class="min-w-0">
                        <div class="text-base font-bold v-text truncate">${escapeHtml(u.first + ' ' + u.last)}</div>
                        <div class="text-xs v-muted truncate">${escapeHtml(u.email)}</div>
                    </div>
                </div>
                <button type="button" data-action="logout-from-profile" class="px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-semibold shrink-0">${t('menu_logout')}</button>
            </div>

            <div class="grid grid-cols-2 border-b v-border text-xs font-semibold mt-2">
                <button type="button" data-action="open-profile" data-tab="favorites" class="py-3 border-b-2 transition-colors ${isFavTab ? 'border-brand text-brand' : 'border-transparent v-muted'}">
                    ${t('menu_favorites')} (${favStores.length})
                </button>
                <button type="button" data-action="open-profile" data-tab="reviews" class="py-3 border-b-2 transition-colors ${!isFavTab ? 'border-brand text-brand' : 'border-transparent v-muted'}">
                    ${t('menu_reviews')} (${myRevs.length})
                </button>
            </div>

            <div class="mt-4">
                ${isFavTab ? (
                    !favStores.length
                        ? `<p class="text-xs v-muted py-8 text-center">${state.lang === 'tr' ? 'Henüz favori mağaza eklemediniz.' : 'No favorite stores yet.'}</p>`
                        : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            ${favStores.map(s => `
                                <div class="p-3 rounded-xl border v-border v-elev flex items-center justify-between gap-2">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${safeHexColor(s.brandColor)}"></span>
                                        <span class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</span>
                                    </div>
                                    <div class="flex items-center gap-2 shrink-0 text-xs">
                                        <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(s.id)}" data-close="profileModal" class="text-brand font-semibold">${t('inspect')}</button>
                                        <button type="button" data-action="remove-fav-profile" data-id="${escapeHtml(s.id)}" class="text-red-500 font-bold px-1">×</button>
                                    </div>
                                </div>
                            `).join('')}
                        </div>`
                ) : (
                    !myRevs.length
                        ? `<p class="text-xs v-muted py-8 text-center">${state.lang === 'tr' ? 'Henüz değerlendirme yazmadınız.' : 'No reviews written yet.'}</p>`
                        : `<div class="space-y-2.5">
                            ${myRevs.map(r => {
                                const st = state.stores.find(s => s.id === r.storeId);
                                return `
                                    <div class="p-3.5 rounded-xl border v-border v-elev flex items-start justify-between gap-3">
                                        <div class="min-w-0">
                                            <div class="text-xs font-bold v-text">${st ? escapeHtml(st.name) : ''} · <span class="text-amber-500">${r.rating}★</span> <span class="font-normal v-muted ml-1">${escapeHtml(r.date)}</span></div>
                                            <p class="text-xs v-sub mt-1 leading-relaxed">${escapeHtml(r.text)}</p>
                                        </div>
                                        <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(r.storeId)}" data-close="profileModal" class="text-xs font-semibold text-brand shrink-0">${t('inspect')}</button>
                                    </div>
                                `;
                            }).join('')}
                        </div>`
                )}
            </div>
        `;
        openModal('profileModal');
    }

    function openContactModal() {
        resetContactForm();
        const u = getUser();
        if (u) {
            document.getElementById('cName').value = `${u.first} ${u.last}`;
            document.getElementById('cEmail').value = u.email;
        }
        openModal('contactModal');
    }

    function toggleSuggestUrlField() {
        const isStore = document.getElementById('cType').value === 'store';
        document.getElementById('cStoreUrlWrap').classList.toggle('hidden', !isStore);
    }

    function resetContactForm() {
        document.getElementById('contactForm').classList.remove('hidden');
        document.getElementById('contactSuccessBox').classList.add('hidden');
        document.getElementById('contactForm').reset();
        toggleSuggestUrlField();
    }

    function handleContactSubmit(e) {
        e.preventDefault();
        if (document.getElementById('cHp').value) return;
        const name = document.getElementById('cName').value.trim();
        const email = document.getElementById('cEmail').value.trim();
        const type = document.getElementById('cType').value;
        const storeUrl = document.getElementById('cStoreUrl').value.trim();
        const message = document.getElementById('cMsg').value.trim();
        if (!name || !email || !message) return;

        state.messages.unshift({
            id: 'msg-' + Date.now(),
            name, email, type, storeUrl, storeId: '', storeName: '', message,
            date: new Date().toISOString().slice(0, 16).replace('T', ' '),
            status: 'unread'
        });
        saveLS('messages', state.messages);

        const targetEmail = state.settings.contactEmail || 'vitrin.tr72@gmail.com';
        const subj = encodeURIComponent(`[VitrinTR] ${type.toUpperCase()} - ${name}`);
        const body = encodeURIComponent(`Gönderen: ${name} (${email})\n${storeUrl ? 'Mağaza: ' + storeUrl + '\n' : ''}\nMesaj:\n${message}`);
        document.getElementById('contactMailtoBtn').href = `mailto:${targetEmail}?subject=${subj}&body=${body}`;

        document.getElementById('contactForm').classList.add('hidden');
        document.getElementById('contactSuccessBox').classList.remove('hidden');
        showToast(t('contact_sent_ok'));
    }

    // ------------------------------------------------------------
    // 14. SEARCH, FILTER, FAVORITES & THEME CONTROLS
    // ------------------------------------------------------------
    function syncSearch(val) {
        state.query = val;
        document.getElementById('heroSearch').value = val;
        document.getElementById('headerSearch').value = val;
        document.getElementById('heroClearBtn').classList.toggle('hidden', !val.trim());
        state.visibleLimit = 24;
        renderDirectSearchBar();
        renderStores();
    }

    function clearSearch() {
        closeAllAutocompletes();
        syncSearch('');
    }

    function selectCategory(catId, scroll) {
        state.activeCat = catId;
        state.visibleLimit = 24;
        trackCategoryClick(catId);
        if (catId === 'all') setHashSilently('');
        else setHashSilently('#kategori/' + encodeURIComponent(catId));
        updateDocumentTitle();
        renderCategoryGrid();
        renderCategoryPills();
        renderDirectSearchBar();
        renderStores();
        if (scroll) document.getElementById('storesSection').scrollIntoView({ behavior: 'smooth' });
    }

    function toggleFavorite(storeId) {
        const u = getUser();
        if (!u) { showToast(t('toast_fav_login'), true); openAuthModal('login'); return; }
        u.favorites = u.favorites || [];
        const idx = u.favorites.indexOf(storeId);
        if (idx > -1) { u.favorites.splice(idx, 1); showToast(t('toast_fav_rem')); }
        else { u.favorites.push(storeId); showToast(t('toast_fav_add')); }
        saveLS('users', state.users);
        renderStores();
    }

    function toggleFavOnlyFilter() {
        if (!getUser()) { showToast(t('toast_fav_login'), true); openAuthModal('login'); return; }
        state.favOnly = !state.favOnly;
        state.visibleLimit = 24;
        renderStores();
    }

    function updateFilter(key, val) {
        state.filters[key] = val;
        state.visibleLimit = 24;
        renderStores();
    }

    function resetFilters(e) {
        if (e && e.preventDefault) e.preventDefault();
        state.activeCat = 'all';
        state.favOnly = false;
        state.filters = {
            minVitrin: 0,
            minSv: 0,
            delivery: 'all',
            returns: 'all',
            payment: 'all',
            freeShipping: 'all',
            hasActiveCoupon: false,
            featuredOnly: false,
            verifiedOnly: false
        };
        state.visibleLimit = 24;
        setHashSilently('');
        syncSearch('');
        updateDocumentTitle();
        renderAll();
    }

    function setMobileTab(tab) {
        document.querySelectorAll('#mobileBottomNav [data-mob-tab]').forEach(btn => {
            btn.classList.toggle('mob-nav-active', btn.getAttribute('data-mob-tab') === tab);
        });
    }

    function applyTheme(theme) {
        const isDark = theme === 'dark';
        document.documentElement.classList.toggle('dark', isDark);
        const brandCol = safeHexColor(state.settings && state.settings.accentColor);
        document.documentElement.style.setProperty('--brand-soft', `color-mix(in srgb, ${brandCol} ${isDark ? '18%' : '11%'}, transparent)`);
        state.theme = theme;
        saveLS('theme', theme);
        const sun = document.getElementById('themeIconSun');
        const moon = document.getElementById('themeIconMoon');
        if (sun && moon) {
            sun.classList.toggle('hidden', !isDark);
            moon.classList.toggle('hidden', isDark);
        }
        const adminOv = document.getElementById('adminOverlay');
        if (adminOv && !adminOv.classList.contains('hidden') && state.adminTab === 'overview' && window.VitrinAdmin) {
            window.VitrinAdmin.renderAdminPanel();
        }
    }

    function toggleTheme() {
        applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
    }

    // ------------------------------------------------------------
    // 15. PWA REGISTRATION & INSTALL HANDLER
    // ------------------------------------------------------------
    function initPwa() {
        const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
        if ('serviceWorker' in navigator && (location.protocol === 'https:' || isLocal)) {
            navigator.serviceWorker.register('./sw.js').catch(() => {});
        }
        window.addEventListener('beforeinstallprompt', e => {
            e.preventDefault();
            deferredPwaPrompt = e;
            const btn = document.getElementById('pwaInstallBtn');
            if (btn) {
                btn.classList.remove('hidden');
                btn.classList.add('inline-flex');
            }
        });
        window.addEventListener('appinstalled', () => {
            deferredPwaPrompt = null;
            const btn = document.getElementById('pwaInstallBtn');
            if (btn) {
                btn.classList.add('hidden');
                btn.classList.remove('inline-flex');
            }
        });
    }

    async function triggerPwaInstall() {
        if (!deferredPwaPrompt) return;
        deferredPwaPrompt.prompt();
        try { await deferredPwaPrompt.userChoice; } catch {}
        deferredPwaPrompt = null;
        const btn = document.getElementById('pwaInstallBtn');
        if (btn) {
            btn.classList.add('hidden');
            btn.classList.remove('inline-flex');
        }
    }

    // ------------------------------------------------------------
    // 16. CENTRALIZED EVENT DELEGATION (ZERO INLINE HANDLERS)
    // ------------------------------------------------------------
    function initEventDelegation() {
        document.addEventListener('load', e => {
            const img = e.target;
            if (img instanceof HTMLImageElement && img.getAttribute('data-brand-logo') === 'true') {
                verifyLogoElement(img);
            }
        }, true);

        document.addEventListener('error', e => {
            const img = e.target;
            if (!(img instanceof HTMLImageElement)) return;

            if (img.getAttribute('data-brand-logo') === 'true') {
                showMonogramFallback(img);
                return;
            }

            const mode = img.dataset.fallback;
            if (!mode || img.dataset.fallbackDone) return;
            img.dataset.fallbackDone = '1';

            if (mode === 'hide') {
                img.style.display = 'none';
            } else if (mode === 'monogram') {
                img.style.display = 'none';
                const sib = img.nextElementSibling;
                if (sib) {
                    sib.classList.remove('hidden');
                    sib.classList.add('flex');
                }
            } else if (mode === 'svg') {
                img.src = fallbackImg(img.dataset.fallbackLabel || 'VitrinTR', img.dataset.brandColor || '');
            }
        }, true);

        document.addEventListener('click', e => {
            const target = e.target;

            if (!target.closest('#heroSearchWrap') && !target.closest('#headerSearchWrap')) {
                closeAllAutocompletes();
            }
            if (!target.closest('#memberControls')) {
                const dd = document.getElementById('userDropdown');
                if (dd) dd.classList.add('hidden');
            }

            if (target instanceof HTMLElement && target.dataset.backdropClose) {
                closeModal(target.dataset.backdropClose);
                return;
            }

            const actionEl = target.closest('[data-action]');
            if (!actionEl) return;

            const action = actionEl.dataset.action;

            if (action.startsWith('admin-') || action === 'open-admin' || action === 'open-admin-or-login' || action === 'close-admin') {
                if (window.VitrinAdmin && window.VitrinAdmin.handleAction(action, actionEl, e)) return;
            }

            switch (action) {
                case 'reset-filters':
                    resetFilters(e);
                    break;
                case 'toggle-theme':
                    toggleTheme();
                    break;
                case 'set-lang':
                    setLang(actionEl.dataset.value);
                    break;
                case 'install-pwa':
                    triggerPwaInstall();
                    break;
                case 'open-auth':
                    openAuthModal(actionEl.dataset.tab || 'login');
                    break;
                case 'switch-auth-tab':
                    switchAuthTab(actionEl.dataset.tab || 'login');
                    break;
                case 'toggle-pass': {
                    const inp = document.getElementById(actionEl.dataset.target);
                    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
                    break;
                }
                case 'fill-admin-creds':
                    document.getElementById('loginEmail').value = 'vitrin.tr72@gmail.com';
                    document.getElementById('loginPass').value = 'Admin123!';
                    break;
                case 'toggle-user-dropdown':
                    document.getElementById('userDropdown').classList.toggle('hidden');
                    break;
                case 'open-profile':
                    openProfileModal(actionEl.dataset.tab || 'favorites');
                    break;
                case 'logout':
                    logout();
                    break;
                case 'logout-from-profile':
                    logout();
                    closeModal('profileModal');
                    break;
                case 'open-contact':
                    openContactModal();
                    break;
                case 'reset-contact-form':
                    resetContactForm();
                    break;
                case 'copy-contact-email':
                    copyText(state.settings.contactEmail || 'vitrin.tr72@gmail.com').then(() => showToast(t('toast_copied')));
                    break;
                case 'clear-search':
                    clearSearch();
                    break;
                case 'quick-search':
                    closeAllAutocompletes();
                    trackSearchTerm(actionEl.dataset.value);
                    syncSearch(actionEl.dataset.value);
                    document.getElementById('storesSection').scrollIntoView({ behavior: 'smooth' });
                    break;
                case 'clear-recent':
                    clearRecentlyViewed();
                    break;
                case 'toggle-expired-deals':
                    state.showExpiredDeals = !state.showExpiredDeals;
                    renderDealsSection();
                    if (window.lucide) lucide.createIcons();
                    break;
                case 'toggle-deals-expanded':
                    state.dealsExpanded = !state.dealsExpanded;
                    renderDealsSection();
                    if (window.lucide) lucide.createIcons();
                    break;
                case 'copy-coupon':
                    if (actionEl.dataset.code) {
                        copyText(actionEl.dataset.code).then(() => showToast(`${t('toast_coupon_copied')} ${actionEl.dataset.code}`));
                    }
                    break;
                case 'vote-coupon':
                    voteCoupon(actionEl.dataset.id, actionEl.dataset.vote);
                    break;
                case 'select-category':
                    selectCategory(actionEl.dataset.id || 'all', actionEl.dataset.scroll === 'true');
                    break;
                case 'toggle-adv-filters': {
                    const p = document.getElementById('advancedFilterPanel');
                    if (p) p.classList.toggle('hidden');
                    break;
                }
                case 'toggle-coupon-filter':
                    updateFilter('hasActiveCoupon', !state.filters.hasActiveCoupon);
                    break;
                case 'toggle-fav-filter':
                    toggleFavOnlyFilter();
                    break;
                case 'nav-favorites':
                    toggleFavOnlyFilter();
                    document.getElementById('storesSection').scrollIntoView({ behavior: 'smooth' });
                    break;
                case 'clear-filter': {
                    const key = actionEl.dataset.key;
                    const raw = actionEl.dataset.value;
                    if (key === 'minVitrin' || key === 'minSv') updateFilter(key, parseFloat(raw) || 0);
                    else if (raw === 'false') updateFilter(key, false);
                    else updateFilter(key, raw);
                    break;
                }
                case 'load-more':
                    state.visibleLimit += 24;
                    renderStores();
                    break;
                case 'show-all-remaining':
                    state.visibleLimit = 500;
                    renderStores();
                    break;
                case 'open-store':
                    if (actionEl.dataset.id) openStoreModal(actionEl.dataset.id);
                    break;
                case 'open-store-from-modal':
                    if (actionEl.dataset.close) closeModal(actionEl.dataset.close);
                    if (actionEl.dataset.id) openStoreModal(actionEl.dataset.id);
                    break;
                case 'close-store':
                    closeStoreModal();
                    break;
                case 'track-store-click':
                    trackStoreClick(actionEl.dataset.id, actionEl.dataset.cat);
                    break;
                case 'track-search-click':
                    if (state.query.trim()) trackSearchTerm(state.query);
                    break;
                case 'toggle-compare':
                    toggleCompare(actionEl.dataset.id);
                    break;
                case 'remove-compare-modal':
                    toggleCompare(actionEl.dataset.id);
                    if (state.compareIds.length) openCompareModal();
                    else closeModal('compareModal');
                    break;
                case 'clear-compare':
                    clearCompare();
                    break;
                case 'open-compare':
                    openCompareModal();
                    break;
                case 'toggle-favorite':
                    toggleFavorite(actionEl.dataset.id);
                    break;
                case 'toggle-favorite-modal':
                    toggleFavorite(actionEl.dataset.id);
                    renderStoreModal();
                    break;
                case 'remove-fav-profile':
                    toggleFavorite(actionEl.dataset.id);
                    openProfileModal('favorites');
                    break;
                case 'share-store':
                    shareStoreLink(actionEl.dataset.id);
                    break;
                case 'open-report':
                    openReportModal(actionEl.dataset.id);
                    break;
                case 'close-modal':
                    closeModal(actionEl.dataset.modal);
                    break;
                case 'search-tag-in-store': {
                    const inp = document.getElementById('inStoreQ');
                    if (inp) inp.value = actionEl.dataset.value || '';
                    handleInStoreSearch(null, actionEl.dataset.id);
                    break;
                }
                case 'select-star':
                    state.selectedStar = Number(actionEl.dataset.value) || 5;
                    renderStoreModal();
                    break;
                case 'cancel-edit-review':
                    state.editingReviewId = null;
                    renderStoreModal();
                    break;
                case 'edit-review':
                    state.editingReviewId = actionEl.dataset.id;
                    state.selectedStar = Number(actionEl.dataset.rating) || 5;
                    renderStoreModal();
                    break;
                case 'delete-review':
                    deleteReview(actionEl.dataset.id);
                    break;
                case 'vote-helpful':
                    toggleHelpfulVote(actionEl.dataset.id);
                    break;
                case 'ac-open-store':
                    closeAllAutocompletes();
                    openStoreModal(actionEl.dataset.id);
                    break;
                case 'ac-select-cat':
                    closeAllAutocompletes();
                    clearSearch();
                    selectCategory(actionEl.dataset.id, true);
                    break;
                case 'ac-direct-link':
                    trackSearchTerm(state.query);
                    trackStoreClick(actionEl.dataset.id, actionEl.dataset.cat);
                    closeAllAutocompletes();
                    break;
                case 'ac-price-compare':
                    trackSearchTerm(state.query);
                    closeAllAutocompletes();
                    break;
                case 'mobile-tab': {
                    const tab = actionEl.dataset.mobTab;
                    setMobileTab(tab);
                    if (tab === 'explore') window.scrollTo({ top: 0, behavior: 'smooth' });
                    else if (tab === 'categories') document.getElementById('categoriesSection').scrollIntoView({ behavior: 'smooth' });
                    else if (tab === 'deals') document.getElementById('dealsSection').scrollIntoView({ behavior: 'smooth' });
                    else if (tab === 'favorites') {
                        toggleFavOnlyFilter();
                        document.getElementById('storesSection').scrollIntoView({ behavior: 'smooth' });
                    } else if (tab === 'account') {
                        if (!getUser()) openAuthModal('login');
                        else if (isAdmin() && window.VitrinAdmin) window.VitrinAdmin.openAdminPanel();
                        else openProfileModal('favorites');
                    }
                    break;
                }
            }
        });

        document.addEventListener('submit', e => {
            const form = e.target;
            if (!(form instanceof HTMLFormElement)) return;
            const formName = form.dataset.form;
            if (!formName) return;

            if (formName.startsWith('admin-')) {
                if (window.VitrinAdmin && window.VitrinAdmin.handleSubmit(formName, form, e)) return;
            }

            switch (formName) {
                case 'search': {
                    e.preventDefault();
                    closeAllAutocompletes();
                    const inp = document.getElementById(form.dataset.inputId);
                    const val = inp ? inp.value : '';
                    if (val.trim()) trackSearchTerm(val);
                    syncSearch(val);
                    document.getElementById('storesSection').scrollIntoView({ behavior: 'smooth' });
                    break;
                }
                case 'in-store-search':
                    handleInStoreSearch(e, form.dataset.storeId);
                    break;
                case 'review':
                    handleReviewSubmit(e);
                    break;
                case 'login':
                    handleLogin(e);
                    break;
                case 'register':
                    handleRegister(e);
                    break;
                case 'contact':
                    handleContactSubmit(e);
                    break;
                case 'report':
                    handleReportSubmit(e);
                    break;
            }
        });

        document.addEventListener('input', e => {
            const el = e.target;
            if (!(el instanceof HTMLElement)) return;
            if (el.dataset.searchSource) {
                handleSearchInput(el.value, el.dataset.searchSource);
                return;
            }
            if (el.dataset.inputAction === 'pass-strength') {
                updateStrength(el.value);
                return;
            }
            if (el.dataset.inputAction === 'admin-store-search' && window.VitrinAdmin) {
                window.VitrinAdmin.handleInput(el.dataset.inputAction, el);
            }
        });

        document.addEventListener('focusin', e => {
            const el = e.target;
            if (el instanceof HTMLElement && el.dataset.searchSource) {
                openAutocomplete(el.dataset.searchSource);
            }
        });

        document.addEventListener('change', e => {
            const el = e.target;
            if (!(el instanceof HTMLElement)) return;

            if (el.dataset.filterKey) {
                const key = el.dataset.filterKey;
                const fType = el.dataset.filterType;
                if (fType === 'float') updateFilter(key, parseFloat(el.value) || 0);
                else if (fType === 'bool') updateFilter(key, Boolean(el.checked));
                else updateFilter(key, el.value);
                return;
            }

            const changeAct = el.dataset.changeAction;
            if (!changeAct) return;

            if (changeAct.startsWith('admin-') && window.VitrinAdmin) {
                window.VitrinAdmin.handleChange(changeAct, el, e);
                return;
            }

            switch (changeAct) {
                case 'sort-stores':
                    state.visibleLimit = 24;
                    renderStores();
                    break;
                case 'review-sort':
                    state.reviewSort = el.value;
                    renderStoreModal();
                    break;
                case 'contact-type':
                    toggleSuggestUrlField();
                    break;
            }
        });

        document.addEventListener('keydown', e => {
            const activeEl = document.activeElement;
            if (activeEl instanceof HTMLElement && activeEl.dataset.searchSource) {
                if (handleAutocompleteKeydown(e, activeEl.dataset.searchSource)) return;
            }

            handleModalFocusTrap(e);

            const tag = (e.target && e.target.tagName) || '';
            const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (e.target && e.target.isContentEditable);

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                focusSmartSearch();
                return;
            }
            if (e.key === '/' && !isTyping) {
                e.preventDefault();
                focusSmartSearch();
                return;
            }
            if (e.key === 'Escape') {
                closeAllAutocompletes();
                if (modalStack.length) {
                    const topId = modalStack[modalStack.length - 1].id;
                    if (topId === 'storeModal') closeStoreModal();
                    else if (topId === 'adminOverlay' && window.VitrinAdmin) window.VitrinAdmin.closeAdminPanel();
                    else closeModal(topId);
                }
            }
        });
    }

    // ------------------------------------------------------------
    // 17. PUBLIC API FOR ADMIN MODULE & BOOTSTRAP
    // ------------------------------------------------------------
    window.VitrinApp = {
        state,
        t,
        saveLS,
        loadLS,
        escapeHtml,
        safeHttpsUrl,
        safeHexColor,
        randomHex,
        hashPassword,
        copyText,
        trLower,
        trFold,
        trMatches,
        faviconUrl,
        getBrandMonogram,
        renderStoreLogo,
        verifyLogosIn,
        fallbackImg,
        getTodayIso,
        isDealExpired,
        getActiveStoreDeals,
        formatPaymentMethod,
        formatFreeShippingObj,
        hydrateStores,
        getUser,
        isAdmin,
        getStoreStats,
        renderStars,
        getSvColorClass,
        showToast,
        updateDocumentTitle,
        applyTranslations,
        applySiteSettings,
        renderAll,
        renderStoreModal,
        openModal,
        closeModal,
        openAuthModal,
        registerModalOpen,
        registerModalClose,
        syncJsonLd
    };

    window.addEventListener('hashchange', handleHashRoute);
    window.addEventListener('popstate', handleHashRoute);

    window.addEventListener('DOMContentLoaded', async function () {
        hydrateStores();
        initEventDelegation();
        initPwa();

        const initialTheme = state.theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        applyTheme(initialTheme);
        await ensureSeedUsers();
        trackVisit();
        applyTranslations();
        applySiteSettings();
        renderAll();
        syncJsonLd();
        handleHashRoute();

        let mobSpyTick = false;
        window.addEventListener('scroll', () => {
            if (mobSpyTick || window.innerWidth >= 768) return;
            mobSpyTick = true;
            requestAnimationFrame(() => {
                const y = window.scrollY + 140;
                const dealsEl = document.getElementById('dealsSection');
                const catsEl = document.getElementById('categoriesSection');
                const storesEl = document.getElementById('storesSection');
                if (state.favOnly && storesEl && y >= storesEl.offsetTop) setMobileTab('favorites');
                else if (catsEl && y >= catsEl.offsetTop) setMobileTab('categories');
                else if (dealsEl && !dealsEl.classList.contains('hidden') && y >= dealsEl.offsetTop) setMobileTab('deals');
                else setMobileTab('explore');
                mobSpyTick = false;
            });
        }, { passive: true });
    });
})();
