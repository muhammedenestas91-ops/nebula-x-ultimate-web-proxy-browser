import { useState } from "react";
import { Logo } from "./ui/Logo.tsx";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Info, KeyRound, MapPin, Mic, Monitor, Bell, Video, XCircle } from "lucide-react";
import { api } from "../lib/api.ts";
import { answerPermission } from "../lib/permissions.ts";
import { capFor } from "../lib/actions.ts";
import { remoteClient } from "../lib/remote.ts";
import { getState, patchUI, useStore } from "../lib/store.ts";
import { Button, Modal } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";

const PERM: Record<string, { label: string; icon: React.ReactNode }> = {
  geolocation: { label: "know your location", icon: <MapPin size={16} /> },
  camera: { label: "use your camera", icon: <Video size={16} /> },
  microphone: { label: "use your microphone", icon: <Mic size={16} /> },
  "display-capture": { label: "capture your screen", icon: <Monitor size={16} /> },
  notifications: { label: "show notifications", icon: <Bell size={16} /> },
};

export function PermissionPrompt() {
  const req = useStore((s) => s.ui.permissionPrompt);
  const incognito = useStore((s) => s.tabs.find((t) => t.id === req?.tabId)?.incognito ?? false);
  const [remember, setRemember] = useState(true);
  if (!req) return null;
  const p = PERM[req.perm] ?? { label: `use “${req.perm}”`, icon: <Info size={16} /> };
  return (
    <div role="dialog" aria-label={tr("Permission request")} data-testid="permission-prompt" className="glass neon-border fixed left-1/2 top-24 z-[60] w-[min(26rem,92vw)] -translate-x-1/2 rounded-2xl p-4 shadow-2xl">
      <div className="mb-2 flex items-center gap-2 font-semibold">{p.icon}<span>{tr("{host} wants to {action}", { host: req.host, action: tr(p.label) })}</span></div>
      <p className="mb-3 text-xs text-muted">{tr("The request is passed to your own browser only if you allow it; your browser may ask again.")}</p>
      {!incognito && <label className="mb-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {tr("Remember for this site")}</label>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => answerPermission(false, remember)}>{tr("Block")}</Button>
        <Button variant="primary" onClick={() => answerPermission(true, remember)}>{tr("Allow")}</Button>
      </div>
    </div>
  );
}

/** alert / confirm / prompt / beforeunload raised by a page in the Remote Browser. */
export function RemoteDialog() {
  const d = useStore((s) => s.ui.dialog);
  const [text, setText] = useState("");
  if (!d) return null;
  const tab = getState().tabs.find((t) => t.id === d.tabId);
  const respond = (accept: boolean) => {
    const cap = tab ? capFor(tab) : null;
    if (cap) remoteClient(cap).send({ t: "dialog", tab: d.tabId, accept, text: d.kind === "prompt" ? text || d.defaultValue || "" : undefined });
    patchUI({ dialog: null }); setText("");
  };
  const title = d.kind === "beforeunload" ? tr("Leave this page?") : tr("{host} says", { host: tab ? new URL(tab.url ?? "about:blank").host || tr("Page") : tr("Page") });
  return (
    <Modal title={title} onClose={() => respond(false)}>
      <p className="mb-3 whitespace-pre-wrap text-sm">{d.message || (d.kind === "beforeunload" ? tr("Changes you made may not be saved.") : "")}</p>
      {d.kind === "prompt" && <input autoFocus defaultValue={d.defaultValue} onChange={(e) => setText(e.target.value)} className="mb-3 w-full rounded-lg border border-line bg-black/30 px-2 py-1.5 outline-none" />}
      <div className="flex justify-end gap-2">
        {d.kind !== "alert" && <Button variant="outline" onClick={() => respond(false)}>{tr("Cancel")}</Button>}
        <Button variant="primary" autoFocus={d.kind !== "prompt"} onClick={() => respond(true)}>{d.kind === "beforeunload" ? tr("Leave") : tr("OK")}</Button>
      </div>
    </Modal>
  );
}

export function Toast() {
  const t = useStore((s) => s.ui.toast);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex justify-center md:bottom-6">
      <AnimatePresence>
        {t && (
          <motion.div
            key={t.id} role="status" data-testid="toast"
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            className={`glass pointer-events-auto flex items-center gap-2 rounded-xl border px-4 py-2 text-sm shadow-xl ${t.kind === "error" ? "border-red-500/50" : t.kind === "warn" ? "border-amber-400/50" : "border-secondary/40"}`}
          >
            {t.kind === "error" ? <XCircle size={15} className="text-red-300" /> : t.kind === "warn" ? <AlertTriangle size={15} className="text-amber-300" /> : <Info size={15} className="text-secondary" />}
            {t.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Login({ onDone }: { onDone(): void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.login(pw); onDone(); }
    catch (x) { setErr((x as any).status === 429 ? tr("Too many attempts. Wait a minute.") : tr("Wrong password.")); }
    finally { setBusy(false); }
  };
  return (
    <div className="starfield grid h-full place-items-center p-4">
      <form onSubmit={submit} className="glass neon-border w-full max-w-sm rounded-2xl p-6" data-testid="login">
        <Logo tile size={56} className="mb-3" />
        <h1 className="text-gradient mb-1 text-2xl font-black tracking-widest">NEBULA X</h1>
        <p className="mb-4 text-sm text-muted">{tr("This instance is password protected.")}</p>
        <label className="mb-3 flex items-center gap-2 rounded-xl border border-line bg-black/30 px-3 py-2">
          <KeyRound size={15} className="text-muted" />
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder={tr("Access password")} aria-label={tr("Access password")} className="w-full bg-transparent outline-none" />
        </label>
        {err && <p className="mb-3 text-sm text-red-300">{err}</p>}
        <Button variant="primary" type="submit" disabled={busy || !pw} className="w-full justify-center">{tr("Unlock")}</Button>
      </form>
    </div>
  );
}
