// Yayın kararları Europe/Istanbul takvimine göre verilir. Saklama UTC ISO anlarıyla yapılır.
// Aralıklar: başlangıç dahil, bitiş hariç [startsAt, endsAt).

export const TZ = 'Europe/Istanbul';

/** Verilen anın İstanbul'daki takvim günü (YYYY-MM-DD). */
export function istanbulDate(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** İstanbul'un verilen andaki UTC farkı (dakika). Türkiye 2016'dan beri sabit +03:00, yine de hesaplanır. */
function istanbulOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** İstanbul'da verilen günün 00:00'ı (UTC ISO). */
export function istanbulStartOfDay(date: string): string {
  if (!isIsoDate(date)) throw new RangeError(`Geçersiz tarih: ${date}`);
  const guess = new Date(`${date}T00:00:00Z`);
  const off = istanbulOffsetMinutes(guess);
  return new Date(guess.getTime() - off * 60000).toISOString();
}

/** "Son geçerli gün" girişinden hariç bitiş anı: ertesi gün İstanbul 00:00. */
export function endExclusiveFromLastDay(lastDay: string): string {
  const d = new Date(`${lastDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return istanbulStartOfDay(d.toISOString().slice(0, 10));
}

/** Hariç bitiş anından kullanıcıya gösterilecek "son gün" (İstanbul). */
export function lastDayFromEndExclusive(endsAt: string): string {
  return istanbulDate(new Date(new Date(endsAt).getTime() - 1));
}

export function addDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * 86400000).toISOString();
}

export function formatDate(iso: string, lang: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}

export function formatDateTime(iso: string, lang: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}
