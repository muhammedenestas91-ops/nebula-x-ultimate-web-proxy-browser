// Para her yerde tam sayı kuruş olarak tutulur.
export type Kurus = number;
export const MAX_KURUS = 1_000_000_000; // 10 milyon TL

/**
 * "1.200", "1.200,50", "1200.50", "1200" biçimlerini kuruşa çevirir. Belirsizse null döner.
 * Tek nokta ve ardından tam üç hane varsa Türkçe binlik ayırıcı kabul edilir.
 */
export function parseTry(input: string): Kurus | null {
  const s = input.trim().replace(/\s|₺|TL|TRY/gi, '');
  let m: RegExpMatchArray | null;
  let lira: string, frac = '';
  if ((m = s.match(/^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/))) [lira, frac] = [m[1]!.replaceAll('.', ''), m[2] ?? ''];
  else if ((m = s.match(/^(\d+)\.(\d{1,2})$/))) [lira, frac] = [m[1]!, m[2]!];
  else return null;
  if (lira.length > 9) return null;
  const k = Number(lira) * 100 + Number(frac.padEnd(2, '0'));
  return k <= MAX_KURUS ? k : null;
}

export function formatTry(k: Kurus, lang: 'tr' | 'en'): string {
  const n = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(k / 100);
  return `${n} TL`;
}
/** Form alanına geri yazmak için. */
export const kurusToInput = (k: Kurus | null | undefined) => (k == null ? '' : k % 100 ? (k / 100).toFixed(2).replace('.', ',') : String(k / 100));
