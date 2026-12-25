package app.nebulax.navigator;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.SearchManager;
import android.app.role.RoleManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.Process;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.CustomHeader;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import app.nebulax.navigator.adblock.PublicSuffix;

/**
 * NEBULA X browser for Android.
 *
 * The screen holds the NEBULA X interface (the same React app as the website, built with `--mode native`) in a
 * transparent WebView, and one system WebView per open tab under it. Pages open directly, without the proxy: the
 * interface reports where the page area is ("layout") and the app places the active tab's WebView exactly there.
 * The ad and tracker blocker, HTTPS-first, third-party cookie blocking, the pop-up blocker, downloads, permissions,
 * incognito profiles and the long-press menu run here. The commands and events are the desktop app's
 * (desktop/src/main.ts), so the interface works the same on both.
 *
 * Security: the interface lives on its own origin (https://appassets.androidplatform.net, served from the app) and is
 * the only web content that can send commands to the app; pages get only the small NxPage bridge of their own tab.
 * Certificate errors are never bypassed.
 */
public class MainActivity extends Activity {
    private static final String TAG = "NebulaX";
    private static final String PROFILE_WEB = "nx-web";
    private static final String PROFILE_INCOGNITO = "nx-incognito";
    private static final int REQ_FILE = 11, REQ_ROLE = 12, REQ_PERM_BASE = 100;
    private static final Object ASYNC = new Object();
    private static final Set<Integer> UPGRADE_FALLBACK = new HashSet<>(Arrays.asList(
        WebViewClient.ERROR_CONNECT, WebViewClient.ERROR_TIMEOUT, WebViewClient.ERROR_FAILED_SSL_HANDSHAKE, WebViewClient.ERROR_IO,
        WebViewClient.ERROR_UNKNOWN, WebViewClient.ERROR_BAD_URL));
    private static final Pattern URL_IN_TEXT = Pattern.compile("https?://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE);

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    private Stage stage;
    private WebView ui;
    private boolean uiReady = false;
    private final List<String> pendingUrls = new ArrayList<>();
    private UiServer uiServer;
    private Adblock adblock;
    private PublicSuffix psl;
    private Downloads downloads;
    private String pageJs = "";
    private boolean profiles, docStart, nativeMute;

    private final Map<String, Tab> tabs = new LinkedHashMap<>();
    private final Map<String, Tab> adoptable = new HashMap<>();
    private String activeId = null;
    private Rect holePx = null;
    private boolean layoutFullscreen = false;
    private boolean immersive = false;

    // Preferences the interface sends (kept so they apply from the first page after a restart).
    private SharedPreferences sp;
    private volatile boolean httpsUpgrade = true, block3p = true, gpc = true;
    private boolean clearOnExit = false;
    private final Set<String> httpOnly = Collections.synchronizedSet(new HashSet<>());
    private final Set<String> visited = Collections.synchronizedSet(new LinkedHashSet<>());
    private final Set<String> visitedIncognito = Collections.synchronizedSet(new LinkedHashSet<>());
    private boolean visitedDirty = false;

    private final Map<String, Consumer<Boolean>> permWaiting = new HashMap<>();
    private int permSeq = 0;
    private final Map<Integer, Consumer<Boolean>> androidPerm = new HashMap<>();
    private int androidPermSeq = 0;
    private ValueCallback<Uri[]> fileCallback;
    private int roleReply = -1;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private final Map<String, Object[]> pendingBlobs = new HashMap<>();
    private int blobSeq = 0;
    private long lastCpu = 0, lastWall = 0;

    // ------------------------------------------------------------------ tabs
    final class Tab {
        String id;
        WebView web;
        final boolean incognito;
        volatile String pageHost;
        volatile String navUrl;
        int blocked = 0;
        boolean blockedPending = false;
        boolean dark, muted, audible, picking;
        String[] upgraded; // { from (http), to (https) }
        JSONObject error;
        String errorUrl;
        boolean errorPage;
        int zoom = 100;
        String title = "";

        Tab(String id, boolean incognito) { this.id = id; this.incognito = incognito; }
    }

    private static String hostOf(String url) {
        try { String h = Uri.parse(url).getHost(); return h == null ? "" : h.toLowerCase(Locale.ROOT); } catch (Exception e) { return ""; }
    }

    private static boolean isLocalHost(String h) {
        return h.equals("localhost") || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".home.arpa")
            || h.endsWith(".internal") || h.matches("^[\\d.]+$") || h.contains(":") || !h.contains(".");
    }

    private Profile profile(boolean incognito) {
        return ProfileStore.getInstance().getOrCreateProfile(incognito ? PROFILE_INCOGNITO : PROFILE_WEB);
    }

    private CookieManager cookies(boolean incognito) {
        return profiles ? profile(incognito).getCookieManager() : CookieManager.getInstance();
    }

    private WebStorage storage(boolean incognito) {
        return profiles ? profile(incognito).getWebStorage() : WebStorage.getInstance();
    }

    private String siteOf(String host) { String d = psl.getDomain(host); return d != null ? d : host; }

    // ------------------------------------------------------------------ start
    /** An unexpected error is written down (on this device only) and shown at the next start, so it can be reported. */
    private void installCrashReport() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        final java.io.File file = new java.io.File(getFilesDir(), "last-crash.txt");
        Thread.setDefaultUncaughtExceptionHandler((thread, e) -> {
            try (java.io.PrintWriter w = new java.io.PrintWriter(new java.io.FileWriter(file))) {
                String ver = "?";
                try { ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) { /* keep */ }
                PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(this);
                w.println("NEBULA X " + ver + " | Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") | " + Build.MANUFACTURER + " " + Build.MODEL
                    + " | WebView " + (wv != null ? wv.versionName : "?") + " | thread " + thread.getName());
                e.printStackTrace(w);
            } catch (Throwable ignored) { /* nothing more can be done */ }
            if (previous != null) previous.uncaughtException(thread, e);
        });
        if (!file.exists()) return;
        String report;
        try { report = new String(java.nio.file.Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8); }
        catch (IOException e) { report = ""; }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
        if (report.length() > 6000) report = report.substring(0, 6000);
        final String text = report;
        main.post(() -> new AlertDialog.Builder(this)
            .setTitle(Strings.t("NEBULA X closed unexpectedly last time"))
            .setMessage(Strings.t("Copy the details below and send them to the developer so the problem can be fixed.") + "\n\n" + text)
            .setPositiveButton(Strings.t("Copy"), (d, w) -> copy(text))
            .setNegativeButton(Strings.t("Close"), null)
            .show());
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Strings.lang = getSharedPreferences("nebula", MODE_PRIVATE).getString("language", "tr");
        installCrashReport();
        sp = getSharedPreferences("nebula", MODE_PRIVATE);
        httpsUpgrade = sp.getBoolean("httpsUpgrade", true);
        block3p = sp.getBoolean("block3pCookies", true);
        gpc = sp.getBoolean("gpc", true);
        clearOnExit = sp.getBoolean("clearOnExit", false);
        Strings.lang = sp.getString("language", "tr");
        visited.addAll(sp.getStringSet("visited", Collections.emptySet()));

        profiles = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
        docStart = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        nativeMute = WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO);
        pageJs = readAsset("page.js");
        try { psl = new PublicSuffix(readAsset("public_suffix_list.dat")); } catch (Exception e) { psl = new PublicSuffix(""); }
        adblock = new Adblock(this, psl);
        adblock.setOnChange(() -> emit("adblock.changed", new JSONObject()));
        adblock.start();
        downloads = new Downloads(this, this::emit);
        if (profiles) {
            // Whatever an incognito profile kept from a run that ended abruptly is deleted before anything opens.
            try { ProfileStore.getInstance().deleteProfile(PROFILE_INCOGNITO); } catch (Exception ignored) { /* none */ }
            profile(false);
            applyGpcHeader();
        }
        if (clearOnExit) clearSiteData(false, null);

        Window w = getWindow();
        stage = new Stage(this);
        stage.setBackgroundColor(Color.parseColor("#06080C"));
        setContentView(stage);
        edgeToEdge(w);
        uiServer = new UiServer(getAssets(), WebSettings.getDefaultUserAgent(this));
        createUi();
        handleIntent(getIntent());
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) { return ""; }
    }

    private void edgeToEdge(Window w) {
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(false);
        else stage.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        // The interface and the page sit inside the system bars, the display cutout and the keyboard.
        stage.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
    }

    private boolean lightBars = false;

    private void applySystemBars() {
        View decor = getWindow().getDecorView();
        boolean hide = immersive || customView != null;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(lightBars ? light : 0, light);
            if (hide) { c.hide(WindowInsets.Type.systemBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); }
            else c.show(WindowInsets.Type.systemBars());
        } else {
            int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (lightBars) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if (hide) f |= View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION;
            decor.setSystemUiVisibility(f);
            stage.setSystemUiVisibility(f);
        }
    }

    // ------------------------------------------------------------------ the interface
    @SuppressWarnings("SetJavaScriptEnabled")
    private void createUi() {
        WebView v = new WebView(this);
        WebSettings s = v.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setTextZoom(100);
        v.setBackgroundColor(Color.TRANSPARENT);
        v.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(v, "NxAndroid", Collections.singleton(UiServer.ORIGIN), (view, msg, origin, isMainFrame, reply) -> {
                if (isMainFrame && UiServer.ORIGIN.equals(origin.toString().replaceAll("/$", "")) && msg.getData() != null) onUiMessage(msg.getData());
            });
        } else {
            // Older WebViews: the interface never leaves its own origin (navigation away is refused below).
            v.addJavascriptInterface(new Object() {
                @JavascriptInterface public void postMessage(String json) { main.post(() -> onUiMessage(json)); }
            }, "NxAndroid");
        }
        v.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (UiServer.HOST.equals(u.getHost())) {
                    try { return uiServer.serve(u); }
                    catch (Throwable e) { Log.w(TAG, "interface file failed", e); return null; }
                }
                String sc = u.getScheme();
                if ("data".equals(sc) || "blob".equals(sc)) return null;
                return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (UiServer.HOST.equals(u.getHost()) && "https".equals(u.getScheme())) return false;
                String url = u.toString();
                if (url.startsWith("http://") || url.startsWith("https://")) openUrl(url);
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) { uiReady = false; }
            @Override public void onPageFinished(WebView view, String url) {
                uiReady = true;
                for (String p : new ArrayList<>(pendingUrls)) emitOpenUrl(p);
                pendingUrls.clear();
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.w(TAG, "interface renderer gone, crashed=" + detail.didCrash());
                main.post(() -> {
                    if (ui != view) return;
                    ui = null;
                    stage.removeView(view);
                    view.destroy();
                    long now = SystemClock.elapsedRealtime();
                    uiCrashes.add(now);
                    while (!uiCrashes.isEmpty() && now - uiCrashes.get(0) > 120_000) uiCrashes.remove(0);
                    if (uiCrashes.size() >= 3) { showEngineError(); return; }
                    createUi();
                });
                return true;
            }
        });
        v.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) { return chooseFiles(cb, params); }
        });
        ui = v;
        stage.setUi(v);
        uiReady = false;
        v.loadUrl(UiServer.INDEX);
    }

    private final List<Long> uiCrashes = new ArrayList<>();

    /** The page engine keeps crashing: say so plainly (with what to do) instead of restarting it in a loop. */
    private void showEngineError() {
        PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(this);
        String ver = wv != null ? wv.versionName : "?";
        new AlertDialog.Builder(this)
            .setTitle(Strings.t("The page engine keeps stopping"))
            .setMessage(Strings.t("Android System WebView ({v}) stopped working several times. Update \"Android System WebView\" and \"Google Chrome\" from Google Play, then open NEBULA X again.", "v", ver))
            .setPositiveButton(Strings.t("Try again"), (d, w) -> { uiCrashes.clear(); createUi(); })
            .setNegativeButton(Strings.t("Close"), (d, w) -> finish())
            .setCancelable(false)
            .show();
    }

    private void postToUi(JSONObject m) {
        if (Looper.myLooper() != Looper.getMainLooper()) { main.post(() -> postToUi(m)); return; }
        if (ui == null) return;
        ui.evaluateJavascript("window.__nxNativeRecv&&window.__nxNativeRecv(" + m + ")", null);
    }

    void emit(String type, JSONObject data) {
        try {
            data.put("type", type);
            JSONObject m = new JSONObject();
            m.put("event", data);
            postToUi(m);
        } catch (JSONException ignored) { /* never */ }
    }

    private static JSONObject obj(Object... kv) {
        JSONObject o = new JSONObject();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            try { o.put((String) kv[i], kv[i + 1] == null ? JSONObject.NULL : kv[i + 1]); } catch (JSONException ignored) { /* never */ }
        }
        return o;
    }

    private void toast(String text, String kind) { emit("toast", obj("text", text, "kind", kind)); }

    private void reply(int id, Object result, String error) {
        JSONObject m = new JSONObject();
        try {
            m.put("id", id);
            if (error != null) m.put("error", error);
            else m.put("result", result == null ? JSONObject.NULL : result);
        } catch (JSONException ignored) { /* never */ }
        postToUi(m);
    }

    private void onUiMessage(String json) {
        int id = -1;
        try {
            JSONObject m = new JSONObject(json);
            id = m.optInt("id", -1);
            String cmd = m.optString("cmd", "");
            JSONObject args = m.optJSONObject("args");
            if (args == null) args = new JSONObject();
            Object r = command(id, cmd, args);
            if (r != ASYNC) reply(id, r, null);
        } catch (Exception e) {
            Log.w(TAG, "command failed", e);
            if (id >= 0) reply(id, null, String.valueOf(e.getMessage()));
        }
    }

    // ------------------------------------------------------------------ commands from the interface
    private Object command(int id, String cmd, JSONObject a) throws Exception {
        Tab tab = a.has("id") ? tabs.get(a.optString("id")) : null;
        WebView web = tab != null ? tab.web : null;
        switch (cmd) {
            case "app.info": {
                PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(this);
                String ver = "2.1.0";
                try { ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) { /* keep */ }
                return obj("platform", "android", "version", ver,
                    "engine", "Android System WebView " + (wv != null ? wv.versionName : "?"),
                    "os", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")",
                    "defaultBrowser", isDefaultBrowser(), "downloadsDir", "Download", "incognito", profiles);
            }
            case "app.lang": setLanguage(a.optString("lang")); return obj("ok", true);
            case "app.focusUI": if (ui != null && !ui.hasFocus()) ui.requestFocus(); return null;
            case "app.background": moveTaskToBack(true); return null;
            case "app.metrics": return metrics();
            case "app.setDefault": return setDefaultBrowser(id);
            case "app.theme": {
                String bg = a.optString("bg");
                if (bg.matches("^#[0-9a-fA-F]{6}$")) { int c = Color.parseColor(bg); stage.setBackgroundColor(c); getWindow().getDecorView().setBackgroundColor(c); }
                lightBars = a.optBoolean("light");
                applySystemBars();
                return null;
            }
            case "layout": applyLayout(a); return null;
            case "tab.create": {
                String tid = a.optString("id");
                if (tid.isEmpty() || tabs.containsKey(tid)) return null;
                createTab(tid, a.optString("url", ""), a.optBoolean("incognito"), a.optDouble("zoom", 1), a.optBoolean("dark"), a.optBoolean("muted"), a.optString("adopt", ""));
                return null;
            }
            case "tab.close": closeTab(a.optString("id")); return null;
            case "tab.closeAll": for (String k : new ArrayList<>(tabs.keySet())) closeTab(k); return null;
            case "tab.load": if (tab != null) load(tab, a.optString("url")); return null;
            case "tab.reload":
                if (tab != null) { if (tab.errorUrl != null && tab.error != null) load(tab, tab.errorUrl); else { tab.error = null; web.reload(); } }
                return null;
            case "tab.stop": if (web != null) web.stopLoading(); return null;
            case "tab.back": if (web != null && web.canGoBack()) web.goBack(); return null;
            case "tab.forward": if (web != null && web.canGoForward()) web.goForward(); return null;
            case "tab.zoom":
                if (tab != null) { tab.zoom = (int) Math.round(Math.min(Math.max(a.optDouble("factor", 1), 0.25), 5) * 100); web.getSettings().setTextZoom(tab.zoom); }
                return null;
            case "tab.find": {
                if (web == null) return null;
                String q = a.optString("q");
                if (q.isEmpty()) { web.clearMatches(); return null; }
                int step = a.optInt("step", 0);
                if (step == 0) web.findAllAsync(q); else web.findNext(step > 0);
                return null;
            }
            case "tab.findClear": if (web != null) web.clearMatches(); return null;
            case "tab.print": if (tab != null) print(tab); return null;
            case "tab.devtools":
                WebView.setWebContentsDebuggingEnabled(true);
                toast(Strings.t("Developer tools: open chrome://inspect in Chrome on a computer connected with USB."), "info");
                return null;
            case "tab.mute":
                if (tab != null) {
                    tab.muted = a.optBoolean("on");
                    if (nativeMute) WebViewCompat.setAudioMuted(web, tab.muted); else tool(tab, obj("cmd", "mute", "on", tab.muted));
                }
                return null;
            case "tab.dark": if (tab != null) { tab.dark = a.optBoolean("on"); tool(tab, obj("cmd", "dark", "on", tab.dark)); } return null;
            case "tab.reader": if (tab != null) tool(tab, obj("cmd", "reader", "lang", a.optString("lang"))); return null;
            case "tab.pick": if (tab != null) { tab.picking = true; tool(tab, obj("cmd", "pick", "lang", a.optString("lang"))); } return null;
            case "tab.capture": return tab != null ? capture(tab) : null;
            case "perm.answer": {
                Consumer<Boolean> w = permWaiting.remove(a.optString("reqId"));
                if (w != null) w.accept(a.optBoolean("allow"));
                return null;
            }
            case "download.start": {
                String url = a.optString("url");
                Tab t = activeId != null ? tabs.get(activeId) : null;
                startDownload(t, url, null, null, a.optBoolean("incognito"));
                return null;
            }
            case "download.cancel": downloads.cancel(a.optString("id")); return null;
            case "download.open": downloads.open(a.optString("id")); return null;
            case "download.show":
            case "download.openFolder": downloads.openFolder(); return null;
            case "privacy.settings": privacySettings(a); return null;
            case "privacy.cookies": {
                boolean inc = a.optBoolean("incognito");
                // WebView's profiles and cookie stores are taken on this (the UI) thread; only reading the cookies runs in the background.
                CookieManager cm = inc && (!profiles || ProfileStore.getInstance().getProfile(PROFILE_INCOGNITO) == null) ? null : cookies(inc);
                bg.execute(() -> {
                    JSONObject r;
                    try { r = cookieList(inc, cm); } catch (Throwable e) { Log.w(TAG, "cookie list failed", e); r = obj("total", 0, "domains", new JSONArray()); }
                    JSONObject out = r;
                    main.post(() -> reply(id, out, null));
                });
                return ASYNC;
            }
            case "privacy.clearCookies": {
                boolean inc = a.optBoolean("incognito");
                String domain = a.isNull("domain") ? null : a.optString("domain", null);
                clearCookies(inc, domain, () -> reply(id, obj("ok", true), null));
                return ASYNC;
            }
            case "privacy.clearAll":
                httpOnly.clear();
                synchronized (visited) { visited.clear(); }
                saveVisited();
                clearSiteData(false, () -> reply(id, obj("ok", true), null));
                if (profiles && !hasIncognitoTabs()) dropIncognito(0);
                return ASYNC;
            case "privacy.clearCache": clearCache(false); return obj("ok", true);
            case "privacy.dropIncognito": if (!hasIncognitoTabs()) dropIncognito(0); return obj("ok", true);
            case "adblock.set": {
                boolean on = a.optBoolean("enabled", true);
                List<String> allow = strings(a.optJSONArray("allow")), rules = strings(a.optJSONArray("rules"));
                bg.execute(() -> { adblock.setPrefs(on, allow, rules); JSONObject st = adblock.status(); main.post(() -> reply(id, obj("ok", true, "status", st), null)); });
                return ASYNC;
            }
            case "adblock.info": return obj("status", adblock.status(), "stats", adblock.stats());
            case "adblock.resetStats": adblock.resetStats(); return obj("ok", true);
            default: throw new IllegalArgumentException("unknown command " + cmd);
        }
    }

    private static List<String> strings(JSONArray arr) {
        List<String> out = new ArrayList<>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length() && i < 2000; i++) { Object o = arr.opt(i); if (o instanceof String) out.add((String) o); }
        return out;
    }

    private void setLanguage(String l) {
        Strings.lang = "en".equals(l) ? "en" : "tr";
        sp.edit().putString("language", Strings.lang).apply();
    }

    private void privacySettings(JSONObject a) {
        SharedPreferences.Editor e = sp.edit();
        if (a.has("httpsUpgrade")) { httpsUpgrade = a.optBoolean("httpsUpgrade"); e.putBoolean("httpsUpgrade", httpsUpgrade); }
        if (a.has("block3pCookies")) {
            block3p = a.optBoolean("block3pCookies");
            e.putBoolean("block3pCookies", block3p);
            for (Tab t : tabs.values()) cookies(t.incognito).setAcceptThirdPartyCookies(t.web, !block3p);
        }
        if (a.has("gpc")) { gpc = a.optBoolean("gpc"); e.putBoolean("gpc", gpc); applyGpcHeader(); }
        if (a.has("clearOnExit")) { clearOnExit = a.optBoolean("clearOnExit"); e.putBoolean("clearOnExit", clearOnExit); }
        if (a.has("language")) setLanguage(a.optString("language"));
        e.apply();
    }

    /** Global Privacy Control on every request, where this WebView lets the app add a header to all of them. */
    private void applyGpcHeader() {
        if (!profiles || !WebViewFeature.isFeatureSupported(WebViewFeature.CUSTOM_REQUEST_HEADERS)) return;
        for (boolean inc : new boolean[] { false, true }) {
            if (inc && ProfileStore.getInstance().getProfile(PROFILE_INCOGNITO) == null) continue;
            try {
                Profile p = profile(inc);
                p.clearCustomHeader("Sec-GPC");
                if (gpc) p.addCustomHeader(new CustomHeader("Sec-GPC", "1", Collections.singleton("*")));
            } catch (Throwable t) { Log.i(TAG, "custom headers not available: " + t); }
        }
    }

    private Map<String, String> loadHeaders() {
        Map<String, String> h = new HashMap<>();
        if (gpc) h.put("Sec-GPC", "1");
        return h;
    }

    // ------------------------------------------------------------------ layout: where the active page goes
    private void applyLayout(JSONObject a) {
        float dpr = (float) a.optDouble("dpr", getResources().getDisplayMetrics().density);
        if (!(dpr > 0)) dpr = getResources().getDisplayMetrics().density;
        activeId = a.isNull("tabId") ? null : a.optString("tabId", null);
        JSONObject h = a.optJSONObject("hole");
        holePx = h == null ? null : new Rect(Math.round((float) h.optDouble("x") * dpr), Math.round((float) h.optDouble("y") * dpr),
            Math.round((float) (h.optDouble("x") + h.optDouble("w")) * dpr), Math.round((float) (h.optDouble("y") + h.optDouble("h")) * dpr));
        stage.overlays.clear();
        JSONArray ov = a.optJSONArray("overlays");
        if (ov != null) for (int i = 0; i < ov.length(); i++) {
            JSONObject r = ov.optJSONObject(i);
            if (r != null) stage.overlays.add(new Rect(Math.round((float) r.optDouble("x") * dpr), Math.round((float) r.optDouble("y") * dpr),
                Math.round((float) (r.optDouble("x") + r.optDouble("w")) * dpr), Math.round((float) (r.optDouble("y") + r.optDouble("h")) * dpr)));
        }
        boolean fs = a.optBoolean("fullscreen");
        if (fs != layoutFullscreen) { layoutFullscreen = fs; immersive = fs; applySystemBars(); }
        placePages();
    }

    private void placePages() {
        Tab active = activeId != null ? tabs.get(activeId) : null;
        for (Tab t : tabs.values()) {
            if (t == active && holePx != null && holePx.width() > 1 && holePx.height() > 1) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) t.web.getLayoutParams();
                if (lp.width != holePx.width() || lp.height != holePx.height() || lp.leftMargin != holePx.left || lp.topMargin != holePx.top) {
                    lp.width = holePx.width(); lp.height = holePx.height(); lp.leftMargin = holePx.left; lp.topMargin = holePx.top;
                    t.web.setLayoutParams(lp);
                }
                if (t.web.getVisibility() != View.VISIBLE) { t.web.setVisibility(View.VISIBLE); t.web.onResume(); }
            } else if (t.web.getVisibility() == View.VISIBLE) t.web.setVisibility(View.INVISIBLE);
        }
        stage.hole = active != null ? holePx : null;
    }

    // ------------------------------------------------------------------ creating tabs
    private FrameLayout.LayoutParams hiddenParams() {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(holePx != null ? holePx.width() : ViewGroup.LayoutParams.MATCH_PARENT, holePx != null ? holePx.height() : ViewGroup.LayoutParams.MATCH_PARENT);
        if (holePx != null) { lp.leftMargin = holePx.left; lp.topMargin = holePx.top; }
        return lp;
    }

    private Tab createTab(String id, String url, boolean incognito, double zoom, boolean dark, boolean muted, String adopt) {
        Tab t = adopt.isEmpty() ? null : adoptable.remove(adopt);
        boolean adopted = t != null;
        if (t == null) {
            t = new Tab(id, incognito);
            if (incognito && !profiles) {
                tabs.put(id, t);
                t.web = newWebView(t);
                stage.pages.addView(t.web, hiddenParams());
                t.web.setVisibility(View.INVISIBLE);
                String msg = Strings.t("Incognito tabs need a newer Android System WebView. Update it from Google Play.");
                t.web.loadDataWithBaseURL(null, messagePage(Strings.t("Incognito tabs are not available"), msg, null), "text/html", "utf-8", null);
                toast(msg, "error");
                placePages();
                return t;
            }
            t.web = newWebView(t);
            stage.pages.addView(t.web, hiddenParams());
            t.web.setVisibility(View.INVISIBLE);
        }
        t.id = id;
        tabs.put(id, t);
        t.dark = dark;
        t.zoom = (int) Math.round(Math.min(Math.max(zoom, 0.25), 5) * 100);
        t.web.getSettings().setTextZoom(t.zoom);
        if (muted) { t.muted = true; if (nativeMute) WebViewCompat.setAudioMuted(t.web, true); }
        if (adopted) sendState(t, obj("url", t.web.getUrl(), "title", t.web.getTitle(), "loading", t.web.getProgress() < 100));
        else if (!url.isEmpty()) load(t, url);
        placePages();
        return t;
    }

    @SuppressWarnings("SetJavaScriptEnabled")
    private WebView newWebView(Tab t) {
        WebView w = new WebView(this);
        if (profiles) { profile(t.incognito); WebViewCompat.setProfile(w, t.incognito ? PROFILE_INCOGNITO : PROFILE_WEB); if (t.incognito) applyGpcHeader(); }
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true); // pop-ups reach onCreateWindow, which blocks those without a tap
        s.setGeolocationEnabled(true);
        s.setSafeBrowsingEnabled(true);
        s.setTextZoom(t.zoom);
        if (t.incognito) s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        // Do not tell every site which app is browsing (the X-Requested-With header).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST))
            try { WebSettingsCompat.setRequestedWithHeaderOriginAllowList(s, Collections.emptySet()); } catch (Throwable ignored) { /* older */ }
        // No ad-measurement (Attribution Reporting) registrations.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ATTRIBUTION_REGISTRATION_BEHAVIOR))
            try { WebSettingsCompat.setAttributionRegistrationBehavior(s, WebSettingsCompat.ATTRIBUTION_BEHAVIOR_DISABLED); } catch (Throwable ignored) { /* older */ }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING))
            try { WebSettingsCompat.setAlgorithmicDarkeningAllowed(s, false); } catch (Throwable ignored) { /* older */ }
        w.setBackgroundColor(Color.WHITE);
        CookieManager cm = cookies(t.incognito);
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(w, !block3p);
        w.addJavascriptInterface(new PageBridge(t), "NxPage");
        if (docStart && !pageJs.isEmpty()) {
            try { WebViewCompat.addDocumentStartJavaScript(w, pageJs, Collections.singleton("*")); }
            catch (Throwable e) { Log.w(TAG, "document start script", e); }
        }
        w.setWebViewClient(new PageClient(t));
        w.setWebChromeClient(new PageChrome(t));
        w.setDownloadListener((url, ua, cd, mime, len) -> main.post(() -> { try { startDownloadFrom(t, url, ua, cd, mime); } catch (Throwable e) { Log.w(TAG, "download failed", e); } }));
        w.setFindListener((ord, count, done) -> { if (t.id != null && t.id.equals(activeId)) emit("tab.found", obj("count", count, "index", Math.max(0, ord))); });
        w.setOnLongClickListener(v -> longPress(t));
        return w;
    }

    private void load(Tab t, String url) {
        t.error = null;
        t.errorUrl = null;
        t.errorPage = false;
        if (url.startsWith("http://") && httpsUpgrade) {
            Uri u = Uri.parse(url);
            String h = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            if (u.getPort() == -1 && !isLocalHost(h) && !httpOnly.contains(h)) {
                String to = "https://" + url.substring(7);
                t.upgraded = new String[] { url, to };
                url = to;
            }
        }
        String scheme = Uri.parse(url).getScheme();
        if (scheme == null || !(scheme.equals("http") || scheme.equals("https") || scheme.equals("about") || scheme.equals("data") || scheme.equals("blob"))) {
            if (scheme != null && !scheme.equals("javascript") && !scheme.equals("file") && !scheme.equals("content") && !scheme.equals("view-source")) askExternal(url);
            return;
        }
        t.navUrl = url;
        t.web.loadUrl(url, loadHeaders());
    }

    private void closeTab(String id) {
        Tab t = tabs.remove(id);
        if (t == null) return;
        stage.pages.removeView(t.web);
        t.web.stopLoading();
        t.web.destroy();
        if (id.equals(activeId)) stage.hole = null;
        if (t.incognito && !hasIncognitoTabs()) dropIncognito(0);
        placePages();
    }

    private boolean hasIncognitoTabs() {
        for (Tab t : tabs.values()) if (t.incognito) return true;
        for (Tab t : adoptable.values()) if (t.incognito) return true;
        return false;
    }

    /** Incognito: everything (cookies, cache, site data) is deleted with the profile when the last incognito tab closes. */
    private void dropIncognito(int attempt) {
        visitedIncognito.clear();
        if (!profiles || ProfileStore.getInstance().getProfile(PROFILE_INCOGNITO) == null) return;
        try { ProfileStore.getInstance().deleteProfile(PROFILE_INCOGNITO); }
        catch (IllegalStateException e) {
            // The WebViews of the last tab are still being torn down: try again shortly.
            if (attempt < 8) main.postDelayed(() -> { if (!hasIncognitoTabs()) dropIncognito(attempt + 1); }, 750);
            else {
                Profile p = profile(true);
                p.getCookieManager().removeAllCookies(null);
                p.getWebStorage().deleteAllData();
            }
        }
    }

    private void sendState(Tab t, JSONObject extra) {
        if (t.id == null) return;
        try {
            extra.put("id", t.id);
            extra.put("canBack", t.web.canGoBack());
            extra.put("canFwd", t.web.canGoForward());
        } catch (JSONException ignored) { /* never */ }
        emit("tab.state", extra);
    }

    private void noteBlocked(Tab t) {
        t.blocked++;
        if (t.blockedPending) return;
        t.blockedPending = true;
        main.postDelayed(() -> { t.blockedPending = false; if (t.id != null) emit("tab.blocked", obj("id", t.id, "count", t.blocked)); }, 250);
    }

    private void tool(Tab t, JSONObject cmd) {
        t.web.evaluateJavascript("window.__nxTool&&window.__nxTool(" + cmd + ")", null);
    }

    // ------------------------------------------------------------------ requests of a page
    private static final Set<String> IMG = new HashSet<>(Arrays.asList("png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp"));
    private static final Set<String> FONT = new HashSet<>(Arrays.asList("woff", "woff2", "ttf", "otf", "eot"));
    private static final Set<String> MEDIA = new HashSet<>(Arrays.asList("mp4", "webm", "m3u8", "mpd", "mp3", "m4a", "m4s", "aac", "ogg", "oga", "opus", "ts", "vtt"));

    /** The WebView does not say what a request is for: tell it from the destination header, the Accept header and the extension. */
    static String resourceType(WebResourceRequest req) {
        Map<String, String> h = req.getRequestHeaders();
        String dest = null, accept = "";
        for (Map.Entry<String, String> e : h.entrySet()) {
            String k = e.getKey().toLowerCase(Locale.ROOT);
            if (k.equals("sec-fetch-dest")) dest = e.getValue();
            else if (k.equals("accept") && e.getValue() != null) accept = e.getValue().toLowerCase(Locale.ROOT);
        }
        if (dest != null) {
            switch (dest) {
                case "iframe": case "frame": return "subdocument";
                case "script": case "worker": case "sharedworker": case "serviceworker": return "script";
                case "style": return "stylesheet";
                case "image": return "image";
                case "font": return "font";
                case "audio": case "video": case "track": return "media";
                case "embed": case "object": return "object";
                case "empty": return "xmlhttprequest";
                default: break;
            }
        }
        String path = req.getUrl().getPath();
        String ext = "";
        if (path != null) { int dot = path.lastIndexOf('.'), slash = path.lastIndexOf('/'); if (dot > slash) ext = path.substring(dot + 1).toLowerCase(Locale.ROOT); }
        if (accept.startsWith("text/html")) return "subdocument";
        if (accept.startsWith("text/css") || ext.equals("css")) return "stylesheet";
        if (accept.startsWith("image/") || IMG.contains(ext)) return "image";
        if (ext.equals("js") || ext.equals("mjs")) return "script";
        if (FONT.contains(ext)) return "font";
        if (MEDIA.contains(ext) || accept.startsWith("video/") || accept.startsWith("audio/")) return "media";
        if (accept.contains("json") || accept.contains("text/event-stream")) return "xmlhttprequest";
        return "script"; // "*/*": a script or a fetch(); scripts are what the lists most often name by type
    }

    private static final byte[] EMPTY = new byte[0];

    private static WebResourceResponse blockedResponse(String type) {
        if (type.equals("script")) return new WebResourceResponse("text/javascript", "utf-8", 200, "OK", new HashMap<>(), new ByteArrayInputStream(EMPTY));
        return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", new HashMap<>(), new ByteArrayInputStream(EMPTY));
    }

    private void noteVisited(Tab t, String host) {
        if (host.isEmpty()) return;
        Set<String> set = t.incognito ? visitedIncognito : visited;
        synchronized (set) {
            if (set.contains(host)) return;
            set.add(host);
            if (set.size() > 400) set.remove(set.iterator().next());
        }
        if (!t.incognito && !visitedDirty) { visitedDirty = true; main.postDelayed(this::saveVisited, 5000); }
    }

    private void saveVisited() {
        visitedDirty = false;
        synchronized (visited) { sp.edit().putStringSet("visited", new HashSet<>(visited)).apply(); }
    }

    private final class PageClient extends WebViewClient {
        private final Tab t;
        PageClient(Tab t) { this.t = t; }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            // Runs on WebView's network threads: an error here would close the whole app, so it lets the request through.
            try { return intercept(req); }
            catch (Throwable e) { Log.w(TAG, "request check failed", e); return null; }
        }

        private WebResourceResponse intercept(WebResourceRequest req) {
            Uri u = req.getUrl();
            String scheme = u.getScheme();
            if (scheme == null || !(scheme.equals("http") || scheme.equals("https"))) return null;
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            if (req.isForMainFrame()) {
                t.pageHost = host;
                t.navUrl = u.toString();
                noteVisited(t, host);
                return null;
            }
            String type = resourceType(req);
            if (adblock.blocks(u.toString(), host, type, t.pageHost)) {
                main.post(() -> noteBlocked(t));
                return blockedResponse(type);
            }
            return null;
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            String url = req.getUrl().toString();
            String scheme = req.getUrl().getScheme() == null ? "" : req.getUrl().getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("http") || scheme.equals("https")) {
                if (!req.isForMainFrame()) return false;
                // HTTPS-first: plain-HTTP addresses open over HTTPS (not local addresses, ports, or sites that had none).
                if (scheme.equals("http") && httpsUpgrade && "GET".equalsIgnoreCase(req.getMethod() == null ? "GET" : req.getMethod())) {
                    Uri u = req.getUrl();
                    String h = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
                    if (u.getPort() == -1 && !isLocalHost(h) && !httpOnly.contains(h)) {
                        String to = "https://" + url.substring(url.indexOf("://") + 3);
                        t.upgraded = new String[] { url, to };
                        t.navUrl = to;
                        view.loadUrl(to, loadHeaders());
                        return true;
                    }
                }
                return false;
            }
            if (scheme.equals("about") || scheme.equals("data") || scheme.equals("blob") || scheme.equals("javascript")) return false;
            // Another app's address (intent:, tel:, mailto:, market:…): only after a tap, and only if the user agrees.
            if (req.isForMainFrame() && req.hasGesture()) askExternal(url);
            return true;
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (t.errorPage) return;
            t.blocked = 0;
            t.picking = false;
            if (t.id != null) emit("tab.blocked", obj("id", t.id, "count", 0));
            sendState(t, obj("loading", true, "url", url));
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            if (!docStart && !pageJs.isEmpty() && !t.errorPage) view.evaluateJavascript(pageJs, null);
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (!docStart && !pageJs.isEmpty() && !t.errorPage) view.evaluateJavascript(pageJs, null);
            if (t.errorPage) {
                t.errorPage = false;
                sendState(t, obj("loading", false, "error", t.error));
                return;
            }
            if (t.upgraded != null && hostOf(url).equals(hostOf(t.upgraded[1])) && url.startsWith("https:")) t.upgraded = null;
            sendState(t, obj("loading", false, "error", t.error, "title", view.getTitle()));
        }

        @Override public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            if (t.errorPage || url == null || url.startsWith("data:") || url.equals("about:blank")) return;
            if (t.error != null && t.errorUrl != null && !url.equals(t.errorUrl)) t.error = null;
            sendState(t, obj("url", url, "title", view.getTitle()));
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (!req.isForMainFrame()) return;
            mainFrameError(view, req.getUrl().toString(), err.getErrorCode(), String.valueOf(err.getDescription()));
        }

        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel(); // a certificate that does not check out is never accepted
            String url = error.getUrl();
            if (url != null && url.equals(t.navUrl)) mainFrameError(view, url, WebViewClient.ERROR_FAILED_SSL_HANDSHAKE, "SSL error " + error.getPrimaryError());
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            main.post(() -> replaceCrashed(t, view));
            return true;
        }
    }

    private void mainFrameError(WebView view, String url, int code, String desc) {
        Tab t = null;
        for (Tab x : tabs.values()) if (x.web == view) t = x;
        if (t == null) for (Tab x : adoptable.values()) if (x.web == view) t = x;
        if (t == null || t.errorPage || (t.error != null && url.equals(t.errorUrl))) return;
        if (code == WebViewClient.ERROR_UNSUPPORTED_SCHEME) return;
        // HTTPS-first failed: the site has no working HTTPS, so its HTTP address opens once (with a notice).
        if (t.upgraded != null && hostOf(url).equals(hostOf(t.upgraded[1])) && UPGRADE_FALLBACK.contains(code)) {
            String from = t.upgraded[0];
            httpOnly.add(hostOf(from));
            t.upgraded = null;
            toast(Strings.t("This site has no HTTPS version, so it was opened over HTTP (not encrypted)."), "warn");
            final Tab tt = t;
            main.post(() -> { tt.navUrl = from; tt.web.loadUrl(from, loadHeaders()); });
            return;
        }
        String kind = code == WebViewClient.ERROR_HOST_LOOKUP ? "dns" : code == WebViewClient.ERROR_TIMEOUT ? "timeout"
            : code == WebViewClient.ERROR_FAILED_SSL_HANDSHAKE ? "tls" : "connect";
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm != null && cm.getActiveNetwork() == null) kind = "offline";
        t.error = obj("code", kind, "message", desc + " (" + code + ")");
        t.errorUrl = url;
        String why = kind.equals("dns") ? "The site's address could not be found. Check the address." : kind.equals("timeout") ? "The site took too long to respond."
            : kind.equals("tls") ? "The site's certificate could not be verified; the connection was not opened, for your safety."
            : kind.equals("offline") ? "You are offline." : "Could not connect to the site.";
        t.errorPage = true;
        // The page that failed stays the address of this history entry; reload tries it again.
        view.loadDataWithBaseURL(null, messagePage(Strings.t("This page can't be reached"), Strings.t(why) + "\n" + hostOf(url), url), "text/html", "utf-8", url);
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static String messagePage(String title, String text, String retryUrl) {
        StringBuilder p = new StringBuilder();
        for (String line : text.split("\n")) p.append("<p>").append(esc(line)).append("</p>");
        String btn = retryUrl != null && (retryUrl.startsWith("http://") || retryUrl.startsWith("https://"))
            ? "<a class=b href=\"" + esc(retryUrl) + "\">" + esc(Strings.t("Try again")) + "</a>" : "";
        return "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><meta name=color-scheme content=\"dark light\"><title>"
            + esc(title) + "</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b12;color:#e8e6f0;font:15px/1.5 system-ui,sans-serif}"
            + "main{max-width:520px;padding:28px}h1{font-size:21px;margin:0 0 8px}p{color:#a9a6b8;margin:0 0 6px;word-break:break-word}"
            + ".b{display:inline-block;margin-top:18px;background:#e11d48;color:#fff;border-radius:10px;padding:9px 18px;font-weight:600;text-decoration:none}</style><main><h1>"
            + esc(title) + "</h1>" + p + btn + "</main>";
    }

    /** All WebViews share the page process: when it ends, each tab gets a new WebView and says what happened. */
    private void replaceCrashed(Tab t, WebView dead) {
        if (t.web != dead) return;
        boolean visible = dead.getVisibility() == View.VISIBLE;
        ViewGroup.LayoutParams lp = dead.getLayoutParams();
        stage.pages.removeView(dead);
        dead.destroy();
        if (t.id == null) { adoptable.values().remove(t); return; }
        t.web = newWebView(t);
        stage.pages.addView(t.web, lp);
        t.web.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
        t.error = obj("code", "crashed", "message", Strings.t("The page stopped working (the page's process ended). Reload to try again."));
        t.errorUrl = t.navUrl;
        sendState(t, obj("loading", false, "error", t.error));
    }

    // ------------------------------------------------------------------ the page's browser features
    private final class PageChrome extends WebChromeClient {
        private final Tab t;
        PageChrome(Tab t) { this.t = t; }

        @Override public void onReceivedTitle(WebView view, String title) {
            if (t.errorPage) return;
            t.title = title;
            if (title != null && !title.isEmpty() && !title.startsWith("data:")) sendState(t, obj("title", title));
        }

        /** Pop-up blocker: a page can open a new tab or window only right after a tap or a key. */
        @Override public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if (!isUserGesture) {
                toast(Strings.t("Pop-up blocked on {host}", "host", hostOf(view.getUrl())), "warn");
                return false;
            }
            WebView.HitTestResult hr = view.getHitTestResult();
            String guess = null;
            if (hr != null && (hr.getType() == WebView.HitTestResult.SRC_ANCHOR_TYPE)) guess = hr.getExtra();
            Tab child = new Tab(null, t.incognito);
            child.dark = t.dark;
            child.web = newWebView(child);
            stage.pages.addView(child.web, hiddenParams());
            child.web.setVisibility(View.INVISIBLE);
            WebView.WebViewTransport tr = (WebView.WebViewTransport) resultMsg.obj;
            tr.setWebView(child.web);
            resultMsg.sendToTarget();
            String key = "a" + Long.toString(SystemClock.uptimeMillis(), 36) + (int) (Math.random() * 1e6);
            adoptable.put(key, child);
            main.postDelayed(() -> {
                Tab left = adoptable.remove(key);
                if (left != null) { stage.pages.removeView(left.web); left.web.destroy(); }
            }, 15_000);
            emit("tab.open", obj("url", guess != null && guess.startsWith("http") ? guess : "about:blank", "openerId", t.id, "background", false, "incognito", t.incognito, "adopt", key));
            return true;
        }

        @Override public void onCloseWindow(WebView window) {
            if (t.id != null) emit("tab.close", obj("id", t.id));
        }

        @Override public void onPermissionRequest(PermissionRequest req) {
            List<String> perms = new ArrayList<>();
            List<String> grant = new ArrayList<>();
            List<String> sys = new ArrayList<>();
            for (String r : req.getResources()) {
                if (r.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) { perms.add("camera"); grant.add(r); sys.add(Manifest.permission.CAMERA); }
                else if (r.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) { perms.add("microphone"); grant.add(r); sys.add(Manifest.permission.RECORD_AUDIO); }
                else if (r.equals(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID)) { perms.add("protected-media"); grant.add(r); }
            }
            if (perms.isEmpty() || t.id == null) { req.deny(); return; }
            askChain(t, perms, 0, allow -> {
                if (!allow) { safe(req::deny); return; }
                ensureAndroid(sys.toArray(new String[0]), false, ok -> {
                    if (ok) safe(() -> req.grant(grant.toArray(new String[0])));
                    else { safe(req::deny); toast(Strings.t("Android did not allow NEBULA X to use this, so the site was told no."), "warn"); }
                });
            });
        }

        @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
            if (t.id == null) { cb.invoke(origin, false, false); return; }
            askChain(t, Collections.singletonList("geolocation"), 0, allow -> {
                if (!allow) { cb.invoke(origin, false, false); return; }
                ensureAndroid(new String[] { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }, true, ok -> {
                    cb.invoke(origin, ok, false);
                    if (!ok) toast(Strings.t("Android did not allow NEBULA X to use this, so the site was told no."), "warn");
                });
            });
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) { return chooseFiles(cb, params); }

        @Override public void onShowCustomView(View view, CustomViewCallback cb) {
            if (customView != null) { cb.onCustomViewHidden(); return; }
            customView = view;
            customCallback = cb;
            view.setBackgroundColor(Color.BLACK);
            stage.custom = view;
            stage.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            applySystemBars();
        }

        @Override public void onHideCustomView() { hideCustomView(); }

        @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage m) { return true; } // pages' logs stay out of the system log
    }

    private static void safe(Runnable r) { try { r.run(); } catch (Exception ignored) { /* the request was withdrawn */ } }

    private void hideCustomView() {
        if (customView == null) return;
        stage.removeView(customView);
        stage.custom = null;
        customView = null;
        WebChromeClient.CustomViewCallback cb = customCallback;
        customCallback = null;
        applySystemBars();
        if (cb != null) safe(cb::onCustomViewHidden);
    }

    /** Asks the interface (which remembers per-site answers) for each permission in turn. */
    private void askChain(Tab t, List<String> perms, int i, Consumer<Boolean> done) {
        if (i >= perms.size()) { done.accept(true); return; }
        String reqId = "p" + (++permSeq);
        permWaiting.put(reqId, allow -> { if (allow) askChain(t, perms, i + 1, done); else done.accept(false); });
        emit("perm.request", obj("tabId", t.id, "reqId", reqId, "perm", perms.get(i)));
    }

    /** Android's own permission for what the site was allowed (asked once; `any`: one of them is enough). */
    private void ensureAndroid(String[] perms, boolean any, Consumer<Boolean> done) {
        List<String> missing = new ArrayList<>();
        int granted = 0;
        for (String p : perms) { if (checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) granted++; else missing.add(p); }
        if (missing.isEmpty() || (any && granted > 0)) { done.accept(true); return; }
        int code = REQ_PERM_BASE + (++androidPermSeq % 100);
        androidPerm.put(code, done);
        androidPermAny.put(code, any);
        requestPermissions(missing.toArray(new String[0]), code);
    }

    private final Map<Integer, Boolean> androidPermAny = new HashMap<>();

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        Consumer<Boolean> done = androidPerm.remove(code);
        boolean any = Boolean.TRUE.equals(androidPermAny.remove(code));
        if (done == null) return;
        boolean all = results.length > 0, one = false;
        for (int r : results) { if (r == PackageManager.PERMISSION_GRANTED) one = true; else all = false; }
        done.accept(any ? one : all);
    }

    private boolean chooseFiles(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = cb;
        try {
            Intent i = params.createIntent();
            if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(Intent.createChooser(i, Strings.t("Choose files")), REQ_FILE);
            return true;
        } catch (ActivityNotFoundException e) {
            fileCallback = null;
            return false;
        }
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_FILE) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            if (cb == null) return;
            Uri[] out = null;
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    out = new Uri[clip.getItemCount()];
                    for (int i = 0; i < out.length; i++) out[i] = clip.getItemAt(i).getUri();
                } else out = WebChromeClient.FileChooserParams.parseResult(result, data);
            }
            cb.onReceiveValue(out);
        } else if (req == REQ_ROLE && roleReply >= 0) {
            int id = roleReply;
            roleReply = -1;
            Boolean isDefault = isDefaultBrowser();
            if (Boolean.TRUE.equals(isDefault)) reply(id, obj("isDefault", true, "message", Strings.t("NEBULA X is now the default browser.")), null);
            else {
                // Android stops showing the question after it was declined: its settings page always works.
                try { startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)); reply(id, obj("isDefault", false, "message", Strings.t("Android's settings opened: choose NEBULA X Browser as the browser app there.")), null); }
                catch (ActivityNotFoundException e) { reply(id, obj("isDefault", false, "message", Strings.t("NEBULA X was not made the default browser.")), null); }
            }
        } else super.onActivityResult(req, result, data);
    }

    private Boolean isDefaultBrowser() {
        try {
            RoleManager rm = getSystemService(RoleManager.class);
            if (rm == null || !rm.isRoleAvailable(RoleManager.ROLE_BROWSER)) return null;
            return rm.isRoleHeld(RoleManager.ROLE_BROWSER);
        } catch (Exception e) { return null; }
    }

    private Object setDefaultBrowser(int id) {
        RoleManager rm = getSystemService(RoleManager.class);
        if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_BROWSER) && !rm.isRoleHeld(RoleManager.ROLE_BROWSER)) {
            roleReply = id;
            try { startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_BROWSER), REQ_ROLE); return ASYNC; }
            catch (ActivityNotFoundException e) { roleReply = -1; }
        }
        try { startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)); }
        catch (ActivityNotFoundException e) { return obj("isDefault", isDefaultBrowser(), "message", Strings.t("Could not change the default browser")); }
        return obj("isDefault", isDefaultBrowser(), "message", Strings.t("Android's settings opened: choose NEBULA X Browser as the browser app there."));
    }

    // ------------------------------------------------------------------ the bridge of a page (its own tab only)
    private final class PageBridge {
        private final Tab t;
        PageBridge(Tab t) { this.t = t; }

        /** Start-up state for the page script, and the element-hiding stylesheet for the top document. */
        @JavascriptInterface public String init(String href, boolean top) {
            try { return initState(href, top); }
            catch (Throwable e) { Log.w(TAG, "page init failed", e); return "{}"; }
        }

        private String initState(String href, boolean top) {
            JSONObject o = obj("dark", t.dark, "lang", Strings.lang, "gpc", gpc, "muted", t.muted && !nativeMute);
            if (href != null && (href.startsWith("https:") || href.startsWith("http:"))) {
                String h = hostOf(href);
                if (!h.isEmpty()) {
                    // Scriptlets for every frame (a YouTube player embedded in another site gets YouTube's), CSS for the page.
                    String ph = t.pageHost;
                    if (top || ph == null || adblock.activeFor(ph)) try { o.put("scriptlets", new JSONArray(adblock.scriptletsFor(h))); } catch (Exception ignored) { /* none */ }
                    if (top) try { o.put("css", adblock.cssFor(h)); } catch (Exception ignored) { /* no css */ }
                }
            }
            return o.toString();
        }

        @JavascriptInterface public void post(String json) {
            JSONObject m;
            try { m = new JSONObject(json); } catch (Throwable e) { return; }
            main.post(() -> { try { onPageMessage(t, m); } catch (Throwable e) { Log.w(TAG, "page message failed", e); } });
        }

        @JavascriptInterface public void blob(String id, String dataUrl) {
            main.post(() -> { try { saveBlob(id, dataUrl); } catch (Throwable e) { Log.w(TAG, "blob download failed", e); } });
        }

        private void saveBlob(String id, String dataUrl) {
            {
                Object[] p = pendingBlobs.remove(id);
                if (p == null || p[0] != t) return;
                Object[] d = dataUrl == null || dataUrl.isEmpty() ? null : Downloads.decodeData(dataUrl);
                if (d == null) { downloads.failed((String) p[2], (String) p[1], t.incognito); return; }
                String mime = p[3] != null && !((String) p[3]).isEmpty() ? (String) p[3] : (String) d[1];
                downloads.saveBytes((String) p[2], (String) p[1], mime, (byte[]) d[0], t.incognito);
            }
        }
    }

    private void onPageMessage(Tab t, JSONObject m) {
        if (t.id == null) return;
        String type = m.optString("type");
        switch (type) {
            case "audio": t.audible = m.optBoolean("audible"); emit("tab.audible", obj("id", t.id, "audible", t.audible)); break;
            case "reader": emit("tab.reader", obj("id", t.id, "on", m.optBoolean("on"), "none", m.optBoolean("none"))); break;
            case "picked":
                // Only right after the user started the element picker in this tab.
                if (!t.picking) return;
                t.picking = false;
                String sel = m.optString("selector");
                if (!sel.isEmpty() && sel.length() <= 500) emit("tab.picked", obj("id", t.id, "selector", sel));
                break;
            case "icon": {
                String u = m.optString("url");
                if ((u.startsWith("https://") || u.startsWith("http://")) && u.length() <= 2048) sendState(t, obj("favicon", u));
                break;
            }
            default: break;
        }
    }

    // ------------------------------------------------------------------ downloads
    private void startDownloadFrom(Tab t, String url, String ua, String disposition, String mime) {
        if (url.startsWith("blob:")) {
            String id = "b" + (++blobSeq);
            String name = Downloads.safeName(URLUtil.guessFileName(url, disposition, mime));
            pendingBlobs.put(id, new Object[] { t, name, url, mime });
            // A blob: address exists only inside the page that made it: the page reads it and hands over the bytes.
            String js = "(async()=>{const id=" + JSONObject.quote(id) + ";try{const r=await fetch(" + JSONObject.quote(url) + ");const b=await r.blob();"
                + "if(b.size>100*1024*1024)throw 0;const f=new FileReader();f.onload=()=>NxPage.blob(id,f.result);f.onerror=()=>NxPage.blob(id,'');f.readAsDataURL(b);}catch(e){NxPage.blob(id,'')}})()";
            t.web.evaluateJavascript(js, null);
            return;
        }
        if (url.startsWith("data:")) {
            Object[] d = Downloads.decodeData(url);
            if (d != null) downloads.saveBytes("data:", URLUtil.guessFileName(url, disposition, (String) d[1]), (String) d[1], (byte[]) d[0], t.incognito);
            return;
        }
        if (!url.startsWith("http://") && !url.startsWith("https://")) return;
        downloads.start(url, ua != null ? ua : t.web.getSettings().getUserAgentString(), disposition, mime, t.web.getUrl(), cookies(t.incognito).getCookie(url), t.incognito);
    }

    private void startDownload(Tab t, String url, String disposition, String mime, boolean incognito) {
        if (t != null && t.incognito == incognito) { startDownloadFrom(t, url, null, disposition, mime); return; }
        if (url.startsWith("http://") || url.startsWith("https://"))
            downloads.start(url, WebSettings.getDefaultUserAgent(this), disposition, mime, null, profiles || !incognito ? cookies(incognito).getCookie(url) : null, incognito);
    }

    // ------------------------------------------------------------------ long press on links and images
    private boolean longPress(Tab t) {
        WebView.HitTestResult r = t.web.getHitTestResult();
        if (r == null) return false;
        int type = r.getType();
        String link = null, image = null;
        if (type == WebView.HitTestResult.SRC_ANCHOR_TYPE) link = r.getExtra();
        else if (type == WebView.HitTestResult.IMAGE_TYPE) image = r.getExtra();
        else if (type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) {
            image = r.getExtra();
            Message msg = main.obtainMessage();
            t.web.requestFocusNodeHref(msg);
            link = msg.getData().getString("url");
        } else return false;
        List<String> labels = new ArrayList<>();
        List<Runnable> actions = new ArrayList<>();
        final String L = link, I = image;
        if (L != null && (L.startsWith("http://") || L.startsWith("https://"))) {
            labels.add(Strings.t("Open link in new tab")); actions.add(() -> emit("tab.open", obj("url", L, "openerId", t.id, "background", true, "incognito", t.incognito)));
            if (!t.incognito && profiles) { labels.add(Strings.t("Open link in incognito tab")); actions.add(() -> emit("tab.open", obj("url", L, "openerId", t.id, "background", false, "incognito", true))); }
            labels.add(Strings.t("Copy link address")); actions.add(() -> copy(L));
            labels.add(Strings.t("Share link")); actions.add(() -> share(L));
            labels.add(Strings.t("Download link")); actions.add(() -> startDownloadFrom(t, L, null, null, null));
        }
        if (I != null && (I.startsWith("http://") || I.startsWith("https://") || I.startsWith("data:image/"))) {
            if (!I.startsWith("data:")) { labels.add(Strings.t("Open image in new tab")); actions.add(() -> emit("tab.open", obj("url", I, "openerId", t.id, "background", true, "incognito", t.incognito))); }
            labels.add(Strings.t("Download image")); actions.add(() -> startDownloadFrom(t, I, null, null, null));
            if (!I.startsWith("data:")) {
                labels.add(Strings.t("Copy image address")); actions.add(() -> copy(I));
                labels.add(Strings.t("Share image")); actions.add(() -> share(I));
            }
        }
        if (labels.isEmpty()) return false;
        String title = L != null ? L : I;
        if (title.length() > 120) title = title.substring(0, 120) + "…";
        new AlertDialog.Builder(this).setTitle(title).setItems(labels.toArray(new String[0]), (d, which) -> actions.get(which).run()).show();
        return true;
    }

    private void copy(String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (cm == null) return;
        cm.setPrimaryClip(ClipData.newPlainText("URL", text));
        if (Build.VERSION.SDK_INT < 33) Toast.makeText(this, Strings.t("Copied"), Toast.LENGTH_SHORT).show();
    }

    private void share(String text) {
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        try { startActivity(Intent.createChooser(i, null)); } catch (ActivityNotFoundException ignored) { /* nothing to share with */ }
    }

    private void askExternal(String url) {
        String shown = url.length() > 80 ? url.substring(0, 80) + "…" : url;
        new AlertDialog.Builder(this)
            .setTitle(Strings.t("Open external application?"))
            .setMessage(Strings.t("This page wants to open {url} in another application.", "url", shown))
            .setPositiveButton(Strings.t("Open"), (d, w) -> openExternal(url))
            .setNegativeButton(Strings.t("Cancel"), null)
            .show();
    }

    private void openExternal(String url) {
        try {
            Intent i;
            if (url.startsWith("intent:")) {
                i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                // Only what any browser may start: no explicit component of another (or this) app.
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
                String fallback = i.getStringExtra("browser_fallback_url");
                try { startActivity(i); return; }
                catch (ActivityNotFoundException e) {
                    if (fallback != null && (fallback.startsWith("https://") || fallback.startsWith("http://"))) { Tab t = activeId != null ? tabs.get(activeId) : null; if (t != null) load(t, fallback); return; }
                    throw e;
                }
            }
            i = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, Strings.t("No app can open this link"), Toast.LENGTH_SHORT).show();
        }
    }

    // ------------------------------------------------------------------ print, page pictures, metrics
    private void print(Tab t) {
        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
        if (pm == null) { toast(Strings.t("Printing is not available"), "error"); return; }
        String name = (t.web.getTitle() == null || t.web.getTitle().isEmpty()) ? "NEBULA X" : t.web.getTitle();
        pm.print(name, t.web.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
    }

    /** A small picture of the page for the phone's tab overview. */
    private String capture(Tab t) {
        WebView w = t.web;
        int width = w.getWidth(), height = w.getHeight();
        if (width < 2 || height < 2) return null;
        try {
            float scale = 480f / width;
            Bitmap b = Bitmap.createBitmap(480, Math.max(1, Math.round(height * scale)), Bitmap.Config.RGB_565);
            Canvas c = new Canvas(b);
            c.scale(scale, scale);
            c.translate(-w.getScrollX(), -w.getScrollY());
            w.draw(c);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.JPEG, 70, out);
            b.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable e) { return null; }
    }

    private JSONObject metrics() {
        long cpu = Process.getElapsedCpuTime(), wall = SystemClock.elapsedRealtime();
        double pct = lastWall > 0 && wall > lastWall ? (cpu - lastCpu) * 100.0 / (wall - lastWall) : 0;
        lastCpu = cpu;
        lastWall = wall;
        Debug.MemoryInfo mi = new Debug.MemoryInfo();
        Debug.getMemoryInfo(mi);
        long mem = mi.getTotalPss() * 1024L;
        JSONArray procs = new JSONArray();
        // The page process of the system WebView is isolated by Android: the app cannot measure it.
        procs.put(obj("type", "Browser", "cpuPercent", pct, "memoryBytes", mem));
        return obj("at", System.currentTimeMillis(), "processes", procs, "memoryBytes", mem, "cpuPercent", pct, "tabs", tabs.size(), "liveTabs", tabs.size());
    }

    // ------------------------------------------------------------------ cookies and site data
    /** Runs in the background: `cm` was taken on the UI thread (null: no such cookie store). */
    private JSONObject cookieList(boolean incognito, CookieManager cm) {
        if (cm == null) return obj("total", 0, "domains", new JSONArray());
        List<String> hosts;
        Set<String> src = incognito ? visitedIncognito : visited;
        synchronized (src) { hosts = new ArrayList<>(src); }
        Map<String, Set<String>> bySite = new LinkedHashMap<>();
        for (String h : hosts) {
            String c = cm.getCookie((httpOnly.contains(h) ? "http://" : "https://") + h);
            if (c == null || c.isEmpty()) continue;
            String site = siteOf(h);
            Set<String> names = bySite.get(site);
            if (names == null) bySite.put(site, names = new HashSet<>());
            for (String part : c.split(";")) { String n = part.trim(); int eq = n.indexOf('='); names.add(eq >= 0 ? n.substring(0, eq) : n); }
        }
        List<Map.Entry<String, Set<String>>> list = new ArrayList<>(bySite.entrySet());
        list.sort((x, y) -> y.getValue().size() - x.getValue().size());
        JSONArray domains = new JSONArray();
        int total = 0;
        for (Map.Entry<String, Set<String>> e : list) { total += e.getValue().size(); domains.put(obj("domain", e.getKey(), "count", e.getValue().size())); }
        return obj("total", total, "domains", domains);
    }

    private void clearCookies(boolean incognito, String domain, Runnable done) {
        if (incognito && (!profiles || ProfileStore.getInstance().getProfile(PROFILE_INCOGNITO) == null)) { done.run(); return; }
        CookieManager cm = cookies(incognito);
        if (domain == null) { cm.removeAllCookies(ok -> { cm.flush(); done.run(); }); return; }
        String d = domain.replaceFirst("^\\.", "").toLowerCase(Locale.ROOT);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
            try { WebStorageCompat.deleteBrowsingDataForSite(storage(incognito), d, () -> main.post(done)); return; }
            catch (Throwable ignored) { /* fall back below */ }
        }
        // Older WebViews: expire each cookie the site's pages can see, and delete its storage.
        List<String> hosts = new ArrayList<>();
        Set<String> src = incognito ? visitedIncognito : visited;
        synchronized (src) { for (String h : src) if (h.equals(d) || h.endsWith("." + d)) hosts.add(h); }
        if (!hosts.contains(d)) hosts.add(d);
        WebStorage ws = storage(incognito);
        for (String h : hosts) {
            for (String scheme : new String[] { "https://", "http://" }) {
                String url = scheme + h;
                String c = cm.getCookie(url);
                if (c != null) for (String part : c.split(";")) {
                    String n = part.trim(); int eq = n.indexOf('='); n = eq >= 0 ? n.substring(0, eq) : n;
                    cm.setCookie(url, n + "=; Max-Age=0; Path=/");
                    cm.setCookie(url, n + "=; Max-Age=0; Path=/; Domain=" + d);
                }
                ws.deleteOrigin(url);
            }
        }
        cm.flush();
        done.run();
    }

    /** Cookies, site data and the cache of normal tabs (the interface's own data is kept). */
    private void clearSiteData(boolean incognito, Runnable done) {
        CookieManager cm = cookies(incognito);
        cm.removeAllCookies(null);
        cm.flush();
        if (profiles) {
            Profile p = profile(incognito);
            p.getGeolocationPermissions().clearAll();
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
                try {
                    WebStorageCompat.deleteBrowsingData(p.getWebStorage(), () -> main.post(() -> { clearCache(incognito); if (done != null) done.run(); }));
                    return;
                } catch (Throwable ignored) { /* fall back below */ }
            }
            p.getWebStorage().deleteAllData();
        } else {
            GeolocationPermissions.getInstance().clearAll();
            WebStorage.getInstance().getOrigins(map -> {
                if (map != null) for (Object k : map.keySet()) {
                    String origin = String.valueOf(k).replaceAll("/$", "");
                    if (!origin.equals(UiServer.ORIGIN)) WebStorage.getInstance().deleteOrigin(String.valueOf(k));
                }
            });
        }
        clearCache(incognito);
        if (done != null) main.post(done);
    }

    private void clearCache(boolean incognito) {
        for (Tab t : tabs.values()) if (t.incognito == incognito) { t.web.clearCache(true); return; }
        // No tab open: a WebView of the same profile clears it.
        WebView w = new WebView(this);
        if (profiles) WebViewCompat.setProfile(w, incognito ? PROFILE_INCOGNITO : PROFILE_WEB);
        w.clearCache(true);
        w.destroy();
    }

    // ------------------------------------------------------------------ links from other apps, keys, back, lifecycle
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent i) {
        if (i == null) return;
        String a = i.getAction();
        String url = null;
        if (Intent.ACTION_VIEW.equals(a) && i.getData() != null) {
            String s = i.getData().toString();
            if (s.startsWith("http://") || s.startsWith("https://")) url = s;
        } else if (Intent.ACTION_SEND.equals(a)) {
            String text = i.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null) { Matcher m = URL_IN_TEXT.matcher(text); url = m.find() ? m.group() : text.trim(); }
        } else if (Intent.ACTION_WEB_SEARCH.equals(a)) {
            url = i.getStringExtra(SearchManager.QUERY);
        }
        if (url != null && !url.isEmpty()) openUrl(url.length() > 4000 ? url.substring(0, 4000) : url);
    }

    private void openUrl(String url) {
        if (uiReady) emitOpenUrl(url); else pendingUrls.add(url);
    }

    private void emitOpenUrl(String url) { emit("open-url", obj("url", url)); }

    private boolean pageHasFocus() {
        View f = getCurrentFocus();
        while (f != null) {
            if (f.getParent() == stage.pages) return true;
            if (!(f.getParent() instanceof View)) break;
            f = (View) f.getParent();
        }
        return false;
    }

    /** Browser shortcuts on a hardware keyboard work even while a page has the focus (a page cannot send them). */
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getAction() == KeyEvent.ACTION_DOWN && pageHasFocus()) {
            boolean mod = e.isCtrlPressed() || e.isMetaPressed();
            int k = e.getKeyCode();
            String key = null;
            if (k >= KeyEvent.KEYCODE_A && k <= KeyEvent.KEYCODE_Z) key = String.valueOf((char) ((e.isShiftPressed() ? 'A' : 'a') + (k - KeyEvent.KEYCODE_A)));
            else if (k >= KeyEvent.KEYCODE_1 && k <= KeyEvent.KEYCODE_9) key = String.valueOf((char) ('1' + (k - KeyEvent.KEYCODE_1)));
            else if (k == KeyEvent.KEYCODE_TAB) key = "Tab";
            else if (k == KeyEvent.KEYCODE_F5) key = "F5";
            else if (k == KeyEvent.KEYCODE_DPAD_LEFT) key = "ArrowLeft";
            else if (k == KeyEvent.KEYCODE_DPAD_RIGHT) key = "ArrowRight";
            else if (k == KeyEvent.KEYCODE_PAGE_UP) key = "PageUp";
            else if (k == KeyEvent.KEYCODE_PAGE_DOWN) key = "PageDown";
            if (key != null) {
                String lk = key.toLowerCase(Locale.ROOT);
                boolean reserved = (mod && !e.isAltPressed() && Arrays.asList("t", "w", "r", "tab", "l", "n", "f", "d", "1", "2", "3", "4", "5", "6", "7", "8", "9", "pageup", "pagedown").contains(lk))
                    || (mod && e.isShiftPressed() && Arrays.asList("t", "n", "a", "b").contains(lk)) || lk.equals("f5")
                    || (e.isAltPressed() && !mod && (lk.equals("arrowleft") || lk.equals("arrowright")));
                if (reserved) {
                    emit("key", obj("key", key, "ctrl", e.isCtrlPressed(), "meta", e.isMetaPressed(), "shift", e.isShiftPressed(), "alt", e.isAltPressed()));
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(e);
    }

    /** Back: closes fullscreen video, then whatever the interface has open, then goes back in the page (the interface decides). */
    @Override @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (customView != null) { hideCustomView(); return; }
        if (ui != null && uiReady) { emit("back", new JSONObject()); return; }
        super.onBackPressed();
    }

    @Override protected void onPause() {
        super.onPause();
        if (ui != null) ui.onPause();
        for (Tab t : tabs.values()) if (!t.audible) t.web.onPause();
        for (Tab t : tabs.values()) cookies(t.incognito).flush();
        if (visitedDirty) saveVisited();
    }

    @Override protected void onResume() {
        super.onResume();
        if (ui != null) ui.onResume();
        for (Tab t : tabs.values()) t.web.onResume();
        if (adblock != null) adblock.refreshIfStale();
    }

    @Override protected void onDestroy() {
        boolean finishing = isFinishing();
        for (Tab t : new ArrayList<>(tabs.values())) { stage.pages.removeView(t.web); t.web.destroy(); }
        tabs.clear();
        for (Tab t : adoptable.values()) t.web.destroy();
        adoptable.clear();
        if (finishing && clearOnExit) clearSiteData(false, null);
        if (profiles) dropIncognito(8);
        if (ui != null) { ui.destroy(); ui = null; }
        super.onDestroy();
    }
}
