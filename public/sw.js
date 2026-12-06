// Simmer service worker: keeps the app shell available offline, and keeps pictures from other sites once seen.
const CACHE = "simmer-v3";
const STATIC = "simmer-static-v1";
const PICTURES = "pictures"; // pictures from other sites, kept across versions (Nov 11)
const KEEP_STATIC = 120;
const KEEP_PICTURES = 60;
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== STATIC && k !== PICTURES).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  // Pictures from other sites (Sam, Nov 11: they appeared late on each open): kept once seen, served from here after.
  if (request.method === "GET" && request.destination === "image" && url.origin !== location.origin) {
    e.respondWith(caches.open(PICTURES).then(async (c) => {
      const hit = await c.match(request);
      if (hit) return hit;
      try {
        const res = await fetch(request);
        if (res.status === 200 || res.type === "opaque") {
          e.waitUntil(c.put(request, res.clone()).then(() => trim(c, KEEP_PICTURES)).catch(() => {}));
        }
        return res;
      } catch {
        return Response.error();
      }
    }));
    return;
  }
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) return;

  // Built assets are content-hashed: cache first in their own bounded cache.
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(
      caches.open(STATIC).then((c) => c.match(request).then((hit) => hit || fetch(request).then((res) => {
        if (res.status === 200) {
          e.waitUntil(c.put(request, res.clone()).then(() => trim(c, KEEP_STATIC)).catch(() => {}));
        }
        return res;
      }).catch(() => Response.error()))),
    );
    return;
  }

  // Pages and everything else: network first, fall back to cache.
  e.respondWith(
    fetch(request)
      .then((res) => {
        if (res.status === 200) {
          const key = request.mode === "navigate" ? (url.pathname === "/" ? "/" : null) : request;
          if (key) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}));
          }
        }
        return res;
      })
      .catch(() => caches.match(request.mode === "navigate" ? "/" : request).then((hit) => hit || Response.error())),
  );
});

// Oldest entries go first once a cache passes `limit` (no timers: runs when one is added).
async function trim(c, limit) { const keys = await c.keys(); for (const k of keys.slice(0, Math.max(0, keys.length - limit))) await c.delete(k); }
