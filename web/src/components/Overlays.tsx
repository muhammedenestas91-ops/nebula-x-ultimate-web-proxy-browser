import { useState } from "react";
import { LogoEmblem } from "./ui/Logo.tsx";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Eye, EyeOff, Info, KeyRound, WandSparkles, MapPin, Mic, Monitor, Bell, ShieldCheck, Video, XCircle } from "lucide-react";
import { api } from "../lib/api.ts";
import { answerPermission } from "../lib/permissions.ts";
import { capFor } from "../lib/actions.ts";
import { remoteClient } from "../lib/remote.ts";
import { getState, patchSettings, patchUI, useStore } from "../lib/store.ts";
import { THEMES, TintPicker, toggleStyle } from "./views/NewTab.tsx";
import { Button, Modal, cx } from "./ui/primitives.tsx";
import { tr } from "../lib/i18n.ts";
import { IS_NATIVE, native } from "../lib/native.ts";

const PERM: Record<string, { label: string; icon: React.ReactNode }> = {
  geolocation: { label: "know your location", icon: <MapPin size={16} /> },
  camera: { label: "use your camera", icon: <Video size={16} /> },
  microphone: { label: "use your microphone", icon: <Mic size={16} /> },
  "display-capture": { label: "capture your screen", icon: <Monitor size={16} /> },
  notifications: { label: "show notifications", icon: <Bell size={16} /> },
  "protected-media": { label: "play protected content (DRM)", icon: <ShieldCheck size={16} /> },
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
      <p className="mb-3 text-xs text-muted">{IS_NATIVE ? tr("You can change this later in the Privacy center.") : tr("The request is passed to your own browser only if you allow it; your browser may ask again.")}</p>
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
    // Desktop app: over the toolbar, so a notice never lies over the page (which keeps taking clicks).
    <div className={IS_NATIVE && native.platform === "electron" ? "pointer-events-none fixed right-3 top-12 z-[70] flex justify-end" : "pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex justify-center md:bottom-6"}>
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
  const [show, setShow] = useState(false);
  const style = useStore((s) => s.settings.style);
  const theme = useStore((s) => s.settings.theme);
  const elegant = style === "elegant";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.login(pw); onDone(); }
    catch (x) { setErr((x as any).status === 429 ? tr("Too many attempts. Wait a minute.") : tr("Wrong password.")); }
    finally { setBusy(false); }
  };
  return (
    <div className="starfield relative grid h-full place-items-center p-4">
      <button type="button" data-testid="change-style" onClick={toggleStyle} title={tr("Switch style")} aria-label={tr("Switch style")}
        className={cx("nx-press absolute right-3 top-3 flex items-center gap-2 rounded-full px-4 py-2 text-sm transition sm:right-5 sm:top-5",
          elegant ? "border border-white/15 bg-white/[0.06] text-fg hover:bg-white/[0.12]" : "border border-primary/50 bg-surface/80 font-display text-xs tracking-[0.2em] text-fg shadow-[0_0_22px_-6px_var(--nx-primary)] hover:border-secondary")}>
        <WandSparkles size={15} className={elegant ? "text-primary" : "text-secondary"} /> Change
      </button>
      <form onSubmit={submit} className="nx-anim-dialog glass neon-border flex w-full max-w-sm flex-col items-center rounded-2xl p-6 text-center" data-testid="login">
        <LogoEmblem className="mb-3 h-24 w-24" logo="h-[4.25rem] w-[4.25rem]" />
        <h1 className="text-gradient mb-1 font-display text-2xl font-black tracking-[0.22em]">NEBULA X</h1>
        <p className="mb-4 text-sm text-muted">{tr("This instance is password protected.")}</p>
        <label className="neon-focus mb-3 flex w-full items-center gap-2 rounded-xl border border-line bg-black/30 py-1 pl-3 pr-1 text-left">
          <KeyRound size={15} className="shrink-0 text-muted" />
          <input type={show ? "text" : "password"} autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder={tr("Access password")} aria-label={tr("Access password")}
            autoComplete="current-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} className="min-w-0 flex-1 bg-transparent py-1 outline-none" />
          <button type="button" data-testid="toggle-password" onClick={() => setShow((v) => !v)} aria-pressed={show}
            aria-label={show ? tr("Hide password") : tr("Show password")} title={show ? tr("Hide password") : tr("Show password")}
            className="nx-press grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/10 hover:text-fg">
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </label>
        {err && <p className="mb-3 text-sm text-red-300" role="alert">{err}</p>}
        <Button variant="primary" type="submit" disabled={busy || !pw} className="w-full justify-center">{tr("Unlock")}</Button>
        {elegant && <TintPicker className="nx-anim-fade mt-4" />}
        {!elegant && (
          <div className="nx-anim-fade mt-4 flex flex-wrap items-center justify-center gap-2" role="radiogroup" aria-label={tr("Theme")}>
            {THEMES.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} title={tr(t.name)} aria-label={tr("Theme {name}", { name: tr(t.name) })}
                onClick={() => patchSettings({ theme: t.id, themeChosen: true })}
                className={cx("nx-press h-7 w-7 rounded-full border-2 transition", theme === t.id ? "border-white shadow-[0_0_14px_-2px_var(--nx-primary)]" : "border-transparent opacity-60 hover:opacity-100")}
                style={{ background: `linear-gradient(135deg, ${t.swatch.join(",")})` }} />
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
