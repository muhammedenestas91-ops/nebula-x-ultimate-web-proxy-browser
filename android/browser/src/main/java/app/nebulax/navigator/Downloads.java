package app.nebulax.navigator;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.OutputStream;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;

/**
 * Downloads: web addresses through Android's download manager (it keeps going when the app is in the background and
 * shows its own notification), files a page made itself (data: and blob: addresses) written straight into Downloads.
 * Progress goes to the interface's downloads list as "download" events.
 */
final class Downloads {
    interface Emit { void event(String type, JSONObject data); }

    private static final class Item { final long dmId; final String url; final boolean incognito; long lastBytes; long lastAt; long speed; String filename;
        Item(long id, String url, boolean incognito, String filename) { this.dmId = id; this.url = url; this.incognito = incognito; this.filename = filename; } }

    private final Activity act;
    private final Emit emit;
    private final DownloadManager dm;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, Item> active = new HashMap<>();
    private final Map<String, Uri> saved = new HashMap<>();
    private boolean polling = false;

    Downloads(Activity act, Emit emit) {
        this.act = act;
        this.emit = emit;
        this.dm = (DownloadManager) act.getSystemService(Activity.DOWNLOAD_SERVICE);
    }

    static String safeName(String name) {
        String s = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_").trim();
        if (s.length() > 150) s = s.substring(s.length() - 150);
        return s.isEmpty() || s.equals(".") || s.equals("..") ? "download" : s;
    }

    private void send(String id, String url, String filename, Long size, long received, long speed, String state, String error, boolean incognito) {
        JSONObject item = new JSONObject();
        try {
            item.put("id", id); item.put("url", url.length() > 2048 ? url.substring(0, 2048) : url); item.put("filename", filename);
            item.put("size", size == null ? JSONObject.NULL : size); item.put("received", received); item.put("speedBps", speed);
            item.put("etaSec", size != null && speed > 0 ? (size - received) / speed : JSONObject.NULL);
            item.put("state", state); if (error != null) item.put("error", error); item.put("incognito", incognito);
            JSONObject e = new JSONObject();
            e.put("item", item);
            emit.event("download", e);
        } catch (JSONException ignored) { /* never */ }
    }

    /** A web address (http/https), with the page's cookies and user agent as the site expects. */
    void start(String url, String userAgent, String disposition, String mime, String referer, String cookie, boolean incognito) {
        String name = safeName(URLUtil.guessFileName(url, disposition, mime));
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            if (userAgent != null) r.addRequestHeader("User-Agent", userAgent);
            if (cookie != null && !cookie.isEmpty()) r.addRequestHeader("Cookie", cookie);
            if (referer != null && referer.startsWith("http")) r.addRequestHeader("Referer", referer);
            if (mime != null && !mime.isEmpty() && !mime.equals("application/octet-stream")) r.setMimeType(mime);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            long id = dm.enqueue(r);
            String key = "d" + id;
            active.put(key, new Item(id, url, incognito, name));
            send(key, url, name, null, 0, 0, "active", null, incognito);
            Toast.makeText(act, Strings.t("Downloading {file}", "file", name), Toast.LENGTH_SHORT).show();
            poll();
        } catch (Exception e) {
            String key = "x" + System.currentTimeMillis();
            send(key, url, name, null, 0, 0, "failed", Strings.t("This file cannot be downloaded."), incognito);
        }
    }

    /** A file the page made (data: or blob:), already read into memory. */
    void saveBytes(String url, String name, String mime, byte[] bytes, boolean incognito) {
        String file = safeName(name);
        if (mime == null || mime.isEmpty()) {
            String ext = MimeTypeMap.getFileExtensionFromUrl(file);
            mime = ext != null ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase(Locale.ROOT)) : null;
            if (mime == null) mime = "application/octet-stream";
        }
        String key = "m" + System.currentTimeMillis();
        try {
            ContentResolver cr = act.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, file);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new Exception("no uri");
            try (OutputStream out = cr.openOutputStream(uri)) { if (out == null) throw new Exception("no stream"); out.write(bytes); }
            v.clear();
            v.put(MediaStore.Downloads.IS_PENDING, 0);
            cr.update(uri, v, null, null);
            saved.put(key, uri);
            String shown = file;
            try (Cursor c = cr.query(uri, new String[] { MediaStore.Downloads.DISPLAY_NAME }, null, null, null)) { if (c != null && c.moveToFirst()) shown = c.getString(0); }
            send(key, url, shown, (long) bytes.length, bytes.length, 0, "done", null, incognito);
        } catch (Exception e) {
            send(key, url, file, null, 0, 0, "failed", Strings.t("This file cannot be downloaded."), incognito);
        }
    }

    void failed(String url, String name, boolean incognito) {
        send("x" + System.currentTimeMillis(), url, safeName(name), null, 0, 0, "failed", Strings.t("This file cannot be downloaded."), incognito);
    }

    /** data: address → its bytes and type, or null. */
    static Object[] decodeData(String url) {
        int comma = url.indexOf(',');
        if (!url.startsWith("data:") || comma < 0) return null;
        String meta = url.substring(5, comma);
        boolean b64 = meta.endsWith(";base64");
        String mime = (b64 ? meta.substring(0, meta.length() - 7) : meta).split(";")[0];
        try {
            byte[] bytes = b64 ? Base64.decode(url.substring(comma + 1), Base64.DEFAULT) : Uri.decode(url.substring(comma + 1)).getBytes("UTF-8");
            return new Object[] { bytes, mime.isEmpty() ? "text/plain" : mime };
        } catch (Exception e) { return null; }
    }

    private void poll() {
        if (polling) return;
        polling = true;
        main.postDelayed(this::tick, 700);
    }

    private void tick() {
        polling = false;
        if (active.isEmpty()) return;
        long[] ids = new long[active.size()];
        int i = 0;
        for (Item it : active.values()) ids[i++] = it.dmId;
        Map<Long, String> keyOf = new HashMap<>();
        for (Map.Entry<String, Item> e : active.entrySet()) keyOf.put(e.getValue().dmId, e.getKey());
        java.util.Set<String> seen = new java.util.HashSet<>();
        try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(ids))) {
            while (c != null && c.moveToNext()) {
                long id = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID));
                String key = keyOf.get(id);
                Item it = active.get(key);
                if (it == null) continue;
                seen.add(key);
                int st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                long got = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                String local = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
                if (local != null) { String n = Uri.parse(local).getLastPathSegment(); if (n != null) it.filename = n; }
                long now = System.currentTimeMillis();
                if (it.lastAt > 0 && now > it.lastAt) it.speed = Math.max(0, (got - it.lastBytes) * 1000 / (now - it.lastAt));
                it.lastBytes = got; it.lastAt = now;
                Long size = total > 0 ? total : null;
                if (st == DownloadManager.STATUS_SUCCESSFUL) { send(key, it.url, it.filename, size != null ? size : got, got, 0, "done", null, it.incognito); active.remove(key); }
                else if (st == DownloadManager.STATUS_FAILED) { send(key, it.url, it.filename, size, got, 0, "failed", Strings.t("The download was interrupted."), it.incognito); active.remove(key); }
                else send(key, it.url, it.filename, size, got, it.speed, "active", null, it.incognito);
            }
        } catch (Exception ignored) { /* the download manager is busy: try again on the next tick */ }
        // Removed from the system's list (cancelled there).
        for (Iterator<Map.Entry<String, Item>> e = active.entrySet().iterator(); e.hasNext(); ) {
            Map.Entry<String, Item> en = e.next();
            if (!seen.contains(en.getKey())) { Item it = en.getValue(); send(en.getKey(), it.url, it.filename, null, it.lastBytes, 0, "canceled", null, it.incognito); e.remove(); }
        }
        if (!active.isEmpty()) poll();
    }

    void cancel(String id) {
        Item it = active.get(id);
        if (it != null) { dm.remove(it.dmId); return; }
        Uri u = saved.get(id);
        if (u == null && id.startsWith("d")) try { dm.remove(Long.parseLong(id.substring(1))); } catch (NumberFormatException ignored) { /* not ours */ }
    }

    void open(String id) {
        Uri uri = saved.get(id);
        String mime = null;
        if (uri == null && id.startsWith("d")) {
            try {
                long dmId = Long.parseLong(id.substring(1));
                uri = dm.getUriForDownloadedFile(dmId);
                mime = dm.getMimeTypeForDownloadedFile(dmId);
            } catch (Exception ignored) { /* gone */ }
        }
        if (uri == null) { openFolder(); return; }
        if (mime == null) mime = act.getContentResolver().getType(uri);
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime != null ? mime : "*/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try { act.startActivity(i); } catch (ActivityNotFoundException e) { Toast.makeText(act, Strings.t("No app can open this file"), Toast.LENGTH_SHORT).show(); }
    }

    void openFolder() {
        try { act.startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (ActivityNotFoundException e) { Toast.makeText(act, Strings.t("No app can open this file"), Toast.LENGTH_SHORT).show(); }
    }
}
