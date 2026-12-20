import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlockedIp, embeddedV4 } from "../../server/src/security/ip.ts";
import { validateTargetUrl } from "../../server/src/security/url.ts";
import { GuardedResolver } from "../../server/src/security/resolver.ts";
import { classifyNetworkError } from "../../server/src/security/errors.ts";

const opts = { allowPrivate: false, allowedPorts: new Set([80, 443]) };

test("blocks private, loopback, link-local, CGNAT, multicast and reserved IPv4", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1"])
    assert.equal(isBlockedIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "140.82.114.4", "172.32.0.1"]) assert.equal(isBlockedIp(ip), false, ip);
});

test("blocks IPv6 loopback/ULA/link-local and IPv4 embedded in IPv6", () => {
  for (const ip of ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:7f00:1::", "2001:db8::1"])
    assert.equal(isBlockedIp(ip), true, ip);
  assert.equal(isBlockedIp("2606:4700:4700::1111"), false);
  assert.equal(embeddedV4("::ffff:10.0.0.1"), "10.0.0.1");
  assert.equal(isBlockedIp("not-an-ip"), true);
});

test("validateTargetUrl enforces scheme, port, credentials and literal IPs", () => {
  assert.equal(validateTargetUrl("https://example.com/a", opts).hostname, "example.com");
  assert.throws(() => validateTargetUrl("file:///etc/passwd", opts), /Scheme/);
  assert.throws(() => validateTargetUrl("ftp://example.com", opts), /Scheme/);
  assert.throws(() => validateTargetUrl("https://example.com:22/", opts), /Port 22/);
  assert.throws(() => validateTargetUrl("http://user:pw@example.com/", opts), /Credentials/);
  assert.throws(() => validateTargetUrl("http://127.0.0.1/", opts), /not a public/);
  assert.throws(() => validateTargetUrl("http://[::1]/", opts), /not a public/);
  assert.throws(() => validateTargetUrl("http://2130706433/", opts), /not a public/); // decimal 127.0.0.1
  assert.throws(() => validateTargetUrl("http://0x7f000001/", opts), /not a public/);
  assert.throws(() => validateTargetUrl("not a url", opts), /Invalid URL/);
});

test("guarded resolver refuses local names and caches results", async () => {
  const r = new GuardedResolver({ allowPrivate: false });
  await assert.rejects(r.resolve("localhost"), /local name/);
  await assert.rejects(r.resolve("printer.local"), /local name/);
  await assert.rejects(r.resolve("127.0.0.1"), /non-public/);
  const permissive = new GuardedResolver({ allowPrivate: true });
  const a = await permissive.resolve("localhost");
  assert.ok(a.length > 0);
  await permissive.resolve("localhost");
  assert.equal(permissive.misses, 1);
  assert.ok(permissive.hits >= 1);
});

test("guarded lookup pins validated addresses for net.connect", async () => {
  const r = new GuardedResolver({ allowPrivate: false });
  const err = await new Promise<Error | null>((res) => r.lookup("localhost", {}, (e: Error | null) => res(e)));
  assert.ok(err && /blocked/.test(err.message));
});

test("network errors are classified", () => {
  assert.equal(classifyNetworkError({ code: "ENOTFOUND" }).kind, "dns");
  assert.equal(classifyNetworkError({ code: "UND_ERR_HEADERS_TIMEOUT" }).kind, "timeout");
  assert.equal(classifyNetworkError({ code: "ECONNREFUSED" }).kind, "connect");
  assert.equal(classifyNetworkError({ code: "CERT_HAS_EXPIRED", message: "certificate has expired" }).kind, "tls");
});

test("name-only checks (used when an authorized egress proxy resolves DNS)", () => {
  const r = new GuardedResolver({ allowPrivate: false });
  assert.throws(() => r.checkName("localhost"), /local name/);
  assert.throws(() => r.checkName("printer.local"), /local name/);
  assert.throws(() => r.checkName("10.1.2.3"));
  assert.throws(() => r.checkName("[::1]"));
  assert.doesNotThrow(() => r.checkName("en.wikipedia.org"));
});

test("rate-limit identity: behind a trusted proxy the proxy-appended client address is used, never a forged one", async () => {
  const { clientIp } = await import("../../server/src/net/clientIp.ts");
  const req = (xff: string | undefined, peer = "10.0.0.5") => ({ headers: xff === undefined ? {} : { "x-forwarded-for": xff }, socket: { remoteAddress: peer } }) as any;
  assert.equal(clientIp(req("203.0.113.9"), true), "203.0.113.9");
  assert.equal(clientIp(req("1.1.1.1, 203.0.113.9"), true), "203.0.113.9", "a client-supplied left entry is ignored");
  assert.equal(clientIp(req("203.0.113.9"), false), "10.0.0.5", "XFF ignored without TRUST_PROXY");
  assert.equal(clientIp(req(undefined), true), "10.0.0.5");
  assert.equal(clientIp(req("<script>"), true), "10.0.0.5");
});
