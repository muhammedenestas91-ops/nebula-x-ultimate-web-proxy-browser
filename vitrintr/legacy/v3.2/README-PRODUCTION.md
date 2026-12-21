# VitrinTR v3 — Kurulum & Üretim Rehberi

## Dosya Yapısı (Ek Build Gerektirmeden Doğrudan Çalışır)
- `index.html` — Ana iskelet, SEO meta etiketleri, Schema.org JSON-LD (`WebSite` + 102 mağazalı `ItemList`) ve PWA bağlantıları
- `styles.css` — Tasarım token'ları, marka renkli mağaza kartları, odak (focus) stilleri ve karanlık tema
- `data.js` — 12 kategori, 102 zenginleştirilmiş mağaza (`brandColor`, `freeShippingLimit`, `paymentMethods`), 10 kampanya/kupon (8 aktif + 2 süresi dolmuş örnek), fiyat karşılaştırma motorları
- `app.js` — Fuzzy search (Damerau-Levenshtein + TR karakter desteği), klavyeli autocomplete, modal focus trap, kupon oylama/süre kontrolü, event delegation ve PWA kaydı
- `admin.js` — 9 sekmeli yönetici paneli (Analitik, CMS, Mağaza/Kategori/Kupon/Üye/Yorum/Gelen Kutusu/Yedekleme)
- `manifest.json` — PWA uygulama tanımı ve kısayollar
- `sw.js` — Çevrimdışı uygulama kabuğu (app shell) önbellekleme Service Worker'ı

## Netlify / Cloudflare Pages'a Yayınlama
Klasör içeriğini doğrudan Netlify Drop veya Cloudflare Pages'a sürükleyip bırakabilirsiniz. Hiçbir derleme (build) adımı zorunlu değildir; HTTPS altında Service Worker ve PWA otomatik devreye girer.

## İsteğe Bağlı: Tailwind CDN Yerine Üretim CSS Derleme (Tailwind CLI)
Projeyi tamamen CDN bağımsız üretim CSS'ine geçirmek için proje klasöründe şu adımları uygulayın:

```bash
npm init -y
npm install -D tailwindcss@3
npx tailwindcss init
```

1. `tailwind.config.js` dosyasını düzenleyin:
```js
module.exports = {
  darkMode: 'class',
  content: ['./index.html', './app.js', './admin.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', '"Inter"', 'system-ui', 'sans-serif']
      }
    }
  }
};
```

2. `input.css` oluşturun:
```css
@tailwind base;
@tailwind components;
@tailwind utilities;
@import './styles.css';
```

3. Sıkıştırılmış üretim CSS dosyasını derleyin:
```bash
npx tailwindcss -i ./input.css -o ./dist.css --minify
```

4. `index.html` içindeki `<script src="https://cdn.tailwindcss.com"></script>` ve `tailwind.config` bloğunu kaldırıp `<link rel="stylesheet" href="dist.css">` satırını ekleyin.
