const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const TITLES: Record<string, string> = {
  blocked_target: "Destination blocked",
  invalid_url: "Invalid address",
  context_expired: "Session renewed",
  dns: "Site not found",
  timeout: "Connection timed out",
  connect: "Could not connect",
  tls: "Secure connection failed",
  circuit_open: "Site temporarily unreachable",
  rate_limited: "Too many requests",
  too_large: "Request too large",
  upstream: "Connection error",
};
const HINTS: Record<string, string> = {
  context_expired: "The server restarted and this tab's session ended. NEBULA X reopens the page; if it does not, press Try again.",
  blocked_target: "NEBULA X refuses to connect to local, private or reserved network addresses (SSRF protection).",
  dns: "The domain name could not be resolved. Check the spelling.",
  timeout: "The site took too long to respond. It may be overloaded or blocking this server's network.",
  connect: "The connection was refused or reset by the remote server.",
  tls: "The site's TLS certificate could not be verified, so the connection was not made.",
  circuit_open: "Recent requests to this site failed repeatedly; NEBULA X is pausing briefly before trying again instead of retrying forever.",
  rate_limited: "This NEBULA X server is limiting request rate for your session. Wait a moment.",
};

const TITLES_TR: Record<string, string> = {
  blocked_target: "Hedef engellendi",
  invalid_url: "Geçersiz adres",
  context_expired: "Oturum yenilendi",
  dns: "Site bulunamadı",
  timeout: "Bağlantı zaman aşımına uğradı",
  connect: "Bağlanılamadı",
  tls: "Güvenli bağlantı kurulamadı",
  circuit_open: "Siteye geçici olarak ulaşılamıyor",
  rate_limited: "Çok fazla istek",
  too_large: "İstek çok büyük",
  upstream: "Bağlantı hatası",
};
const HINTS_TR: Record<string, string> = {
  context_expired: "Sunucu yeniden başladı ve bu sekmenin oturumu sona erdi. NEBULA X sayfayı yeniden açıyor; açılmazsa Tekrar dene'ye basın.",
  blocked_target: "NEBULA X yerel, özel veya ayrılmış ağ adreslerine bağlanmayı reddeder (SSRF koruması).",
  dns: "Alan adı çözümlenemedi. Yazımı kontrol edin.",
  timeout: "Site yanıt vermekte çok gecikti. Aşırı yüklü olabilir ya da bu sunucunun ağını engelliyor olabilir.",
  connect: "Bağlantı uzak sunucu tarafından reddedildi veya sıfırlandı.",
  tls: "Sitenin TLS sertifikası doğrulanamadığı için bağlantı kurulmadı.",
  circuit_open: "Bu siteye yapılan son istekler art arda başarısız oldu; NEBULA X sonsuza kadar denemek yerine kısa bir süre bekliyor.",
  rate_limited: "Bu NEBULA X sunucusu oturumunuz için istek hızını sınırlıyor. Biraz bekleyin.",
};
const UI = {
  en: { error: "Error", details: "Details", code: "Error code", retry: "Try again" },
  tr: { error: "Hata", details: "Ayrıntılar", code: "Hata kodu", retry: "Tekrar dene" },
};

/** Language for server-rendered pages: the UI's `nx_lang` cookie, else the browser's Accept-Language. */
export function pageLang(headers: { cookie?: string; "accept-language"?: string }, sessionLang?: "tr" | "en"): "tr" | "en" {
  const m = /(?:^|;\s*)nx_lang=(tr|en)\b/.exec(headers.cookie ?? "");
  if (m) return m[1] as "tr" | "en";
  if (sessionLang) return sessionLang;
  return /^\s*tr\b/i.test(headers["accept-language"] ?? "") ? "tr" : "en";
}

export function errorPage(kind: string, message: string, target: string | null, lang: "tr" | "en" = "en"): string {
  const ui = UI[lang];
  const title = (lang === "tr" ? TITLES_TR[kind] : TITLES[kind]) ?? ui.error;
  const hint = (lang === "tr" ? HINTS_TR[kind] : HINTS[kind]) ?? "";
  const payload = JSON.stringify({ __nx: "error", kind, message, url: target }).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#050509;color:#e5e7eb;font:15px/1.5 system-ui,sans-serif}
.c{max-width:560px;padding:32px;border:1px solid #8b5cf633;border-radius:16px;background:#0b0b14}
h1{margin:0 0 8px;font-size:22px;color:#fff}code{color:#00d4ff;word-break:break-all}p{color:#9ca3af}button{margin-top:12px;background:#8b5cf6;color:#fff;border:0;border-radius:8px;padding:8px 16px;font:inherit;cursor:pointer}</style></head>
<body><div class="c"><h1>${esc(title)}</h1><p>${esc(hint)}</p>${target ? `<p><code>${esc(target)}</code></p>` : ""}<p style="font-size:13px">${ui.details}: ${esc(message)} <br>${ui.code}: <code>${esc(kind)}</code></p>
<button onclick="location.reload()">${ui.retry}</button></div>
<script>try{parent!==window&&parent.postMessage(${payload},"*")}catch(e){}</script></body></html>`;
}
