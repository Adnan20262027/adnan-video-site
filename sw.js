const CACHE_NAME = "adnan-admin-shell-v1";
const SHELL = ["/admin.html", "/manifest.webmanifest", "/pwa-icon.svg", "/pwa-icon-192.png", "/pwa-icon-512.png"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Never cache authentication, admin API, live statistics, control.json or GitHub proxy responses.
  if (url.pathname.startsWith("/api/") || url.pathname.includes("/stats") || url.pathname.endsWith("/control.json")) return;
  if (url.pathname === "/admin.html" || url.pathname === "/manifest.webmanifest" || url.pathname === "/pwa-icon.svg" || url.pathname === "/pwa-icon-192.png" || url.pathname === "/pwa-icon-512.png") {
    event.respondWith(fetch(event.request, { cache: "no-store" }).then((response) => {
      if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()));
      return response;
    }).catch(() => caches.match(event.request)));
  }
});
