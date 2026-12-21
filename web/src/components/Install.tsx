import { useState } from "react";
import { MonitorDown } from "lucide-react";
import { installKind, promptInstall, useInstallable } from "../lib/install.ts";
import { tr } from "../lib/i18n.ts";
import { Button, Modal, cx } from "./ui/primitives.tsx";

const STEPS: Record<Exclude<ReturnType<typeof installKind>, "prompt">, string[]> = {
  ios: ["In Safari, tap the Share button (the square with an arrow).", "Choose \"Add to Home Screen\", then \"Add\"."],
  safari: ["In Safari's menu bar choose File → Add to Dock.", "NEBULA X then opens in its own window from the Dock."],
  firefox: ["On Android: open Firefox's menu (⋮) and choose \"Add to Home screen\".", "On a computer Firefox cannot install sites as apps: open this address in Chrome or Edge and install it there."],
  other: ["Open your browser's menu and choose \"Install NEBULA X\" or \"Add to Home screen\".", "In Chrome and Edge you can also click the install icon at the right end of the address bar."],
};

/** Opens the browser's install prompt, or explains how to install in browsers that have none. */
export function useInstall() {
  const [help, setHelp] = useState<string[] | null>(null);
  const run = async () => {
    if (await promptInstall()) return;
    const k = installKind();
    setHelp(STEPS[k === "prompt" ? "other" : k]);
  };
  const dialog = help && (
    <Modal title={tr("Install NEBULA X")} onClose={() => setHelp(null)}>
      <p className="mb-3 text-sm text-muted">{tr("NEBULA X then opens like an app: its own window and icon, no browser bars.")}</p>
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm text-fg">{help.map((s) => <li key={s}>{tr(s)}</li>)}</ol>
      <Button variant="primary" className="w-full justify-center" onClick={() => setHelp(null)}>{tr("OK")}</Button>
    </Modal>
  );
  return { run, dialog };
}

/** Pill shown on the New Tab page next to "Change"; hidden once NEBULA X runs as an installed app. */
export function InstallButton({ elegant }: { elegant: boolean }) {
  const show = useInstallable();
  const { run, dialog } = useInstall();
  if (!show) return null;
  return (
    <>
      <button type="button" data-testid="install-app" onClick={() => void run()} title={tr("Install NEBULA X")} aria-label={tr("Install NEBULA X")}
        className={cx("nx-press flex items-center gap-2 rounded-full px-3.5 py-2 text-sm transition sm:px-4",
          elegant ? "border border-white/15 bg-white/[0.06] text-fg hover:bg-white/[0.12]" : "nx-chip border border-primary/50 bg-surface/80 font-display text-xs tracking-[0.2em] text-fg shadow-[0_0_22px_-6px_var(--nx-primary)] hover:border-secondary")}>
        <MonitorDown size={15} className={elegant ? "text-primary" : "text-secondary"} />
        <span className="hidden sm:inline">{tr("Install")}</span>
      </button>
      {dialog}
    </>
  );
}
