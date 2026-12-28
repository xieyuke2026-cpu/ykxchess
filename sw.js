// cache-first for static assets (instant open), network for API
const CACHE = "ykx-chess-v22";
const CORE = [".", "index.html", "assets/css/app.css", "manifest.webmanifest",
  "assets/icons/icon-192.png", "assets/icons/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  const isPage = e.request.mode === "navigate" ||
    url.pathname.endsWith("/") || url.pathname.endsWith(".html");
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const network = fetch(e.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached || new Response("offline", { status: 503 }));
      return isPage ? network : (cached || network);
    })
  );
});
self.addEventListener("push", (e) => {
  let data = { title: "ykx-chess", body: "" };
  try { data = e.data.json(); } catch (err) { /* ignore */ }
  e.waitUntil(self.registration.showNotification(data.title || "ykx-chess", {
    body: data.body || "",
    icon: "assets/icons/icon-192.png",
    badge: "assets/icons/icon-192.png"
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window" }).then((list) => {
    if (list.length) return list[0].focus();
    return clients.openWindow(".");
  }));
});
