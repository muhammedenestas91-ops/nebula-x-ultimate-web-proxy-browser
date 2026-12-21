// Bütün yayın ve geçerlilik kararları Europe/Istanbul takvimine göre verilir.
// Türkiye 2016'dan beri kalıcı UTC+3 kullanır; yine de sapma Intl üzerinden okunur, sabit yazılmaz.
export const TZ = 'Europe/Istanbul';
export const DAY = 86_400_000;

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function wall(ms: number) {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, utc: Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) };
}

/** Verilen anın İstanbul takvim günü (YYYY-AA-GG). */
export const istanbulDate = (ms: number) => wall(ms).date;

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Bir İstanbul gününün başladığı an (UTC ms). */
export function dayStart(date: string): number {
  if (!isDate(date)) throw new RangeError(`Geçersiz tarih: ${date}`);
  const guess = Date.parse(`${date}T00:00:00Z`);
  const offset = wall(guess).utc - guess;
  return guess - offset;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** "Son gün" dahil geçerlidir; veritabanındaki bitiş, ertesi günün başlangıcıdır (hariç). */
export const lastDayToEnd = (date: string) => dayStart(addDays(date, 1));
export const endToLastDay = (end: number) => istanbulDate(end - 1);

export function formatDate(ms: number, lang: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
}
export function formatDateTime(ms: number, lang: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
}
