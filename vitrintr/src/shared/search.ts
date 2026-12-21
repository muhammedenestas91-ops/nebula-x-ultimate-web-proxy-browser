/** Türkçe küçük harfe çevirip aksanları katlar: İKEA → ikea, ÇİÇEK → cicek, IŞIK → isik. */
export function fold(s: string): string {
  return s.replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
}
export const tokens = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Komşu harf değişimini de sayan düzenleme uzaklığı; max aşılırsa max+1. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let pp: number[] = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j]! + 1, c[j - 1]! + 1, p[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2]! + 1);
      c[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    pp = p; p = c;
  }
  return p[b.length]!;
}

export interface SearchDoc { id: string; name: string; nameTokens: string[]; tagTokens: Set<string>; tagList: string[] }
export function makeDoc(id: string, name: string, domain: string, tagText: string[]): SearchDoc {
  const nameTokens = tokens(name);
  const tag = new Set(tagText.flatMap(tokens));
  return { id, name: fold(name).replace(/[^a-z0-9]+/g, ' ').trim(), nameTokens: [...nameTokens, ...tokens(domain).filter((t) => !['www', 'com', 'tr', 'net', 'org', 'shop'].includes(t))], tagTokens: tag, tagList: [...tag] };
}

/** Sıra: tam ad > ad başlangıcı > ad içi sözcük > etiket/kategori. 0 = eşleşme yok. */
function exactScore(doc: SearchDoc, q: string, qt: string[]): number {
  if (doc.name === q || doc.name.replaceAll(' ', '') === q.replaceAll(' ', '')) return 1000;
  if (doc.name.startsWith(q)) return 900;
  let total = 0;
  for (const t of qt) {
    if (doc.nameTokens.some((n) => n.startsWith(t))) total += 700;
    else if (t.length >= 4 && doc.nameTokens.some((n) => n.includes(t))) total += 500;
    else if (doc.tagTokens.has(t)) total += 400;
    else if (t.length >= 3 && doc.tagList.some((n) => n.startsWith(t))) total += 300;
    else return 0; // Her sözcük bir yerde karşılık bulmalı.
  }
  return total / qt.length;
}
function fuzzyScore(doc: SearchDoc, qt: string[]): number {
  let total = 0;
  for (const t of qt) {
    const max = t.length >= 8 ? 2 : t.length >= 4 ? 1 : 0;
    let best = 0;
    const test = (n: string, base: number) => {
      if (n === t) { best = Math.max(best, base + 50); return; }
      if (!max || n.length < 4) return;
      const d = Math.min(distance(t, n, max), n.length > t.length ? distance(t, n.slice(0, t.length), max) : max + 1);
      if (d <= max) best = Math.max(best, base - d * 20);
    };
    doc.nameTokens.forEach((n) => test(n, 200));
    doc.tagList.forEach((n) => test(n, 100));
    if (!best) return 0;
    total += best;
  }
  return total / qt.length;
}

export interface SearchResult { scores: Map<string, number>; fuzzy: boolean }
/** Yaklaşık eşleşme ancak kesin eşleşme hiç yoksa denenir; böylece ilgisiz sonuç karışmaz. */
export function search(docs: Iterable<SearchDoc>, query: string): SearchResult {
  const qt = tokens(query).slice(0, 8);
  const q = qt.join(' ');
  const scores = new Map<string, number>();
  if (!q) return { scores, fuzzy: false };
  const all = [...docs];
  for (const d of all) { const s = exactScore(d, q, qt); if (s) scores.set(d.id, s); }
  if (scores.size) return { scores, fuzzy: false };
  for (const d of all) { const s = fuzzyScore(d, qt); if (s) scores.set(d.id, s); }
  return { scores, fuzzy: scores.size > 0 };
}
