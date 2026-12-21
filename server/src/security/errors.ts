export type ProxyErrorKind =
  | "blocked_target"   // SSRF protection refused the destination
  | "invalid_url"
  | "context_expired"  // the tab's capability is unknown, e.g. the server restarted without its data
  | "dns"              // name did not resolve
  | "timeout"
  | "connect"          // TCP/TLS failure
  | "tls"
  | "circuit_open"     // too many recent failures for this origin
  | "rate_limited"     // limited by NEBULA itself
  | "too_large"
  | "upstream";        // other upstream failure

export class ProxyError extends Error {
  constructor(public kind: ProxyErrorKind, message: string, public status = 502) {
    super(message);
  }
}

export function classifyNetworkError(err: unknown): ProxyError {
  if (err instanceof ProxyError) return err;
  const e = err as { code?: string; name?: string; message?: string; cause?: unknown };
  const code = e?.code ?? (e?.cause as { code?: string } | undefined)?.code ?? "";
  const msg = e?.message ?? String(err);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA") return new ProxyError("dns", `DNS lookup failed (${code})`, 502);
  if (code === "UND_ERR_CONNECT_TIMEOUT" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT" || code === "ETIMEDOUT" || e?.name === "TimeoutError")
    return new ProxyError("timeout", `Upstream timed out (${code || "timeout"})`, 504);
  if (/certificate|SSL|TLS|CERT_|self.signed/i.test(code + " " + msg)) return new ProxyError("tls", `TLS certificate validation failed: ${msg}`, 502);
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "UND_ERR_SOCKET" || code === "EPIPE")
    return new ProxyError("connect", `Connection failed (${code})`, 502);
  if (e?.cause instanceof ProxyError) return e.cause;
  return new ProxyError("upstream", msg || "Upstream error", 502);
}
