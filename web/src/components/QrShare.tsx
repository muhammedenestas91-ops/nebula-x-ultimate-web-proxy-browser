import { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Copy } from "lucide-react";
import { tr } from "../lib/i18n.ts";
import { toast } from "../lib/store.ts";
import { Button, Modal } from "./ui/primitives.tsx";

/** QR code as an SVG path (dark modules only), so it stays sharp at any size. */
function qrSvg(text: string): { d: string; size: number } {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { d, size: n + 8 };
}

/** Link that opens the page in NEBULA X on another device (the `?open=` address). */
export function openInNebulaLink(url: string): string {
  return `${location.origin}/?open=${encodeURIComponent(url)}`;
}

/** "Open on phone": a QR code for the current page, to scan with another device's camera. */
export function useQrShare() {
  const [url, setUrl] = useState<string | null>(null);
  const link = url ? openInNebulaLink(url) : "";
  const svg = useMemo(() => (link ? qrSvg(link) : null), [link]);
  const dialog = url && svg ? (
    <Modal title={tr("Open on another device")} onClose={() => setUrl(null)}>
      <div className="flex flex-col items-center gap-3" data-testid="qr-dialog">
        <svg viewBox={`0 0 ${svg.size} ${svg.size}`} className="h-60 w-60 rounded-xl bg-white" shapeRendering="crispEdges" role="img" aria-label={tr("QR code")}>
          <path d={svg.d} fill="#000" />
        </svg>
        <p className="text-center text-xs text-muted">{tr("Scan with your phone's camera: the page opens in NEBULA X there (sign in with the same password if asked).")}</p>
        <div className="w-full truncate rounded-lg border border-line bg-black/20 px-2 py-1.5 text-center text-[11px] text-muted" title={url}>{url}</div>
        <Button variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast(tr("Link copied")), () => toast(tr("Could not copy the address"), "error"))}>
          <Copy size={13} /> {tr("Copy link")}
        </Button>
      </div>
    </Modal>
  ) : null;
  return { open: (u: string) => setUrl(u), dialog };
}
