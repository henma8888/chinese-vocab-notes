const CACHE_NAME = "zh-vocab-notes-v1";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./css/style.css",
  "./js/app.js",
  "./js/writer.js",
  "./js/dictation.js",
  "./js/games.js",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];
const DATA_ASSETS = [
  "./data/p1-p3.json",
  "./data/p4-p6.json",
  "./data/s1-s3.json",
  "./data/s4-s6.json",
  "./data/scramble.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(SHELL_ASSETS.concat(DATA_ASSETS)).catch(() => undefined)
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Dynamically cache hanzi-writer JS and stroke-order JSON from jsDelivr so viewed chars work offline!
  const isHanziCdn = url.hostname === "cdn.jsdelivr.net" && url.pathname.includes("hanzi-writer");
  if (isHanziCdn) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
          }
          return res;
        }).catch(() => cached);
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  const isDataJson = url.pathname.includes("/data/") && url.pathname.endsWith(".json");
  if (isDataJson) {
    // Network-first so edits on GitHub sync automatically when online, fall back to cache offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // App shell: stale-while-revalidate
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const netFetch = fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached || (req.mode === "navigate" ? caches.match("./index.html") : undefined));
      return cached || netFetch;
    })
  );
});
