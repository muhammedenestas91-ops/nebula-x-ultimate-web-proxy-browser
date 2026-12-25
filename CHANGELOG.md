# Changelog

All numbers below were measured for this release; how is noted next to each.

## 2.1.1 — 2026-12-25 (Windows and Android browsers)

### Fixed
- **YouTube video ads played in the browsers.** They come from the same servers as the videos, so blocking by address
  cannot stop them; AdGuard's lists remove them with *scriptlets*, which the engines skipped. Both engines now read
  `site#%#//scriptlet(…)` rules, their `#@%#` exceptions and `$jsinject`, and the apps run NEBULA X's own
  implementation (native/scriptlets.js) of 19 common scriptlets (set-constant, json-prune, json-prune-fetch-response,
  json-prune-xhr-response, abort-on-property-read/write, abort-current-inline-script, prevent-fetch/xhr/window-open,
  prevent/adjust-setTimeout/setInterval, remove-attr/class, set-cookie, set-local/session-storage-item) in every page
  before its own scripts. A list's raw JavaScript is never run. 4 060 scriptlet rules apply from the current lists;
  the Java and TypeScript engines give the same scriptlets for all 1 514 sampled sites. YouTube can still change how it
  delivers ads (for example inside the video stream itself); the lists are refreshed daily to follow.
- **Android: crash when opening the cookie list** on newer WebView versions ("Must be called on the UI thread"): the
  profile's cookie store is now taken on the UI thread. Downloads are started on the UI thread too.

### Tests
- Unit 66/66 (scriptlet parsing, exceptions, `site.*`, raw JavaScript skipped); Android page script 8/8 (a stand-in
  player: inline data, `JSON.parse`, `fetch` and `XMLHttpRequest` answers lose their ad entries; pages without
  scriptlets untouched); desktop app 9/9 (scriptlets run in a real Electron page, not on an allow-listed site);
  engine comparison: 0 differences.
- Not tested on a phone here (the build machine has no Android device); the website (proxy) is unchanged.

## 2.1.0 — 2026-12-25

### New: NEBULA X as a real browser for Windows and Android
- **Windows (.exe installer)** and **Android (APK, "NEBULA X Tarayıcı")** browsers with the same interface and themes as
  the website. Pages open **directly, without the proxy**, in Chromium (Windows) or Android System WebView. The proxy
  website is unchanged.
- **Shield** like Brave's: AdGuard ad and tracker blocking (network + element hiding), HTTPS-first with HTTP fallback,
  third-party cookies blocked, Global Privacy Control, pop-up blocker, clear-on-exit, separate incognito profiles.
- Browser basics: tabs, downloads with progress, per-site permissions (camera, microphone, location, protected content),
  context / long-press menus, find, zoom, print, reading mode, dark colours, element picker, default-browser setting,
  links from other apps, full-screen video, file uploads, performance monitor.
- Android: the filter engine is a Java port of the website's TypeScript engine; on the real lists both give the same
  answer for all 174 730 sampled requests, hosts, page exceptions and element-hiding styles (8–11 µs per check on a JVM).
- Phone layout: the shield shows how many ads and trackers were blocked on the page.

### Tests
- Desktop app: 8 Playwright tests against a local fixture site (dev and packaged builds).
- Android: 6 Playwright tests (interface ↔ app bridge protocol, page script) and the engine comparison.
- Website: unit 65/65, end-to-end 37/37 unchanged.

## 2.0.0 — 2026-12-21

### New
- **Built-in ad and tracker blocker** with AdGuard's filter lists (Base, Turkish, DNS filter), refreshed daily.
  Switch it off completely (Settings → Privacy) or for one site, hide any element with the element picker, write
  your own rules (Privacy center → My rules). Blocked counts on the toolbar shield and the New Tab page.
  Compatibility mode: host-level blocking of ad and tracker servers.
- **Reading mode** (F9): text size, light / sepia / dark colours, read aloud.
- **Dark colours per site**, **print** (Ctrl+P), **picture-in-picture** button on videos.
- **Sound indicator** on tabs, one click to mute.
- **Open on phone**: QR code for the current page.
- **Zoom remembered per site**, **bookmarks bar** (Ctrl+Shift+B), **Ctrl+1…9** to switch tabs.
- **Games**: StarWing, Memory, XOX, Neon Duel (2 players), Reflex Arena (up to 4 players), all touch-friendly.
- **Settings → About** with the version and this list; a one-time "what's new" note on the New Tab page.
- Android app 2.0 (versionCode 2): installs over 1.0, same signature.

### Faster and lighter
- Rarely used parts (games, settings, privacy and performance panels, QR dialog, Remote Browser view) load on
  demand and are prefetched a few seconds after start-up. Start-up script 644 KB → 564 KB (brotli 175 KB → 156 KB).
- The app asks for its session while its code is still downloading.
- New Tab usable (median of 5–7 cold loads, local production build, 150 ms latency and 10 Mbit/s emulated):
  desktop 1052–1071 ms → 884–913 ms; Pixel 7 profile with 4× CPU slowdown 1362–1455 ms → 1260–1278 ms.
- Ad blocker memory with the real lists: retained heap 37.6 MB → 17.2 MB; server memory after 45 s idle
  176–179 MB → 152 MB (135 MB with the blocker off). Same decisions as before on 163 344 sampled requests.

### Security and fixes (from a full code review)
- Filter patterns are matched without regular expressions: one crafted rule (`*a*a*a*a*b`) used to take 15 s on a
  100-character URL and block the server for everyone; now under 2 ms on an 8 KB URL.
- The shared cache only stores and serves responses to requests that carried no cookies of the session.
- Pages can no longer: open tabs or trigger shortcuts from a background tab, open more than 5 tabs per 10 s, fake
  element-picker results, ask for permissions in another site's name, put another site's address into the
  history, skip camera / microphone / location prompts through the prototypes, or set cookies of other sites.
- Compatibility-mode tunnels check the resolved address with the same private-network rules as Fast mode.
- Stuck de-duplicated requests, unbounded inline-style buffers, cut-off large CSS files, unbounded own-rule
  memory and WebSocket queues are fixed or capped.
- Shortcuts no longer take keys from text fields; title changes keep the tab's sound and reading state; dark
  colours no longer show pictures as negatives; history keeps forward pages when the mode changes; "Delete
  everything" cannot be written back; a part that fails to load shows a reload button instead of a blank page.

## 1.0.0 — 2026-12-20

First release: Fast proxy, Compatibility (Scramjet + Wisp) and Remote Browser engines with Automatic mode, the full
browser interface (tabs, groups, bookmarks, history, downloads, privacy center, performance monitor), Turkish and
English UI, themes, phone layout, PWA and Android app.
