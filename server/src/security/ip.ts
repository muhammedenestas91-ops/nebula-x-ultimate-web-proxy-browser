import net from "node:net";

/**
 * Classifies IP addresses. Anything that is not globally routable unicast is
 * treated as "blocked" for proxy targets (SSRF protection).
 */
const blocked = new net.BlockList();
// IPv4 special-purpose ranges (RFC 6890 and friends)
for (const [addr, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(addr, prefix, "ipv4");
// IPv6 special-purpose ranges
for (const [addr, prefix] of [
  ["::", 128], ["::1", 128], ["100::", 64], ["2001::", 23], ["2001:db8::", 32],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(addr, prefix, "ipv6");

function expandV6(ip: string): number[] | null {
  // returns 8 hextets
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  let tailV4: number[] | null = null;
  const lastColon = s.lastIndexOf(":");
  const maybeV4 = s.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    if (!net.isIPv4(maybeV4)) return null;
    tailV4 = maybeV4.split(".").map(Number);
    s = s.slice(0, lastColon + 1) + ((tailV4[0] << 8) | tailV4[1]).toString(16) + ":" + ((tailV4[2] << 8) | tailV4[3]).toString(16);
  }
  const parts = s.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const fill = parts.length === 2 ? 8 - head.length - tail.length : 0;
  const all = [...head, ...Array(Math.max(fill, 0)).fill("0"), ...tail];
  if (all.length !== 8) return null;
  return all.map((h) => Number.parseInt(h, 16));
}

/** Extracts an embedded IPv4 address (mapped, compat, NAT64, 6to4) if present. */
export function embeddedV4(ip: string): string | null {
  const h = expandV6(ip);
  if (!h) return null;
  const v4 = (a: number, b: number) => `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (deprecated compat)
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return v4(h[6], h[7]);
  // 64:ff9b::/96 NAT64 and 64:ff9b:1::/48 local-use NAT64
  if (h[0] === 0x64 && h[1] === 0xff9b) return v4(h[6], h[7]);
  // 2002::/16 6to4
  if (h[0] === 0x2002) return v4(h[1], h[2]);
  return null;
}

export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) {
    const inner = embeddedV4(ip);
    if (inner) return blocked.check(inner, "ipv4");
    return blocked.check(ip, "ipv6");
  }
  return true; // not an IP at all -> refuse
}
