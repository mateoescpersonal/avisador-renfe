// Service worker: recibe los avisos push y guarda la app para abrirla rápido.
const CACHE = "hay-sitio-v2";
const ARCHIVOS = ["./", "index.html", "style.css", "app.js", "config.js", "manifest.json", "icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Red primero, saltándose la caché del navegador (así una versión nueva llega al
// momento); la copia guardada solo se usa si no hay conexión.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request.url, { cache: "no-cache" })
      .then((r) => { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request))
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: "¿Hay sitio?", body: e.data?.text() || "" }; }
  e.waitUntil(
    self.registration.showNotification(d.title || "¿Hay sitio?", {
      body: d.body || "",
      tag: d.tag || "renfe",
      icon: "icon-192.png",
      badge: "icon-192.png",
      data: { url: d.url || "https://www.renfe.com/es/es" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data?.url || "https://www.renfe.com/es/es"));
});
