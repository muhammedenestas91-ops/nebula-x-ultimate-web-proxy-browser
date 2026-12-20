import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
// @ts-ignore - wisp-js ships no type declarations
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import type { Hypercore } from "./hypercore.js";
import { clientIp } from "./net/clientIp.js";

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
  wisp.routeRequest(req, socket, head);
}
