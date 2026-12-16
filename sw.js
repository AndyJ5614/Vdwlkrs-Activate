// Vdwlkrs Activate service worker: lets the site open with bad or no signal.
// Site files: try the network first (so updates show up right away), fall back to the saved copy.
// Discord profile pictures: use the saved copy right away and update it in the background.

const CACHE = "vdwlkrs-v11";
const CORE = [
  "./",
  "index.html",
  "credits.html",
  "crew.html",
  "crew.js",
  "games.html",
  "games.js",
  "style.css",
  "app.js",
  "reco.js",
  "config.js",
  "vendor/supabase.js",
  "data/badges.json",
  "data/locations.json",
  "assets/avatars/andy.svg",
  "assets/avatars/jp.svg",
  "assets/avatars/mikey.svg",
  "assets/avatars/trent.svg",
  "manifest.webmanifest",
  "assets/icons/icon-192.png",
  "assets/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html")))
    );
    return;
  }

  if (url.hostname === "cdn.discordapp.com") {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const fresh = fetch(req).then((res) => { if (res.ok || res.type === "opaque") cache.put(req, res.clone()); return res; }).catch(() => hit);
        return hit || fresh;
      })
    );
  }
  // Everything else (Supabase, Discord login) goes straight to the network.
});
