import net from "node:net";
import { isBlockedIp } from "./ip.js";
import { ProxyError } from "./errors.js";

/** Validates that a URL is an allowed proxy target (scheme, port, literal IPs, credentials). */
export function validateTargetUrl(raw: string | URL, opts: { allowPrivate: boolean; allowedPorts: Set<number>; schemes?: string[] }): URL {
  let u: URL;
  try { u = raw instanceof URL ? raw : new URL(raw); } catch { throw new ProxyError("invalid_url", "Invalid URL", 400); }
  const schemes = opts.schemes ?? ["http:", "https:"];
  if (!schemes.includes(u.protocol)) throw new ProxyError("invalid_url", `Scheme ${u.protocol} is not allowed`, 400);
  if (u.username || u.password) throw new ProxyError("invalid_url", "Credentials in URLs are not allowed", 400);
  const port = u.port ? Number(u.port) : (u.protocol === "https:" || u.protocol === "wss:" ? 443 : 80);
  if (!opts.allowPrivate && !opts.allowedPorts.has(port)) throw new ProxyError("blocked_target", `Port ${port} is not allowed`, 403);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new ProxyError("invalid_url", "Missing host", 400);
  if (net.isIP(host) && !opts.allowPrivate && isBlockedIp(host)) throw new ProxyError("blocked_target", `Destination ${host} is not a public address`, 403);
  // Numeric-ish hostnames that the URL parser did not normalise are suspicious (e.g. "0x7f.1").
  if (!net.isIP(host) && /^[0-9.x]+$/i.test(host)) throw new ProxyError("invalid_url", "Ambiguous numeric host", 400);
  return u;
}
