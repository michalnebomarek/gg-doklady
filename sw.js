// Service worker: appka funguje i bez signálu. Ukládá jen vlastní soubory appky,
// žádná data dokladů. Při nové verzi změň VERSION (stejně jako v js/version.js).
const VERSION = "0.10.5";
const CACHE = `gg-doklady-${VERSION}`;
const FILES = [
  "./", "index.html", "manifest.webmanifest",
  "css/fonts.css", "css/tokens.css", "css/app.css",
  "js/version.js", "js/app.js", "js/ui.js", "js/bank.js", "js/views-extra.js", "js/qr.js", "js/photo.js", "js/google.js", "js/store-google.js", "js/sheet-logic.js", "js/views-google.js", "vendor/jsQR.js", "js/format.js", "js/logic.js", "js/store.js", "js/defaults.js", "js/demo-data.js",
  "assets/fonts/inter-latin-400-normal.woff2", "assets/fonts/inter-latin-500-normal.woff2",
  "assets/fonts/inter-latin-600-normal.woff2", "assets/fonts/inter-latin-700-normal.woff2",
  "assets/fonts/inter-latin-ext-400-normal.woff2", "assets/fonts/inter-latin-ext-500-normal.woff2",
  "assets/fonts/inter-latin-ext-600-normal.woff2", "assets/fonts/inter-latin-ext-700-normal.woff2",
  "assets/logo/wordmark-blk.png", "assets/logo/symbol-blk.png",
  "icons/icon-192.png", "icons/favicon-32.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("gg-doklady-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Jen soubory appky (stejný původ). Nejdřív síť, při výpadku cache.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html"))),
  );
});
