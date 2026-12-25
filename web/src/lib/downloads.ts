import { getState, setState, uid, toast, type DownloadItem } from "./store.ts";
import { capFor, downloadProxyUrl } from "./actions.ts";
import { tr } from "./i18n.ts";
import { IS_NATIVE, native } from "./native.ts";

const controllers = new Map<string, AbortController>();

function patch(id: string, p: Partial<DownloadItem>) {
  setState((s) => ({ ...s, downloads: s.downloads.map((d) => (d.id === id ? { ...d, ...p } : d)) }));
}

function filenameFrom(disposition: string | null, url: string, fallback?: string) {
  if (disposition) {
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
    if (star) { try { return decodeURIComponent(star[1]); } catch { /* ignore */ } }
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
    if (plain) return plain[1];
  }
  if (fallback) return fallback;
  try { return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "download"); } catch { return "download"; }
}

/**
 * Download manager: streams the file through the proxy with real progress,
 * speed and ETA. Uses the File System Access API (streams straight to disk)
 * when the user enables "ask where to save" and the browser supports it;
 * otherwise assembles a Blob and hands it to the browser's save mechanism.
 */
export async function startDownload(url: string, opts: { incognito: boolean; filename?: string; remoteId?: string; existingId?: string }) {
  if (IS_NATIVE) { native.send("download.start", { url, incognito: opts.incognito }); return; }
  const tabLike = { incognito: opts.incognito };
  const cap = capFor(tabLike);
  if (!cap) { toast(tr("Not connected to the NEBULA X server"), "error"); return; }
  const id = opts.existingId ?? uid("dl");
  const item: DownloadItem = { id, url, filename: opts.filename || filenameFrom(null, url), size: null, received: 0, speedBps: 0, etaSec: null, state: "active", startedAt: Date.now(), source: opts.remoteId ? "remote" : "fast", incognito: opts.incognito };
  setState((s) => ({ ...s, downloads: [item, ...s.downloads.filter((d) => d.id !== id)] }));
  toast(tr("Downloading {file}", { file: item.filename }));

  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  const src = opts.remoteId ? `/rb/download/${encodeURIComponent(opts.remoteId)}?cap=${encodeURIComponent(cap)}` : downloadProxyUrl(cap, url);
  try {
    const res = await fetch(src, { signal: ctrl.signal, credentials: "same-origin" });
    if (!res.ok || !res.body) throw new Error(`${res.status} ${res.headers.get("x-nebula-error") ?? res.statusText}`);
    const filename = filenameFrom(res.headers.get("content-disposition"), url, opts.filename);
    const size = Number(res.headers.get("content-length")) || null;
    patch(id, { filename, size });

    let writable: FileSystemWritableFileStream | null = null;
    const picker = (window as any).showSaveFilePicker;
    if (getState().settings.askDownloadLocation && picker) {
      try { writable = await (await picker({ suggestedName: filename })).createWritable(); } catch { writable = null; }
    }
    const chunks: Uint8Array[] = [];
    const reader = res.body.getReader();
    let received = 0;
    let lastAt = performance.now();
    let lastBytes = 0;
    let speed = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (writable) await writable.write(value); else chunks.push(value);
      const now = performance.now();
      if (now - lastAt >= 250) {
        const inst = ((received - lastBytes) * 1000) / (now - lastAt);
        speed = speed ? speed * 0.6 + inst * 0.4 : inst;
        lastAt = now; lastBytes = received;
        patch(id, { received, speedBps: Math.round(speed), etaSec: size && speed > 0 ? Math.round((size - received) / speed) : null });
      }
    }
    if (writable) await writable.close();
    else {
      const blobUrl = URL.createObjectURL(new Blob(chunks as BlobPart[]));
      const a = document.createElement("a");
      a.href = blobUrl; a.download = filename; a.rel = "noopener";
      // The Android app saves blob downloads itself and reads the file name from here.
      ((window as any).__nxBlobNames ??= new Map<string, string>()).set(blobUrl, filename);
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    }
    patch(id, { state: "done", received, size: size ?? received, speedBps: 0, etaSec: 0, finishedAt: Date.now(), savedTo: writable ? "file" : "blob" });
    toast(tr("Downloaded {file}", { file: filename }));
  } catch (e: any) {
    const canceled = ctrl.signal.aborted;
    patch(id, { state: canceled ? "canceled" : "failed", error: canceled ? undefined : String(e?.message ?? e), speedBps: 0, etaSec: null, finishedAt: Date.now() });
    if (!canceled) toast(tr("Download failed: {msg}", { msg: String(e?.message ?? e) }), "error");
  } finally {
    controllers.delete(id);
  }
}

export function cancelDownload(id: string) {
  if (IS_NATIVE) { native.send("download.cancel", { id }); return; }
  controllers.get(id)?.abort();
}
export function retryDownload(id: string) {
  const d = getState().downloads.find((x) => x.id === id);
  if (IS_NATIVE) { if (d) native.send("download.start", { url: d.url, incognito: d.incognito }); return; }
  if (!d || d.source === "remote") { toast(tr("Remote-browser downloads cannot be retried after they expire; download again from the page."), "warn"); return; }
  void startDownload(d.url, { incognito: d.incognito, filename: d.filename, existingId: id });
}
export function removeDownload(id: string) { cancelDownload(id); setState((s) => ({ ...s, downloads: s.downloads.filter((d) => d.id !== id) })); }
export function clearFinishedDownloads() { setState((s) => ({ ...s, downloads: s.downloads.filter((d) => d.state === "active" || d.state === "remote-progress") })); }

export function registerRemoteDownload(id: string, filename: string, url: string, incognito: boolean) {
  setState((s) => ({ ...s, downloads: [{ id, url, filename, size: null, received: 0, speedBps: 0, etaSec: null, state: "remote-progress", startedAt: Date.now(), source: "remote", incognito }, ...s.downloads] }));
}
