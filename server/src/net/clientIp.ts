import type { IncomingMessage } from "node:http";

/**
 * The address used for per-client rate limits.
 *
 * Without TRUST_PROXY it is the TCP peer. Behind a trusted reverse proxy (Render, a load balancer) the TCP
 * peer is the proxy itself, shared by every visitor, so the client is read from X-Forwarded-For instead.
 * Only the right-most entry is used: that is the one the trusted proxy appended; entries to its left are
 * whatever the client sent and could be forged to dodge the limit.
 */
const relayed = new WeakMap<IncomingMessage, string>();

/** Records the client address reported by the authenticated content-origin relay for this request. */
export function markRelayedClient(req: IncomingMessage, ip: string): void {
  if (/^[0-9a-fA-F:.]{2,45}$/.test(ip)) relayed.set(req, ip);
}

export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const r = relayed.get(req);
  if (r) return r;
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    const list = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const last = list.at(-1);
    if (last && /^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}
