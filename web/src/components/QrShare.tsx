import { Suspense, useState } from "react";
import { LazyQrDialog } from "../lib/lazy.ts";

/** Link that opens the page in NEBULA X on another device (the `?open=` address). */
export function openInNebulaLink(url: string): string {
  return `${location.origin}/?open=${encodeURIComponent(url)}`;
}

/** "Open on phone": a QR code for the current page, to scan with another device's camera. */
export function useQrShare() {
  const [url, setUrl] = useState<string | null>(null);
  const dialog = url ? (
    <Suspense fallback={null}><LazyQrDialog url={url} link={openInNebulaLink(url)} onClose={() => setUrl(null)} /></Suspense>
  ) : null;
  return { open: (u: string) => setUrl(u), dialog };
}
