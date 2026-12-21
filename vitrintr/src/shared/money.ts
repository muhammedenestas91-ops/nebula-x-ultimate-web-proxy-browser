// Para hesabı her zaman tam sayı kuruş (1 TL = 100 kuruş) ile yapılır; kayan nokta kullanılmaz.

export type Kurus = number;

export function assertKurus(n: number): Kurus {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Geçersiz kuruş değeri: ${n}`);
  return n;
}

/**
 * Kullanıcının yazdığı tutarı kuruşa çevirir. "1.200", "1200", "1.200,50", "999,99", "1200.5" kabul edilir.
 * Belirsiz veya geçersizse null döner.
 */
export function parseTlToKurus(input: string): Kurus | null {
  let s = String(input ?? '').trim().replace(/\s|TL|₺/gi, '');
  if (!s) return null;
  if (!/^[0-9.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart: string, fracPart = '';
  if (lastComma >= 0 && lastComma > lastDot) {
    // Türkçe biçim: virgül ondalık ayırıcı
    intPart = s.slice(0, lastComma).replace(/\./g, '');
    fracPart = s.slice(lastComma + 1);
  } else if (lastDot >= 0) {
    const after = s.slice(lastDot + 1);
    if (after.length === 3 && (s.match(/\./g) || []).length >= 1 && lastComma < 0) {
      // "1.200" → binlik ayırıcı
      intPart = s.replace(/\./g, '');
    } else {
      intPart = s.slice(0, lastDot).replace(/[.,]/g, '');
      fracPart = after;
    }
  } else {
    intPart = s;
  }
  if (!/^\d+$/.test(intPart || '0') || !/^\d{0,2}$/.test(fracPart)) return null;
  const k = Number(intPart || '0') * 100 + Number((fracPart + '00').slice(0, 2));
  return Number.isSafeInteger(k) ? k : null;
}

export function formatKurus(k: Kurus, lang: 'tr' | 'en' = 'tr'): string {
  const tl = k / 100;
  const hasFrac = k % 100 !== 0;
  return new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-US', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: hasFrac ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(tl);
}

/** Yüzde indirim: baz puan (bp, %1 = 100 bp) ile; sonuç aşağı yuvarlanır (müşteri lehine abartmaz). */
export function percentOf(amount: Kurus, basisPoints: number): Kurus {
  return Math.floor((amount * basisPoints) / 10000);
}
