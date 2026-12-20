const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const TITLES: Record<string, string> = {
  blocked_target: "Destination blocked",
  invalid_url: "Invalid address",
  dns: "Site not found",
  timeout: "Connection timed out",
  connect: "Could not connect",
  tls: "Secure connection failed",
  circuit_open: "Site temporarily unreachable",
  rate_limited: "Too many requests",
  too_large: "Request too large",
  upstream: "Connection error",
};
const HINTS: Record<string, string> = {
  blocked_target: "NEBULA X refuses to connect to local, private or reserved network addresses (SSRF protection).",
  dns: "The domain name could not be resolved. Check the spelling.",
  timeout: "The site took too long to respond. It may be overloaded or blocking this server's network.",
  connect: "The connection was refused or reset by the remote server.",
  tls: "The site's TLS certificate could not be verified, so the connection was not made.",
  circuit_open: "Recent requests to this site failed repeatedly; NEBULA X is pausing briefly before trying again instead of retrying forever.",
  rate_limited: "This NEBULA X server is limiting request rate for your session. Wait a moment.",
};

export function errorPage(kind: string, message: string, target: string | null): string {
  const title = TITLES[kind] ?? "Error";
  const hint = HINTS[kind] ?? "";
  const payload = JSON.stringify({ __nx: "error", kind, message, url: target }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#050509;color:#e5e7eb;font:15px/1.5 system-ui,sans-serif}
.c{max-width:560px;padding:32px;border:1px solid #8b5cf633;border-radius:16px;background:#0b0b14}
h1{margin:0 0 8px;font-size:22px;color:#fff}code{color:#00d4ff;word-break:break-all}p{color:#9ca3af}button{margin-top:12px;background:#8b5cf6;color:#fff;border:0;border-radius:8px;padding:8px 16px;font:inherit;cursor:pointer}</style></head>
<body><div class="c"><h1>${esc(title)}</h1><p>${esc(hint)}</p>${target ? `<p><code>${esc(target)}</code></p>` : ""}<p style="font-size:13px">Details: ${esc(message)} <br>Error code: <code>${esc(kind)}</code></p>
<button onclick="location.reload()">Try again</button></div>
<script>try{parent!==window&&parent.postMessage(${payload},"*")}catch(e){}</script></body></html>`;
}
