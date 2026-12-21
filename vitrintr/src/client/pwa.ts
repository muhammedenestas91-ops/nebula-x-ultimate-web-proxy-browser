// Servis çalışanı, kurulum düğmesi ve çevrimdışı bildirimi.
import { L } from './api.ts';
let installEvent: (Event & { prompt(): Promise<void> }) | null = null;

/** Çevrimdışıysa gösterilecek metin, bağlantı varsa null. */
export function offlineText(): string | null {
  if (navigator.onLine) return null;
  const at = Number(document.documentElement.dataset.cachedAt) || 0;
  return L('Bağlantı yok. ', 'You are offline. ') + (at
    ? L(`Bu sayfa ${new Date(at).toLocaleString('tr-TR')} tarihli kopyadır; koşullar ve kuponlar değişmiş olabilir.`, `This page is a copy from ${new Date(at).toLocaleString('en-GB')}; terms and coupons may have changed.`)
    : L('Koşullar ve kuponlar yeniden kontrol edilemiyor.', 'Terms and coupons cannot be re-checked.'));
}
export function initPwa(o: { onInstallable: (yes: boolean) => void; onUpdate: (reload: () => void) => void }) {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e as typeof installEvent; o.onInstallable(true); });
  addEventListener('appinstalled', () => { installEvent = null; o.onInstallable(false); });
  if (/iphone|ipad/i.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches) o.onInstallable(true);
  if (!('serviceWorker' in navigator)) return;
  let asked = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (asked) location.reload(); });
  navigator.serviceWorker.register('/sw.js').then((r) => {
    const offer = (w: ServiceWorker) => o.onUpdate(() => { asked = true; w.postMessage('skipWaiting'); });
    if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
  }).catch(() => { /* çevrimdışı destek olmadan da çalışır */ });
}
/** iOS'ta sistem istemi yoktur; false dönerse elle ekleme yolu anlatılır. */
export async function install(): Promise<boolean> { if (!installEvent) return false; await installEvent.prompt(); return true; }
