/* 列國棋局 Kingdoms Gambit service worker: precache shell+assets, /api network-only, offline single player. */
const CACHE = "lieguo-v3";
const ASSETS = [
  "/", "/index.html", "/app.js?v=3", "/style.css?v=3", "/manifest.webmanifest",
  "/hero.webp",
  "/king.webp", "/queen.webp", "/rook.webp", "/bishop.webp", "/knight.webp", "/pawn.webp",
  "/king-thumb.webp", "/queen-thumb.webp", "/rook-thumb.webp",
  "/bishop-thumb.webp", "/knight-thumb.webp", "/pawn-thumb.webp",
  "/icons/icon-192.png", "/icons/icon-512.png",
  "/icons/icon-maskable-512.png", "/icons/apple-touch-180.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(ASSETS.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // network only, never cache

  if (req.mode === "navigate") {
    // network-first for the shell, cached shell offline (single player works offline)
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/").then((r) => r || caches.match("/index.html")))
    );
    return;
  }

  // static assets: stale-while-revalidate
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
