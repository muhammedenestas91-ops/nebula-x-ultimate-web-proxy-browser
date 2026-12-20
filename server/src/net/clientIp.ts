import type { IncomingMessage } from "node:http";

/**
 * The address used for per-client rate limits.
 *
 * Without TRUST_PROXY it is the TCP peer. Behind a trusted reverse proxy (Render, a load balancer) the TCP
 * peer is the proxy itself, shared by every visitor, so the client is read from X-Forwarded-For instead.
 * Only the right-most entry is used: that is the one the trusted proxy appended; entries to its left are
 * whatever the client sent and could be forged to dodge the limit.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    const list = (Array.isArray(xff) ? xff.join(",") : xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const last = list.at(-1);
    if (last && /^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}
