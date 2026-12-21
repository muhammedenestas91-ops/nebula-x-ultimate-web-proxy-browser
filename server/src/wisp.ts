import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
// @ts-ignore - wisp-js ships no type declarations
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import type { Hypercore } from "./hypercore.js";
import { clientIp } from "./net/clientIp.js";
import { isBlockedIp } from "./security/ip.js";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * wisp-js's own TCP socket class (not in its public exports): subclassed per connection so the ad blocker can refuse
 * tunnels to ad and tracker hosts. If it cannot be loaded, Compatibility mode simply runs without host blocking.
 */
let BaseSocket: (new (hostname: string, port: number) => { hostname: string; connect(ip?: string | null): Promise<void> }) | null = null;
try {
  const entry = createRequire(import.meta.url).resolve("@mercuryworkshop/wisp-js/server");
  const pkg = path.resolve(path.dirname(entry), "..");
  BaseSocket = (await import(pathToFileURL(path.join(pkg, "src/server/net.mjs")).href)).NodeTCPSocket ?? null;
} catch { BaseSocket = null; }

function sidOf(req: IncomingMessage): string | undefined {
  const m = /(?:^|;\s*)nx_sid=([^;]+)/.exec(req.headers.cookie ?? "");
  if (!m) return undefined;
  try { return decodeURIComponent(m[1]); } catch { return undefined; }
}

/**
 * Wisp endpoint for Compatibility mode (Scramjet + Epoxy). TLS is end-to-end
 * between the user's browser (epoxy-tls) and the site; this server only relays
 * TCP. DNS goes through the same guarded resolver as Fast mode.
 */
export function configureWisp(core: Hypercore) {
  logging.set_level(logging.WARN);
  const o = wisp.options;
  o.allow_private_ips = core.config.allowPrivateTargets;
  o.allow_loopback_ips = core.config.allowPrivateTargets;
  o.allow_direct_ip = true;
  o.allow_udp_streams = false; // no UDP relaying
  o.port_whitelist = core.config.allowPrivateTargets ? undefined : [...core.config.allowedPorts];
  o.stream_limit_total = 256;
  o.stream_limit_per_host = 64;
  o.parse_real_ip = core.config.trustProxy;
  o.dns_method = async (host: string) => {
    const addrs = await core.resolver.resolve(host);
    const v4 = addrs.find((a) => a.family === 4);
    return (v4 ?? addrs[0]).address;
  };
  o.hostname_blacklist = [/^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i];
  if (core.config.allowPrivateTargets) o.hostname_blacklist = [];
}

export function handleWispUpgrade(core: Hypercore, req: IncomingMessage, socket: Duplex, head: Buffer) {
  if (!core.rateLimiter.take(`ip:${clientIp(req, core.config.trustProxy)}`, 5)) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  core.metrics.totals.wsTotal++;
  const sid = sidOf(req);
  const Base = BaseSocket;
  if (!Base) return wisp.routeRequest(req, socket, head);
  // Checked on every tunnel before any connection is made (the stream closes with an error):
  // - the address it would reach, with the same private-network rules as Fast mode (wisp-js's own list misses
  //   some ranges, e.g. NAT64 addresses that embed a private IPv4 address);
  // - the ad blocker's host rules.
  class FilteredSocket extends Base {
    async connect(ip?: string | null) {
      if (ip && !core.config.allowPrivateTargets && isBlockedIp(ip)) throw new Error("blocked: private or reserved address");
      if (core.adblock.enabled && core.adblock.blocksConnection(sid, this.hostname)) throw new Error("blocked by the NEBULA X ad blocker");
      return super.connect(ip);
    }
  }
  wisp.routeRequest(req, socket, head, { TCPSocket: FilteredSocket });
}
