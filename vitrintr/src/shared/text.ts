// Türkçe duyarlı metin işlemleri. Hem sunucu hem istemci aynı fonksiyonları kullanır.

const FOLD: Record<string, string> = {
  ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u',
};

/** Türkçe kurallarıyla küçük harfe çevirir (İ→i, I→ı). */
export function trLower(s: string): string {
  return String(s ?? '').toLocaleLowerCase('tr-TR');
}

/**
 * Arama için katlama: Türkçe küçük harf + aksan/özel harf kaldırma.
 * "İKEA" → "ikea", "Çiçek" → "cicek", "IŞIK" → "isik".
 */
export function fold(s: string): string {
  const lower = trLower(s).normalize('NFC');
  let out = '';
  for (const ch of lower) out += FOLD[ch] ?? ch;
  // Birleşik aksanları (ör. "i̇") temizle
  return out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Katlanmış metni kelimelere ayırır; noktalama ve boşlukları ayırıcı sayar. */
export function tokens(s: string): string[] {
  return fold(s).split(/[^a-z0-9]+/).filter(Boolean);
}

/** Damerau–Levenshtein (komşu yer değiştirme dahil) mesafesi; üst sınırla erken çıkar. */
export function editDistance(a: string, b: string, max = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = a.length, m = b.length;
  let prev2: number[] = new Array(m + 1).fill(0);
  let prev: number[] = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1).fill(0);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}

/** URL dostu kısa ad (slug). */
export function slugify(s: string): string {
  return fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

/** HTML kaçışı: sunucu şablonlarında her dinamik değer bundan geçer. */
export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
