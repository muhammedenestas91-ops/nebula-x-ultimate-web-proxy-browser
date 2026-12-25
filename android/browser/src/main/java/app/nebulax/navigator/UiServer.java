package app.nebulax.navigator;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Serves the NEBULA X interface to its WebView from the app's assets at https://appassets.androidplatform.net/ (a
 * secure origin of its own that no website shares), and the page icons it shows (/__icon?u=…), fetched by the app
 * without cookies. Nothing else is reachable from the interface.
 */
final class UiServer {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    static final String INDEX = ORIGIN + "/index.html";
    private static final String CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; media-src 'self' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'";
    private static final Pattern ICON_TYPE = Pattern.compile("^image/(png|x-icon|vnd\\.microsoft\\.icon|svg\\+xml|gif|jpeg|webp|avif)$");
    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html"); MIME.put("js", "text/javascript"); MIME.put("css", "text/css"); MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png"); MIME.put("woff2", "font/woff2"); MIME.put("woff", "font/woff"); MIME.put("json", "application/json");
        MIME.put("ico", "image/x-icon"); MIME.put("jpg", "image/jpeg"); MIME.put("webp", "image/webp"); MIME.put("txt", "text/plain");
    }

    private final AssetManager assets;
    private final String userAgent;
    private final Map<String, byte[]> icons = new LinkedHashMap<String, byte[]>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, byte[]> e) { return size() > 300; }
    };
    private final Map<String, String> iconTypes = new HashMap<>();

    UiServer(AssetManager assets, String userAgent) { this.assets = assets; this.userAgent = userAgent; }

    private static WebResourceResponse status(int code, String reason) {
        return new WebResourceResponse("text/plain", "utf-8", code, reason, new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    /** Runs on a WebView background thread. */
    WebResourceResponse serve(Uri uri) {
        if (!"https".equals(uri.getScheme()) || !HOST.equals(uri.getHost())) return status(403, "Forbidden");
        String path = uri.getPath() == null ? "/" : uri.getPath();
        if (path.equals("/__icon")) return icon(uri.getQueryParameter("u"), "1".equals(uri.getQueryParameter("i")));
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        for (String seg : path.split("/")) if (seg.equals("..") || seg.startsWith(".")) return status(404, "Not Found");
        try {
            InputStream in = assets.open("ui" + path);
            String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";
            Map<String, String> h = new HashMap<>();
            if (path.equals("/index.html")) { h.put("Content-Security-Policy", CSP); h.put("Cache-Control", "no-cache"); }
            else if (path.startsWith("/assets/")) h.put("Cache-Control", "max-age=31536000, immutable");
            return new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("json") || mime.endsWith("svg+xml") ? "utf-8" : null, 200, "OK", h, in);
        } catch (IOException e) {
            return status(404, "Not Found");
        }
    }

    private WebResourceResponse icon(String src, boolean incognito) {
        if (src == null || src.length() > 2048 || !(src.startsWith("https://") || src.startsWith("http://"))) return status(400, "Bad Request");
        byte[] body;
        String type;
        synchronized (icons) { body = icons.get(src); type = iconTypes.get(src); }
        if (body == null) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(src).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setInstanceFollowRedirects(true);
                c.setUseCaches(false);
                c.setRequestProperty("User-Agent", userAgent);
                c.setRequestProperty("Accept", "image/avif,image/webp,image/*,*/*;q=0.8");
                if (c.getResponseCode() != 200) return status(404, "Not Found");
                String ct = c.getContentType() == null ? "" : c.getContentType().split(";")[0].trim().toLowerCase(Locale.ROOT);
                if (!ICON_TYPE.matcher(ct).matches()) return status(404, "Not Found");
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = c.getInputStream()) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); if (out.size() > 512 * 1024) return status(413, "Too Large"); }
                }
                body = out.toByteArray();
                type = ct;
                if (!incognito) synchronized (icons) { icons.put(src, body); iconTypes.put(src, ct); if (iconTypes.size() > 400) iconTypes.keySet().retainAll(icons.keySet()); }
            } catch (Exception e) {
                return status(404, "Not Found");
            } finally { if (c != null) c.disconnect(); }
        }
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "max-age=86400");
        // SVG icons are shown only as <img> (no scripts run there) and with a locked-down policy.
        h.put("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
        return new WebResourceResponse(type, null, 200, "OK", h, new ByteArrayInputStream(body));
    }
}
