/* Digital Intelligency Academy — PWA service worker.
 * Only the public application shell is cached. API responses, user data,
 * authentication/session endpoints and private media are never cached.
 */
const CACHE_NAME = "dia-academy-shell-v5";
const SHELL_FILES = [
  "/",
  "/index.html",
  "/admin.html",
  "/conditions.html",
  "/verification.html",
  "/style.css",
  "/script.js",
  "/admin.js",
  "/verification.js",
  "/pwa.js",
  "/manifest.webmanifest",
  "/icones/icone-192.png",
  "/icones/icone-512.png",
  "/icones/icone-maskable-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("dia-academy-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Do not cache API data, authenticated content, downloads or private media.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/media/") || url.pathname.startsWith("/images/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        if (response && response.ok && ["/", "/admin", "/conditions", "/admin/"].includes(url.pathname)) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(url.pathname === "/" ? "/" : url.pathname, copy));
        }
        return response;
      }).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(url.pathname)) || (await cache.match("/")) || new Response(
          "<h1>Connexion indisponible</h1><p>Connectez-vous à Internet pour accéder à votre espace de formation.</p>",
          { headers: { "Content-Type": "text/html; charset=utf-8" }, status: 503 }
        );
      })
    );
    return;
  }

  // Cache-first only for known public shell assets; other requests remain network-only.
  if (SHELL_FILES.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      }))
    );
  }
});
