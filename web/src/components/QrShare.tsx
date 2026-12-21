import { useState } from "react";
import { LoadBoundary } from "./ui/LoadBoundary.tsx";
import { LazyQrDialog } from "../lib/lazy.ts";

/** Link that opens the page in NEBULA X on another device (the `?open=` address). */
export function openInNebulaLink(url: string): string {
  return `${location.origin}/?open=${encodeURIComponent(url)}`;
}

/** "Open on phone": a QR code for the current page, to scan with another device's camera. */
export function useQrShare() {
  const [url, setUrl] = useState<string | null>(null);
  const dialog = url ? (
    <LoadBoundary><LazyQrDialog url={url} link={openInNebulaLink(url)} onClose={() => setUrl(null)} /></LoadBoundary>
  ) : null;
  return { open: (u: string) => setUrl(u), dialog };
}
