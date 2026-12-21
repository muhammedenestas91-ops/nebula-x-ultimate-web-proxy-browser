package app.nebulax.browser;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * NEBULA X for Android: the NEBULA X web app in a full-screen WebView.
 * The browser itself (tabs, proxy engines, history, settings) is the same web app the
 * server serves; this shell adds what a WebView lacks on its own: downloads to the
 * Downloads folder, file uploads, full-screen video, the back button, "Share → NEBULA X"
 * and an offline screen. TLS errors are never bypassed.
 */
public class MainActivity extends Activity {
    private static final int FILE_CHOOSER = 1;
    private static final Pattern URL_IN_TEXT = Pattern.compile("https?://\\S+");

    private Uri appUri;
    private FrameLayout root;
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> fileCallback;
    private HandlerThread ioThread;
    private Handler io;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        appUri = Uri.parse(BuildConfig.NEBULA_URL);
        ioThread = new HandlerThread("nebula-downloads");
        ioThread.start();
        io = new Handler(ioThread.getLooper());

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#06080C"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#06080C"));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Edge-to-edge (Android 15+): keep the page clear of the status bar, navigation bar and keyboard.
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                int types = WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout();
                android.graphics.Insets i = insets.getInsets(types);
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        } else {
            root.setFitsSystemWindows(true);
        }

        configure(web);
        if (state != null) web.restoreState(state);
        if (state == null || web.getUrl() == null) web.loadUrl(startUrl(getIntent()));
    }

    private void configure(WebView w) {
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setBuiltInZoomControls(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        // Tabs are served from a separate content origin inside the app's page.
        cm.setAcceptThirdPartyCookies(w, true);

        w.setWebViewClient(new Client());
        w.setWebChromeClient(new Chrome());
        w.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> download(url, userAgent, contentDisposition, mimeType));
    }

    // ---------------------------------------------------------------- navigation

    private String startUrl(Intent intent) {
        String shared = sharedText(intent);
        if (shared == null) return appUri.toString();
        return appUri.buildUpon().appendQueryParameter("open", shared).build().toString();
    }

    private static String sharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null) return null;
        Matcher m = URL_IN_TEXT.matcher(text);
        String value = m.find() ? m.group() : text.toString().trim();
        return value.isEmpty() ? null : value;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (sharedText(intent) != null) web.loadUrl(startUrl(intent));
    }

    private boolean isAppPage(Uri u) {
        return "https".equals(u.getScheme()) && appUri.getHost() != null && appUri.getHost().equalsIgnoreCase(u.getHost());
    }

    private void openOutside(Uri u) {
        try {
            Intent i;
            if ("intent".equals(u.getScheme())) {
                i = Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
            } else {
                i = new Intent(Intent.ACTION_VIEW, u);
            }
            startActivity(i);
        } catch (ActivityNotFoundException | java.net.URISyntaxException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show();
        }
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            if (!req.isForMainFrame()) return false; // tabs navigate inside the app's frames
            Uri u = req.getUrl();
            if (isAppPage(u)) return false;
            if ("about".equals(u.getScheme()) || "data".equals(u.getScheme()) || "blob".equals(u.getScheme())) return false;
            openOutside(u);
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) showOffline(err.getDescription() == null ? "" : err.getDescription().toString());
        }
        // onReceivedSslError is deliberately not overridden: the default cancels the load.
    }

    private void showOffline(String detail) {
        String html = "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#06080c;color:#e8eef6;font:16px system-ui;text-align:center}"
                + "div{max-width:22rem;padding:24px}h1{font-size:20px}p{color:#9aa7b8;font-size:14px}"
                + "a{display:inline-block;margin-top:12px;padding:12px 22px;border-radius:999px;color:#fff;text-decoration:none;"
                + "background:linear-gradient(120deg,#8b5cf6,#00d4ff 60%,#ff0080)}small{color:#5c6878}</style>"
                + "<div><h1>" + esc(getString(R.string.offline_title)) + "</h1><p>" + esc(getString(R.string.offline_body)) + "</p>"
                + "<a href='" + esc(appUri.toString()) + "'>" + esc(getString(R.string.retry)) + "</a><p><small>" + esc(detail) + "</small></p></div>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;").replace("\"", "&quot;");
    }

    // ---------------------------------------------------------------- chrome: uploads, full screen, permissions

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_CHOOSER);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                callback.onReceiveValue(null);
                return false;
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null) { callback.onCustomViewHidden(); return; }
            customView = view;
            customViewCallback = callback;
            root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController c = getWindow().getInsetsController();
                if (c != null) {
                    c.hide(WindowInsets.Type.systemBars());
                    c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
            }
        }

        @Override
        public void onHideCustomView() { exitFullscreen(); }

        // Camera, microphone and location are not granted to proxied sites from this app.
        @Override
        public void onPermissionRequest(PermissionRequest request) { request.deny(); }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) { callback.invoke(origin, false, false); }
    }

    private void exitFullscreen() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        if (customViewCallback != null) customViewCallback.onCustomViewHidden();
        customViewCallback = null;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.show(WindowInsets.Type.systemBars());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (customView != null) { exitFullscreen(); return; }
        // Goes back inside the open tab, or closes the tab grid / menu (the web app keeps a history entry for them).
        if (web.canGoBack()) { web.goBack(); return; }
        super.onBackPressed();
    }

    // ---------------------------------------------------------------- downloads

    private void download(String url, String userAgent, String contentDisposition, String mimeType) {
        if (url.startsWith("blob:")) { saveBlob(url, mimeType); return; }
        if (!url.startsWith("https://")) return;
        String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) r.addRequestHeader("Cookie", cookies);
            if (userAgent != null) r.addRequestHeader("User-Agent", userAgent);
            r.setMimeType(mimeType);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, getString(R.string.download_started, name), Toast.LENGTH_SHORT).show();
        } catch (RuntimeException e) {
            Toast.makeText(this, getString(R.string.download_failed, name), Toast.LENGTH_LONG).show();
        }
    }

    /**
     * The web app streams a download through the proxy into a blob: URL. Hand the blob over
     * through a private message channel that only the app's own top-level page receives
     * (proxied sites in the tab frames never get the port), in 512 KB pieces with an ack each.
     */
    private void saveBlob(String blobUrl, String mimeType) {
        String token = UUID.randomUUID().toString();
        String js = "(function(){var u=" + JSONObject.quote(blobUrl) + ",t=" + JSONObject.quote(token) + ";"
                + "function h(e){if(e.data!==t||!e.ports||!e.ports[0])return;window.removeEventListener('message',h);var p=e.ports[0];run(p).catch(function(x){p.postMessage('X|'+(x&&x.message||x));});}"
                + "window.addEventListener('message',h);"
                + "async function run(p){var b=await (await fetch(u)).blob();var n=(window.__nxBlobNames&&window.__nxBlobNames.get(u))||'download';"
                + "var ack;p.onmessage=function(){if(ack){var a=ack;ack=null;a();}};"
                + "p.postMessage('B|'+(b.type||'')+'|'+n);"
                + "for(var o=0;o<b.size;o+=524288){var d=await new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result).split(',')[1]||'');};r.onerror=function(){rej(r.error);};r.readAsDataURL(b.slice(o,o+524288));});"
                + "await new Promise(function(res){ack=res;p.postMessage('C|'+d);});}"
                + "p.postMessage('E');}})();";
        web.evaluateJavascript(js, ignored -> {
            WebMessagePort[] ports = web.createWebMessageChannel();
            ports[0].setWebMessageCallback(new BlobReceiver(ports[0], mimeType), io);
            web.postWebMessage(new WebMessage(token, new WebMessagePort[]{ports[1]}), Uri.parse(appUri.getScheme() + "://" + appUri.getEncodedAuthority()));
        });
    }

    private class BlobReceiver extends WebMessagePort.WebMessageCallback {
        private final WebMessagePort port;
        private final String fallbackMime;
        private Uri item;
        private OutputStream out;
        private String name = "download";

        BlobReceiver(WebMessagePort port, String fallbackMime) { this.port = port; this.fallbackMime = fallbackMime; }

        @Override
        public void onMessage(WebMessagePort p, WebMessage message) {
            String data = message.getData();
            if (data == null || data.isEmpty()) return;
            try {
                switch (data.charAt(0)) {
                    case 'B': begin(data); break;
                    case 'C':
                        if (out == null) throw new IllegalStateException("no file");
                        out.write(Base64.decode(data.substring(2), Base64.DEFAULT));
                        port.postMessage(new WebMessage("A"));
                        break;
                    case 'E': finish(true, null); break;
                    default: finish(false, data.length() > 2 ? data.substring(2) : null); break;
                }
            } catch (Exception e) {
                finish(false, e.getMessage());
            }
        }

        private void begin(String data) throws Exception {
            String[] parts = data.split("\\|", 3);
            String mime = parts.length > 1 && !parts[1].isEmpty() ? parts[1] : (fallbackMime == null || fallbackMime.isEmpty() ? "application/octet-stream" : fallbackMime);
            name = sanitize(parts.length > 2 ? parts[2] : "download");
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            ContentResolver cr = getContentResolver();
            item = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (item == null) throw new IllegalStateException("cannot create file");
            out = cr.openOutputStream(item);
            runOnUiThread(() -> Toast.makeText(MainActivity.this, getString(R.string.download_started, name), Toast.LENGTH_SHORT).show());
        }

        private void finish(boolean ok, String error) {
            ContentResolver cr = getContentResolver();
            try { if (out != null) out.close(); } catch (Exception ignored) { ok = false; }
            out = null;
            if (item != null) {
                if (ok) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.IS_PENDING, 0);
                    cr.update(item, v, null, null);
                } else {
                    cr.delete(item, null, null);
                }
            }
            item = null;
            port.close();
            final boolean success = ok;
            runOnUiThread(() -> Toast.makeText(MainActivity.this,
                    success ? getString(R.string.download_done, name) : getString(R.string.download_failed, name + (error != null ? " (" + error + ")" : "")),
                    Toast.LENGTH_LONG).show());
        }
    }

    private static String sanitize(String n) {
        String s = n.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (s.isEmpty() || s.equals(".") || s.equals("..")) s = "download";
        return s.length() > 120 ? s.substring(0, 120) : s;
    }

    // ---------------------------------------------------------------- lifecycle

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        ioThread.quitSafely();
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}
