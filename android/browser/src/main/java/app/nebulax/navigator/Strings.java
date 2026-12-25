package app.nebulax.navigator;

import java.util.HashMap;
import java.util.Map;

/** Words of the app's own menus, dialogs and messages, in the interface's language (the interface itself is web/src). */
final class Strings {
    private static final Map<String, String> TR = new HashMap<>();
    static {
        String[][] t = {
            { "Open link in new tab", "Bağlantıyı yeni sekmede aç" },
            { "Open link in incognito tab", "Bağlantıyı gizli sekmede aç" },
            { "Copy link address", "Bağlantı adresini kopyala" },
            { "Share link", "Bağlantıyı paylaş" },
            { "Download link", "Bağlantıyı indir" },
            { "Open image in new tab", "Resmi yeni sekmede aç" },
            { "Download image", "Resmi indir" },
            { "Copy image address", "Resim adresini kopyala" },
            { "Share image", "Resmi paylaş" },
            { "Copied", "Kopyalandı" },
            { "Open external application?", "Harici uygulama açılsın mı?" },
            { "This page wants to open {url} in another application.", "Bu sayfa {url} adresini başka bir uygulamada açmak istiyor." },
            { "Open", "Aç" },
            { "Cancel", "İptal" },
            { "No app can open this link", "Bu bağlantıyı açabilecek uygulama yok" },
            { "This site has no HTTPS version, so it was opened over HTTP (not encrypted).", "Bu sitenin HTTPS sürümü yok; HTTP ile açıldı (şifrelenmemiş)." },
            { "Pop-up blocked on {host}", "{host} sitesinde açılır pencere engellendi" },
            { "The page stopped working (the page's process ended). Reload to try again.", "Sayfa çalışmayı durdurdu (sayfanın işlemi sona erdi). Yeniden denemek için yenileyin." },
            { "The download was interrupted.", "İndirme yarıda kesildi." },
            { "This file cannot be downloaded.", "Bu dosya indirilemez." },
            { "Downloading {file}", "İndiriliyor: {file}" },
            { "No app can open this file", "Bu dosyayı açabilecek uygulama yok" },
            { "NEBULA X is now the default browser.", "NEBULA X artık varsayılan tarayıcı." },
            { "NEBULA X was not made the default browser.", "NEBULA X varsayılan tarayıcı yapılmadı." },
            { "Android's settings opened: choose NEBULA X Browser as the browser app there.", "Android ayarları açıldı: orada tarayıcı uygulaması olarak NEBULA X Tarayıcı'yı seçin." },
            { "Could not change the default browser", "Varsayılan tarayıcı değiştirilemedi" },
            { "Incognito tabs need a newer Android System WebView. Update it from Google Play.", "Gizli sekmeler için daha yeni bir Android System WebView gerekiyor. Google Play'den güncelleyin." },
            { "Incognito tabs are not available", "Gizli sekmeler kullanılamıyor" },
            { "Android did not allow NEBULA X to use this, so the site was told no.", "Android, NEBULA X'in buna erişmesine izin vermedi; siteye izin verilmedi." },
            { "Developer tools: open chrome://inspect in Chrome on a computer connected with USB.", "Geliştirici araçları: USB ile bağlı bir bilgisayarda Chrome'da chrome://inspect adresini açın." },
            { "Choose files", "Dosya seç" },
            { "This page can't be reached", "Bu sayfaya ulaşılamıyor" },
            { "The site's address could not be found. Check the address.", "Sitenin adresi bulunamadı. Adresi kontrol edin." },
            { "The site took too long to respond.", "Site çok uzun süre yanıt vermedi." },
            { "The site's certificate could not be verified; the connection was not opened, for your safety.", "Sitenin güvenlik sertifikası doğrulanamadı; güvenliğiniz için bağlantı açılmadı." },
            { "You are offline.", "İnternet bağlantısı yok." },
            { "Could not connect to the site.", "Siteye bağlanılamadı." },
            { "Try again", "Yeniden dene" },
            { "Printing is not available", "Yazdırma kullanılamıyor" },
            { "Close", "Kapat" },
            { "Copy", "Kopyala" },
            { "The page engine keeps stopping", "Sayfa motoru sürekli duruyor" },
            { "Android System WebView ({v}) stopped working several times. Update \"Android System WebView\" and \"Google Chrome\" from Google Play, then open NEBULA X again.", "Android System WebView ({v}) birkaç kez çalışmayı durdurdu. Google Play'den \"Android System WebView\" ve \"Google Chrome\" uygulamalarını güncelleyin, sonra NEBULA X'i yeniden açın." },
            { "NEBULA X closed unexpectedly last time", "NEBULA X geçen sefer beklenmedik şekilde kapandı" },
            { "Copy the details below and send them to the developer so the problem can be fixed.", "Sorunun düzeltilebilmesi için aşağıdaki ayrıntıları kopyalayıp geliştiriciye gönderin." },
        };
        for (String[] p : t) TR.put(p[0], p[1]);
    }

    static volatile String lang = "tr";

    static String t(String key, String... vars) {
        String s = "tr".equals(lang) ? TR.getOrDefault(key, key) : key;
        for (int i = 0; i + 1 < vars.length; i += 2) s = s.replace("{" + vars[i] + "}", vars[i + 1]);
        return s;
    }

    private Strings() {}
}
