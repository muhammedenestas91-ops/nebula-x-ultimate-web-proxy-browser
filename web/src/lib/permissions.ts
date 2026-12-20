import { getState, setState, patchUI, uid, type PermDecision, type Tab } from "./store.ts";

interface Pending { id: string; tab: Tab; perm: string; host: string; respond(allow: boolean): void }
const queue: Pending[] = [];

function showNext() {
  const p = queue[0];
  patchUI({ permissionPrompt: p ? { id: p.id, tabId: p.tab.id, host: p.host, perm: p.perm, source: null } : null });
}

/** Per-site permission decisions, remembered per real site (not per proxy origin). */
export function handlePermissionRequest(tab: Tab, _reqId: string, perm: string, host: string, respond: (allow: boolean) => void) {
  const remembered = tab.incognito ? undefined : getState().permissions[host]?.[perm];
  if (remembered) { respond(remembered === "allow"); return; }
  queue.push({ id: uid("perm"), tab, perm, host, respond });
  if (queue.length === 1) showNext();
}

export function answerPermission(allow: boolean, remember: boolean) {
  const p = queue.shift();
  if (p) {
    p.respond(allow);
    if (remember && !p.tab.incognito) setPermission(p.host, p.perm, allow ? "allow" : "block");
  }
  showNext();
}

export function setPermission(host: string, perm: string, decision: PermDecision | null) {
  setState((s) => {
    const site = { ...(s.permissions[host] ?? {}) };
    if (decision) site[perm] = decision; else delete site[perm];
    const permissions = { ...s.permissions, [host]: site };
    if (!Object.keys(site).length) delete permissions[host];
    return { ...s, permissions };
  });
}
