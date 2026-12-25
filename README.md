# NEBULA X ULTIMATE — HYPERCORE

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/muhammedenestas91-ops/nebula-x-ultimate-web-proxy-browser)

One-click hosting: the button creates the service from `render.yaml` (free plan, Fast + Compatibility modes). It starts **without** an access password, so anyone with the URL can use it; to require one, add `NEBULA_ACCESS_PASSWORD` under the service's **Environment** tab.

A high-performance web proxy browser. It gives every site three real engines plus an automatic mode:

| Mode | How it works | Good for |
|---|---|---|
| **Fast Proxy** | The server streams and rewrites HTML/CSS (parse5 rewriting stream). A runtime shim keeps fetch, XHR, WebSocket, EventSource, forms and `window.open` inside the proxy. Cookie jars live on the server. | Documents, news, wikis, search. Lowest latency. |
| **Compatibility** | Scramjet 2.1 (service worker) + epoxy transport → Wisp (on the server, with a guarded DNS resolver). | JavaScript-heavy apps. |
| **Remote Browser** | Real Chromium/Firefox/WebKit (Playwright) on the server. CDP screencast (Chromium) or screenshot streaming, input forwarding. All traffic goes through the authenticated local *GuardProxy* (same SSRF policy, same egress). | The most compatible mode. Uses the most bandwidth. |
| **Automatic** | Starts with the lightest engine known to work for the site (your own measurements first, then hints) and moves up only after a **measured** failure. Remote Browser is never used for every page. | Default. |

Browser features: tabs with groups, pinning, drag-and-drop, sound indicator and mute; a built-in **ad and tracker
blocker** with AdGuard filter lists (switch off globally or per site, element picker, your own rules); **reading mode**
(F9, text size, colours, read aloud); dark colours per site; find in page, zoom remembered per site, print (Ctrl+P);
bookmarks with a bookmarks bar, history, downloads manager; "Open on phone" QR code; per-site
permissions; incognito; privacy center and performance monitor; installable app (PWA, Android APK); a phone layout
with bottom bar, tab overview and menu sheet; Turkish and English UI; themes; touch games for 1–4 players.

What changed in each release: [CHANGELOG.md](CHANGELOG.md).

**Native browsers (2.1):** besides the proxy website (which stays as it is), NEBULA X is also a real browser for
**Windows (.exe)** and **Android (APK)** with the same interface and themes. These open pages **directly, without
the proxy**, in the system's browser engine, and add a Brave-style shield: ad and tracker blocking, HTTPS-first,
third-party cookie blocking, Global Privacy Control, a pop-up blocker, incognito profiles. See
[Native browsers](#native-browsers-windows-and-android).

> The engine selector (Chromium / Firefox / WebKit / Automatic) applies **only in Remote Browser mode**. Fast and Compatibility modes always run in your own browser's engine; NEBULA X cannot change that.

---

## Quick start

### Docker (one command)
```bash
cp .env.example .env            # set at least NEBULA_ACCESS_PASSWORD
docker compose up -d --build    # → http://localhost:8080
# TLS + WebSocket with NGINX (edit deploy/nginx.conf, put certs in deploy/certs/):
docker compose --profile tls up -d
```
The runtime image is `mcr.microsoft.com/playwright:v1.63.0-noble`, which ships Chromium, Firefox and WebKit, so all three Remote engines are available in the container.

### Directly with Node.js (≥ 22.13)
```bash
npm ci
npx playwright install chromium   # optional: the Remote Browser engine (firefox / webkit also possible)
npm run build
npm start                         # → http://localhost:8080
```

### Development
```bash
npm run dev    # backend (tsx watch, :8080) + Vite (:5173, proxies to the backend)
```

---

## Tests and measurements

```bash
npm test          # unit + integration (node:test) — 48 tests
npm run build && npm run test:e2e   # Playwright E2E (desktop + mobile) — 16 tests
npm run test:perf # benchmark; results go to tests/perf/results/*.json
npm run test:all  # all of the above
```

Live-target benchmark (only for sites you are allowed to test; NEBULA X sends no automated search queries):
```bash
BENCH_LIVE_URL=https://en.wikipedia.org/wiki/Nebula BENCH_EGRESS=http://your-egress:3128 NEBULA_EGRESS_PROXY_DNS=proxy npm run test:perf
```

### Latest measured results (2026-12-20, 4 vCPU Xeon @ 2.3 GHz, Node 22.23, `dist` build)

Local fixture site, direct vs. through the Fast proxy. The proxy server runs as a separate process.

| Scenario | Direct TTFB p50/p95/p99 (ms) | Proxied TTFB p50/p95/p99 (ms) | **Added p95** | Success | Server CPU / RSS |
|---|---|---|---|---|---|
| 2 KB HTML, sequential (300) | 0.2 / 0.4 / 0.6 | 1.4 / 2.2 / 3.2 | **1.8 ms** | 100% | 96% / 174 MB |
| 2 KB HTML, 16 concurrent (1000) | 1.2 / 3.4 / 7.2 | 12.6 / 19.1 / 23.6 | **15.7 ms** | 100% | 116% / 176 MB |
| 16 KB binary, sequential | 0.1 / 0.2 / 0.3 | 0.4 / 0.7 / 1.3 | **0.5 ms** | 100% | 87% / 176 MB |
| Static JS (shared cache HIT) | 0.1 / 0.2 / 0.3 | 0.1 / 0.3 / 0.6 | **0.1 ms** | 100% | — |

* 20 parallel requests to a 300 ms upstream: p50 306.9 ms, p95 311.2 ms. Streaming, no head-of-line blocking.
* Chromium page load (10 runs, p50 / p95): direct load 10.2 / 20.3 ms, **via NEBULA X 23.1 / 40.3 ms** (UI + iframe + rewriting included).
* **Live: en.wikipedia.org/wiki/Nebula** (~500 KB HTML, through an egress proxy, 20 interleaved runs): TTFB p50 direct 33.7 ms vs proxied 37.8 ms → **+4.1 ms added**. Total time (with HTML rewriting) **+31.6 ms at p50**. 100% success. With only 20 samples the p95 values were dominated by network noise: one slow direct sample made the proxied p95 come out lower. Don't read the p95 as "added latency".
* Targets: proxy p95 added latency < 150 ms ✅ (local 1.8–15.7 ms) · success ≥ 99% ✅ (100%) · static page < 2 s ✅.
* Proxied HTML throughput is CPU-bound: about 600 req/s per core for 2 KB pages (parse5 rewriting is the hot spot in the profile). For more throughput, run several instances behind NGINX.

**Download size (built, measured):** the build writes brotli and gzip copies of the UI and the Compatibility engine (`scripts/precompress.mjs`) and the server sends those with no per-request compression: UI JS 515 KB → 143 KB, Scramjet 1006 KB → 76 KB + 156 KB wasm, Epoxy 1718 KB → 603 KB (brotli).

**New Tab rendering (headless Chromium, 4× CPU throttling, 4 s idle):** before the 2026-12-20 effects rewrite the page repainted 711 times (paint 648 ms, raster 4071 ms) because gradients animated `background-position` under `backdrop-filter` panels; now every loop animates only `transform`/`opacity`: 0 repaints, main-thread time 2166 → 1147 ms, 60 fps. The "elegant" style's water shader draws at half resolution, ≤ 30 fps, pauses when hidden and stops by itself on devices that keep missing frames.

These numbers are from this machine and network. Re-measure in your own environment with `npm run test:perf`.

---

## Architecture (short)

```
Browser (React UI)
 ├─ Fast:    iframe ──/fp/<cap>/<scheme>/<host>/…──▶ Fastify/raw http ─▶ undici (keep-alive, pool, TLS session cache)
 │                                                   │  streaming HTML/CSS rewriting, server-side cookie jar (SQLite)
 │                                                   └─▶ EgressPool (smart selection) ─▶ direct | authorized HTTP proxy
 ├─ Compat:  Scramjet SW ──epoxy──▶ /wisp (wisp-js, guarded DNS, port allowlist)
 └─ Remote:  canvas ◀─JPEG frames── /rb/ws ── Playwright (Chromium/Firefox/WebKit)
                                               └─▶ GuardProxy (127.0.0.1, auth) ─▶ same SSRF policy + EgressPool
```

* **Session model:** an HttpOnly session cookie → a per-browsing-context *capability token* (`cap`). Normal context: cookies are persisted in SQLite. Incognito: an in-memory jar that is destroyed when the last incognito tab closes.
* **Performance:** undici keep-alive and per-origin pools, a DNS cache with in-flight dedup, TLS session reuse, end-to-end streaming with backpressure (large files are never buffered in RAM), a shared cache (LRU, byte-bounded) **only for public static files**, request dedup (10 concurrent identical requests → 1 upstream fetch, tested), lazy loading of the Compat and Remote engines, browser process reuse, Memory Saver / tab suspension.
* **Smart connection selection:** for each egress node it measures TTFB avg/p95, success rate, timeout rate, throughput and local CPU load, then scores them. A session stays sticky to its node (no unnecessary moves) and is moved only when its node becomes unhealthy (3 consecutive failures, exponential cooldown). Only the proxies you list in `NEBULA_EGRESS_PROXIES` are used. There is **no** IP rotation to evade security checks.
* **Error recovery:** connect/header/body timeouts; for GET/HEAD/OPTIONS only, at most 2 retries with full-jitter exponential backoff (**POST is never retried automatically**); a per-origin circuit breaker (5 failures → 10 s → 5 min max, single half-open probe); optional health checks; the Remote client reconnects at most 8 times.
* **Search:** Google, Bing, DuckDuckGo, Brave, Yahoo and Startpage via adapters that only build the query URL. Suggestions come only from local history, bookmarks and tabs. **No** keystrokes are sent to providers and results are **not** scraped.

## Google / CAPTCHA behaviour

NEBULA X does **not** solve, hide or bypass CAPTCHAs, and it does not spoof browser identity (Fast mode forwards your real browser's User-Agent; Remote uses the real browser's own UA). What it does:

* It never sends automatic or duplicate search queries.
* Cookies are kept per session and per browsing context, so once you pass Google's check, the next searches usually go through.
* 403 / 429 / CAPTCHA responses are **classified separately** from connection errors (`x-nebula-class`, Performance panel).
* The real verification page stays visible. A banner explains the cause (a shared datacenter IP), shows the same query as buttons for other engines, and offers to open the page in a real engine (Remote).
* In the live test here, Google answered the first search with `/sorry/index` (the "unusual traffic" page), which is expected for a datacenter IP. NEBULA X showed that page unchanged and offered the alternatives. The CAPTCHA widget needs `www.gstatic.com`, which was blocked in the test environment.

## Security

* **SSRF / DNS rebinding:** names are resolved on the server and the request is blocked if any resolved address is private, loopback, link-local, CGNAT, multicast or another special range (including IPv4-mapped, NAT64 and 6to4). The connection is **pinned** to the validated IP. Local names (`localhost`, `*.local`, `*.internal`, `*.lan`), credentialed URLs, ambiguous numeric hosts and ports outside the allowlist are rejected. Applies to Fast, the WebSocket bridge, Wisp and Remote (GuardProxy).
* **TLS:** certificates are always validated (`rejectUnauthorized: true`). Failures are reported as a distinct `tls` error.
* **Isolation:** a separate cookie jar per session and per context. Upstream `Set-Cookie` never reaches your browser. User-specific content is never put in the shared cache (requests with Authorization, responses with Set-Cookie, HTML and non-public responses are excluded).
* **Limits:** rate limiting per session and per client IP (behind `TRUST_PROXY` the client is the right-most `X-Forwarded-For` entry, the one the trusted proxy added, so visitors no longer share the proxy's address and forged entries are ignored), a concurrency limit per session (with a tested permit-leak guard), WebSocket limits, request-body / CSS / cache / download size limits, and Remote context and page limits.
* **Authentication:** `NEBULA_ACCESS_PASSWORD` (HMAC session cookie, rate-limited login), a CSRF header requirement on all mutating API calls, Secure/HttpOnly/SameSite cookies.
* **Flood limits:** total open sockets are capped, long-lived sockets are capped per client address, slow header uploads time out, request bodies are streamed with a size cap, and the cache never takes more than a fixed share of memory. HSTS is sent on HTTPS.
* **Origin isolation:** with `NEBULA_CONTENT_ORIGIN`, proxied pages run on a separate origin from the UI. **Recommended in production.**
  The second hostname can be a custom domain pointing at the same server, or, without one, the relay in `edge/edge.mjs`
  run as a second service (for example a free Render web service: start command `node edge/edge.mjs`, env
  `NEBULA_UPSTREAM=https://<main service>`, `NEBULA_EDGE_KEY=<random, same on both>`, `TRUST_PROXY=true`). The main
  server then gets `NEBULA_CONTENT_ORIGIN=https://<relay service>` and the same `NEBULA_EDGE_KEY`. The relay proves
  itself with that key; its headers are removed before anything is proxied, and requests that forge them are refused.
  `npm run test:e2e:edge` runs the whole browser suite through the relay.

## Environment variables

All variables, with defaults, are in [`.env.example`](.env.example). The most important ones:

| Variable | Default | Description |
|---|---|---|
| `PORT` / `HOST` | 8080 / 0.0.0.0 | Listen address |
| `NEBULA_ACCESS_PASSWORD` | — | Password protection (**strongly recommended**) |
| `NEBULA_SECRET` | auto (`data/.secret`) | Session HMAC key |
| `NEBULA_CONTENT_ORIGIN` | — | Separate origin for proxied content |
| `NEBULA_EDGE_KEY` | — | Shared key (≥32 chars) of the content-origin relay, when the content origin is served by `edge/edge.mjs` |
| `NEBULA_EGRESS_PROXIES` | — | Authorized upstream proxies (comma-separated) |
| `NEBULA_EGRESS_INCLUDE_DIRECT` | true | Use the server's own network as an egress option |
| `NEBULA_EGRESS_PROXY_DNS` | local | `proxy`: let the egress proxy resolve DNS (for networks without local DNS). Literal IPs and local names are still blocked. |
| `NEBULA_ALLOWED_PORTS` | 80,443,8080,8443 | Allowed target ports |
| `NEBULA_ALLOW_PRIVATE_TARGETS` | false | **Testing only**: turns off private-network protection |
| `NEBULA_RATE_LIMIT_PER_MINUTE` | 3000 | Requests per minute per session and per IP |
| `NEBULA_CACHE_MAX_BYTES` | 256 MB, at most 15% of the memory limit | In-memory shared cache for public static files (about 77 MB on a 512 MB host) |
| `NEBULA_MAX_CONNECTIONS` | 4000 | Open sockets the server accepts in total |
| `NEBULA_MAX_SOCKETS_PER_IP` | 64 | WebSocket / Wisp / Remote connections one client address may hold open at once |
| `NEBULA_REMOTE_*` | see .env.example | Remote Browser limits |
| `NEBULA_ADBLOCK` | true | Built-in ad and tracker blocker (users can still switch it off, globally or per site, in the Privacy center) |
| `NEBULA_ADBLOCK_LISTS` | AdGuard Base, Turkish, DNS filter | Comma-separated filter list URLs (`hosts:` prefix = DNS-style list, used for third-party hosts only) |
| `TRUST_PROXY` | false | Use X-Forwarded-* headers (behind NGINX) |

## Built-in ad and tracker blocker

The server loads AdGuard's filter lists (Base, Turkish and the DNS filter, from the official
[FiltersRegistry](https://github.com/AdguardTeam/FiltersRegistry)), keeps them in `data/adblock/` and refreshes them
every 24 hours. In Fast mode, a matching request is answered by NEBULA X before anything is sent upstream (a blocked
script gets an empty script, a blocked frame an empty page), and ad slots are hidden with the lists' element-hiding
rules. The toolbar shield shows how many requests were blocked on the current site; the Privacy center switches the
blocker off entirely or for single sites, and holds **My rules** (your own rules, same syntax) and the **element
picker** ("Hide an element on this page…": click something and it stays hidden on that site). Measured on the build
machine with the real lists (2.0): about 234,000 network and 15,600 hiding rules, ~0.3 s to load, ~20 µs per request
check, 17 MB retained heap, and server memory after 45 s idle 152 MB with the blocker vs 135 MB without it.
Host lists are packed into sorted strings, and patterns are matched by a linear glob matcher (no regular
expressions), so no rule and no URL can make matching slow.

Scriptlet rules (`site#%#//scriptlet(...)`, `#@%#`, `$jsinject`) are used by the Windows and Android browsers only:
they run NEBULA X's own implementation of 19 common scriptlets (`native/scriptlets.js`) in each page before its own
scripts, which is how YouTube's video ads are removed (raw JavaScript from a list is never run). The proxy website does
not inject them. Not supported (these rules are skipped rather than guessed at): regular-expression rules, generic
scriptlets, extended CSS (`#?#`, `#$#`) and options that rewrite requests (`removeparam`, `csp`, `replace`, ...). In Compatibility mode the
traffic is encrypted end to end, so only the host name is known: there the blocker refuses tunnels to hosts on the DNS
filter and plain `||host^` rules (like DNS-level blocking; the global switch applies, per-site exceptions cannot).
Remote Browser mode is not filtered. The filter lists are AdGuard's work, under their own licence (GPL-3.0); they are downloaded at
run time and are not part of this repository.

## Native browsers (Windows and Android)

The same interface (`web/`, built with `vite build --mode native`) drives a real browser engine instead of the
proxy. The interface reports where the page area is; the app puts the active tab's own page view exactly there and
keeps it in step (tabs, address bar, back/forward, find, zoom, downloads, permissions, menus). Pages never pass
through a server. The interface and pages are separate views: pages cannot send commands to the app.

| | Windows (`desktop/`) | Android (`android/browser/`) |
|---|---|---|
| Engine | Chromium (Electron 45), one `WebContentsView` per tab, sandbox + site isolation | Android System WebView (updated by Google Play), one `WebView` per tab |
| Ad / tracker blocker | AdGuard Base + Turkish + DNS filter lists, refreshed daily: network requests, element hiding (user stylesheet) and scriptlets (YouTube video ads) | the same lists and rules; the filter engine is a Java port checked against the TypeScript one (`npm run test:android-engine`: 0 differences on 174 730 requests) |
| HTTPS-first | yes, falls back to HTTP once with a notice | yes, the same |
| Third-party cookies | blocked (switchable) | blocked (switchable) |
| Global Privacy Control | `Sec-GPC: 1` header + `navigator.globalPrivacyControl` | `navigator.globalPrivacyControl`; the header where the WebView supports custom headers (otherwise only on the page's own load) |
| Pop-ups | only after a click; others blocked with a notice | the same |
| Incognito | separate in-memory profile, wiped when the last incognito tab closes | separate WebView profile, deleted when the last incognito tab closes (needs WebView with multi-profile support) |
| Also | downloads with progress, per-site permissions, context menu, print, reading mode, dark colours, element picker, find, zoom, default-browser setting, performance monitor | long-press menu (links, images), downloads to *Download*, file uploads, full-screen video, camera / microphone / location after asking, Share → NEBULA X, default-browser role, hardware keyboard shortcuts |

Build:

```bash
# Windows installer (built on Linux too; needs makensis): desktop/release/NEBULA-X-Setup-2.1.0.exe
cd desktop && npm ci && cd .. && npm run desktop:win
# Android (JDK 17, Android SDK platform 35 + build-tools 34): interface + page script into the APK's assets, then Gradle
npm run android:assets
cd android && gradle :browser:assembleRelease   # → browser/build/outputs/apk/release/
```

Sign the APK with your own key (the `NEBULA_KEYSTORE…` variables below, or `apksigner`); never commit the key.

Tests: `xvfb-run -a npm run test:desktop` (the desktop app against a local fixture site: blocking, element hiding,
pop-ups, permissions, downloads, HTTPS fallback, incognito), `npx playwright test -c playwright.android.config.ts`
(the Android interface against a stand-in for the app's bridge, and the page script in real pages), and
`npm run test:android-engine` (Java filter engine = TypeScript filter engine on the real lists).

Limits: the Windows build was produced and checked on Linux (icon, version info, installer), not run on Windows;
the installer is not code-signed, so SmartScreen warns before the first start. The Android app was built and its
parts tested on a computer, not run on a phone in this environment. Some sign-in pages (e.g. Google) can refuse
embedded browser engines; NEBULA X does not disguise itself to get around that.

## Technical limitations (honest list)

1. **Fast mode does not rewrite JavaScript source.** It intercepts fetch, XHR, WebSocket and DOM URL properties at runtime, but code that builds URLs in unusual ways, or scripts that check `location.origin`, can break. Automatic mode detects this with **measured signals** (errors, empty framework pages) and switches to Compat or Remote.
2. **Shared origin:** without `NEBULA_CONTENT_ORIGIN`, all proxied sites share the UI's origin, so site JS could in principle reach other sites' localStorage and the UI. Set a separate origin in production.
3. **Compatibility mode** stores cookies in the browser's IndexedDB (Scramjet), so it is **disabled in incognito**. It needs a service worker, which means HTTPS or localhost. Wisp traffic leaves **directly from the server**; the `NEBULA_EGRESS_PROXIES` proxies are not used for it. Its DNS is resolved locally on the server.
4. **Remote Browser** uses the most bandwidth and server resources (each context is a real browser). Video and audio are not streamed (picture only). Clipboard and IME support is basic. Chromium runs headless, and some sites treat headless browsers differently.
5. **Not anonymous:** sites see the server's (or egress proxy's) IP address. The server operator can see the traffic. Incognito only means "nothing is kept on disk".
6. **Google and other search engines** may show robot checks to datacenter IPs regardless of the software. NEBULA X does not prevent or bypass this; it only explains it and offers alternatives.
7. **Test environment limits:** in the environment used for this build, only Chromium was installed (Firefox and WebKit were unavailable there; they are included in the Docker image). No Docker daemon was available, so the `Dockerfile` and `docker-compose.yml` are **not build-tested** (`docker compose config` validated). Live tests used only en.wikipedia.org and www.google.com; their image and CAPTCHA subdomains were blocked by that environment's network, which is why images and the CAPTCHA widget are missing in those tests.
8. **Licences:** Scramjet, scramjet-controller and epoxy-transport are AGPL-3.0 (MercuryWorkshop). If you offer NEBULA X as a network service, make the source available as the AGPL requires.

## Project structure

```
server/src/        Fastify + raw HTTP fast path, proxy engine, security, sessions, remote browser
  proxy/           fastProxy (streaming), rewriteHtml/Css, codec, wsBridge, classify, errorPage
  net/             egress (smart selection), circuit, cache, metrics, limiter, stats
  security/        ip, url, resolver (guarded DNS), guardProxy, errors
  session/         SQLite, cookie jars, SameSite
  remote/          Playwright manager (screencast, input, downloads, popups)
server/public/     runtime.js (Fast mode shim)
web/src/           React 19 + Tailwind 4 + motion UI (desktop + mobile)
tests/             unit, integration, e2e (Playwright), perf (bench.ts), fixtures
deploy/nginx.conf  TLS + WebSocket reverse proxy
```

## Android app (APK) for the proxy website

`android/app/` is a small native shell (no third-party libraries) that opens the NEBULA X web app full-screen in
Android's WebView. It adds what a WebView lacks: downloads into the Downloads folder, file uploads,
full-screen video, the back button (goes back in the tab, closes the tab grid / menu), **Share → NEBULA X**
for links from other apps (opens `/?open=<link>`), and an offline screen. HTTPS only; TLS errors are never
bypassed; camera, microphone and location are not granted to proxied sites. Android 10 or newer.

Build (JDK 17+, Gradle 8.9+, Android SDK with `platforms;android-35` and `build-tools;34.0.0`):

```bash
cd android
echo "sdk.dir=$ANDROID_HOME" > local.properties
# Your own signing key — never commit it:
export NEBULA_KEYSTORE=/path/to/key.jks NEBULA_KEYSTORE_PASSWORD=… NEBULA_KEY_ALIAS=… NEBULA_KEY_PASSWORD=…
gradle :app:assembleRelease -Pnebula.url=https://your-nebula-host/
# → app/build/outputs/apk/release/app-release.apk
```

An update installs over the previous version only when it is signed with the same key.
