/** Words used by the app's own menus and dialogs (the interface itself is translated in web/src/lib/i18n.tr.ts). */
const TR: Record<string, string> = {
  "Back": "Geri",
  "Forward": "İleri",
  "Reload": "Yenile",
  "Open link in new tab": "Bağlantıyı yeni sekmede aç",
  "Open link in incognito tab": "Bağlantıyı gizli sekmede aç",
  "Copy link address": "Bağlantı adresini kopyala",
  "Save link as…": "Bağlantıyı farklı kaydet…",
  "Open image in new tab": "Resmi yeni sekmede aç",
  "Save image as…": "Resmi farklı kaydet…",
  "Copy image": "Resmi kopyala",
  "Copy image address": "Resim adresini kopyala",
  "Copy": "Kopyala",
  "Cut": "Kes",
  "Paste": "Yapıştır",
  "Undo": "Geri al",
  "Redo": "Yinele",
  "Select all": "Tümünü seç",
  "Search the web for “{q}”": "Web'de “{q}” ara",
  "Add to dictionary": "Sözlüğe ekle",
  "Save page as…": "Sayfayı farklı kaydet…",
  "Print…": "Yazdır…",
  "View page source": "Sayfa kaynağını görüntüle",
  "Inspect": "İncele",
  "Picture in picture": "Resim içinde resim",
  "Loop": "Döngü",
  "Show controls": "Denetimleri göster",
  "Open external application?": "Harici uygulama açılsın mı?",
  "This page wants to open {url} in another application.": "Bu sayfa {url} adresini başka bir uygulamada açmak istiyor.",
  "Open": "Aç",
  "Cancel": "İptal",
  "This site has no HTTPS version, so it was opened over HTTP (not encrypted).": "Bu sitenin HTTPS sürümü yok; HTTP ile açıldı (şifrelenmemiş).",
  "Windows settings opened: choose NEBULA X as the web browser there.": "Windows ayarları açıldı: orada web tarayıcısı olarak NEBULA X'i seçin.",
  "NEBULA X is now the default browser.": "NEBULA X artık varsayılan tarayıcı.",
  "The page stopped working (the page's process ended). Reload to try again.": "Sayfa çalışmayı durdurdu (sayfanın işlemi sona erdi). Yeniden denemek için yenileyin.",
  "Pop-up blocked on {host}": "{host} sitesinde açılır pencere engellendi",
  "The download was interrupted.": "İndirme yarıda kesildi.",
  "Save video as…": "Videoyu farklı kaydet…",
  "Could not save the page": "Sayfa kaydedilemedi",
  "Could not change the default browser": "Varsayılan tarayıcı değiştirilemedi",
};

let lang: "tr" | "en" = "tr";
export function setLang(l: string) { lang = l === "en" ? "en" : "tr"; }
export function t(key: string, vars: Record<string, string> = {}): string {
  const s = lang === "tr" ? TR[key] ?? key : key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
}
