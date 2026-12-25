package app.nebulax.navigator;

import android.content.Context;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

import app.nebulax.navigator.adblock.FilterEngine;
import app.nebulax.navigator.adblock.PublicSuffix;

/**
 * The built-in ad and tracker blocker: the same AdGuard filter lists as the website (AdGuard Base, AdGuard Turkish and
 * the AdGuard DNS filter for third-party hosts), kept on the device and refreshed daily, matched by the same engine
 * (a port of server/src/adblock). Port of server/src/adblock/service.ts for one user.
 */
final class Adblock {
    private static final String TAG = "NebulaX";
    private static final String REGISTRY = "https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/platforms/extension/chromium/filters";
    static final String[] LISTS = { REGISTRY + "/2_optimized.txt", REGISTRY + "/13_optimized.txt", "hosts:" + REGISTRY + "/15_optimized.txt" };
    private static final long REFRESH_MS = 24L * 3600_000L;
    private static final int MAX_LIST_BYTES = 32 * 1024 * 1024;
    private static final int MAX_RULE_CHARS = 32_000;
    private static final Pattern HOST = Pattern.compile("^[a-z0-9.-]{1,253}$");

    private final File dir;
    final PublicSuffix psl;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile FilterEngine engine;
    private volatile boolean enabled = true;
    private volatile Set<String> allow = new HashSet<>();
    private volatile FilterEngine custom;
    private volatile int prefsVersion = 0;
    private boolean loading = false;
    private long updatedAt = 0;
    private int lists = 0;
    private String error = null;
    private final LinkedHashMap<String, Integer> counts = new LinkedHashMap<>();
    private final Map<String, String> cssCache = new LinkedHashMap<String, String>(32, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> e) { return size() > 48; }
    };
    private Runnable onChange;

    Adblock(Context ctx, PublicSuffix psl) {
        this.dir = new File(ctx.getFilesDir(), "adblock");
        this.psl = psl;
    }

    void setOnChange(Runnable r) { onChange = r; }

    /** Loads the lists (the copy on the device first, then the network) without delaying startup. */
    void start() { worker.execute(() -> load(false)); }

    /** Refreshes the lists when the copy on the device is older than a day (called when the app comes back). */
    void refreshIfStale() {
        if (updatedAt > 0 && System.currentTimeMillis() - updatedAt > REFRESH_MS) worker.execute(() -> load(true));
    }

    private File cacheFile(String src) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(src.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 8; i++) sb.append(String.format(Locale.ROOT, "%02x", h[i]));
            return new File(dir, sb + ".txt");
        } catch (Exception e) { return new File(dir, Integer.toHexString(src.hashCode()) + ".txt"); }
    }

    private String fetchList(String src, boolean forceNetwork) throws IOException {
        String url = src.startsWith("hosts:") ? src.substring(6) : src;
        File file = cacheFile(src);
        String cached = null;
        if (file.exists()) {
            cached = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            if (!forceNetwork && System.currentTimeMillis() - file.lastModified() < REFRESH_MS) return cached;
        }
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(20_000);
            c.setReadTimeout(60_000);
            c.setInstanceFollowRedirects(true);
            try {
                if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
                ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 20);
                try (InputStream in = c.getInputStream()) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        if (out.size() > MAX_LIST_BYTES) throw new IOException("list too large");
                    }
                }
                String text = out.toString("UTF-8");
                String head = text.substring(0, Math.min(text.length(), 200)).trim();
                if (!(head.startsWith("!") || head.startsWith("[")) && !text.contains("||")) throw new IOException("not a filter list");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File tmp = new File(dir, file.getName() + ".tmp");
                try (FileOutputStream fo = new FileOutputStream(tmp)) { fo.write(text.getBytes(StandardCharsets.UTF_8)); }
                if (!tmp.renameTo(file)) throw new IOException("could not save the list");
                return text;
            } finally { c.disconnect(); }
        } catch (IOException e) {
            if (cached != null) return cached; // keep working on the last good copy
            throw e;
        }
    }

    private void load(boolean forceNetwork) {
        synchronized (this) { if (loading) return; loading = true; }
        notifyChange();
        try {
            FilterEngine e = new FilterEngine(psl);
            int ok = 0;
            List<String> errors = new ArrayList<>();
            for (String src : LISTS) {
                try {
                    String text = fetchList(src, forceNetwork);
                    if (src.startsWith("hosts:")) e.addHosts(text); else e.add(text);
                    ok++;
                } catch (Exception ex) {
                    String name = src.substring(src.lastIndexOf('/') + 1);
                    errors.add(name + ": " + ex.getMessage());
                }
            }
            if (ok > 0) e.seal();
            synchronized (this) {
                if (ok > 0) {
                    engine = e;
                    lists = ok;
                    updatedAt = System.currentTimeMillis();
                    error = errors.isEmpty() ? null : String.join("; ", errors);
                    synchronized (cssCache) { cssCache.clear(); }
                    Log.i(TAG, "adblock: " + ok + " lists, " + e.networkRules() + " network and " + e.cosmeticRules + " cosmetic rules");
                } else error = errors.isEmpty() ? "no lists" : String.join("; ", errors);
            }
        } finally {
            synchronized (this) { loading = false; }
            notifyChange();
        }
    }

    private void notifyChange() { Runnable r = onChange; if (r != null) r.run(); }

    synchronized JSONObject status() {
        JSONObject o = new JSONObject();
        FilterEngine e = engine;
        try {
            o.put("available", e != null);
            o.put("loading", loading);
            o.put("updatedAt", updatedAt > 0 ? updatedAt : JSONObject.NULL);
            o.put("lists", lists);
            o.put("networkRules", e != null ? e.networkRules() : 0);
            o.put("cosmeticRules", e != null ? e.cosmeticRules : 0);
            o.put("error", error != null ? error : JSONObject.NULL);
        } catch (JSONException ignored) { /* not thrown for these values */ }
        return o;
    }

    /** The interface's choices: blocking on or off, sites where it is off, and the user's own rules ("My rules"). */
    void setPrefs(boolean on, List<String> allowList, List<String> rules) {
        Set<String> a = new HashSet<>();
        for (String h : allowList) {
            String l = h.toLowerCase(Locale.ROOT);
            if (HOST.matcher(l).matches() && a.size() < 500) a.add(l);
        }
        StringBuilder lines = new StringBuilder();
        int n = 0;
        for (String r : rules) {
            if (r == null || r.length() > 1000 || n >= 500 || lines.length() + r.length() > MAX_RULE_CHARS) continue;
            lines.append(r).append('\n');
            n++;
        }
        FilterEngine c = null;
        if (n > 0) { c = new FilterEngine(psl); c.add(lines.toString()); c.seal(); }
        enabled = on;
        allow = a;
        custom = c;
        prefsVersion++;
        synchronized (cssCache) { cssCache.clear(); }
    }

    boolean activeFor(String pageHost) {
        if (engine == null || !enabled) return false;
        if (pageHost != null) for (String h : allow) if (pageHost.equals(h) || pageHost.endsWith("." + h)) return false;
        return true;
    }

    /** Whether a request is blocked; `pageHost` is the host of the tab's page (null: not known). */
    boolean blocks(String url, String host, String type, String pageHost) {
        if ("document".equals(type)) return false; // top-level pages are never blocked
        String site = pageHost != null ? pageHost : host;
        if (!activeFor(site)) return false;
        FilterEngine.Result r = engine.match(url, type, pageHost);
        if (!r.blocked) { FilterEngine c = custom; if (c != null) r = c.match(url, type, pageHost); }
        if (!r.blocked) return false;
        count(site);
        return true;
    }

    private void count(String host) {
        synchronized (counts) {
            String h = host.length() > 253 ? host.substring(0, 253) : host;
            Integer n = counts.remove(h);
            counts.put(h, n == null ? 1 : n + 1);
            if (counts.size() > 500) counts.remove(counts.keySet().iterator().next());
        }
    }

    JSONObject stats() {
        JSONObject o = new JSONObject();
        JSONObject by = new JSONObject();
        int total = 0;
        synchronized (counts) {
            for (Map.Entry<String, Integer> e : counts.entrySet()) {
                try { by.put(e.getKey(), e.getValue()); } catch (JSONException ignored) { /* never */ }
                total += e.getValue();
            }
        }
        try { o.put("total", total); o.put("byHost", by); } catch (JSONException ignored) { /* never */ }
        return o;
    }

    void resetStats() { synchronized (counts) { counts.clear(); } }

    /** Element-hiding CSS for a page as one stylesheet, or "" when blocking is off for it (port of cssFor). */
    String cssFor(String pageHost) {
        if (!activeFor(pageHost)) return "";
        String key = prefsVersion + "|" + pageHost;
        synchronized (cssCache) { String hit = cssCache.get(key); if (hit != null) return hit; }
        FilterEngine e = engine;
        String out;
        if (e.pageException(pageHost, "elemhide")) out = "";
        else {
            FilterEngine.SiteCss site = e.siteCss(pageHost);
            String generic = "";
            if (!e.pageException(pageHost, "generichide")) {
                generic = e.genericCss();
                if (!site.unhide.isEmpty()) {
                    Set<String> drop = new HashSet<>();
                    for (String s : site.unhide) drop.add(s + "{display:none!important}");
                    StringBuilder sb = new StringBuilder();
                    for (String l : generic.split("\n", -1)) if (!drop.contains(l)) { if (sb.length() > 0) sb.append('\n'); sb.append(l); }
                    generic = sb.toString();
                }
            }
            FilterEngine c = custom;
            String mine = c != null ? c.genericCss() + "\n" + c.siteCss(pageHost).css : "";
            StringBuilder all = new StringBuilder();
            for (String s : new String[] { generic, site.css, mine }) {
                if (s.trim().isEmpty()) continue;
                if (all.length() > 0) all.append('\n');
                all.append(s);
            }
            out = all.toString();
        }
        synchronized (cssCache) { cssCache.put(key, out); }
        return out;
    }

    /**
     * Scriptlets for a page or frame, as a JSON array of ["name", …args] arrays ("[]" when blocking is off for it): the
     * filter lists' own rules plus the user's custom ones. Run by native/scriptlets.js at document start.
     */
    String scriptletsFor(String pageHost) {
        if (!activeFor(pageHost)) return "[]";
        String key = "js|" + prefsVersion + "|" + pageHost;
        synchronized (cssCache) { String hit = cssCache.get(key); if (hit != null) return hit; }
        FilterEngine e = engine;
        LinkedHashSet<String> all = new LinkedHashSet<>(e.siteScriptlets(pageHost));
        FilterEngine c = custom;
        if (c != null) all.addAll(c.siteScriptlets(pageHost));
        String out = "[" + String.join(",", all) + "]";
        synchronized (cssCache) { cssCache.put(key, out); }
        return out;
    }
}
