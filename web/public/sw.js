/* NEBULA X service worker: only serves Scramjet (Compatibility mode) frames.
 * Every other request (UI, Fast proxy, API) is left to the network; on Chromium
 * the Static Routing API bypasses this worker entirely for those paths. */
importScripts("/controller/controller.sw.js");

self.addEventListener("install", (event) => {
  if (event.addRoutes && self.URLPattern) {
    const bypass = ["/fp/*", "/fd/*", "/fc/*", "/api/*", "/__nx/*", "/assets/*", "/scramjet/*", "/controller/*", "/epoxy/*", "/rb/*"];
    event.waitUntil(
      event.addRoutes(bypass.map((pathname) => ({ condition: { urlPattern: new URLPattern({ pathname }) }, source: "network" }))).catch(() => {}),
    );
  }
});

self.addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) event.respondWith($scramjetController.route(event));
});
