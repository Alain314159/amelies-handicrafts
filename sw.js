/* Amélie's Handicrafts · service worker: el sitio funciona sin conexión.
   - HTML y datos.json: primero la red, si no hay internet usa la copia guardada.
   - Fotos, CSS y JS: primero la copia guardada, si no está la baja y la guarda.
   Al publicar una versión nueva del sitio, sube la versión del caché. */
var CACHE = "amelies-v1";
var NUCLEO = ["./", "index.html", "estilos.css", "app.js", "datos.json", "logo.jpg", "favicon.svg"];

self.addEventListener("install", function (ev) {
  ev.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(NUCLEO); }));
});

self.addEventListener("activate", function (ev) {
  ev.waitUntil(caches.keys().then(function (nombres) {
    return Promise.all(nombres.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }));
});

self.addEventListener("fetch", function (ev) {
  var url = new URL(ev.request.url);
  if (url.origin !== self.location.origin || ev.request.method !== "GET") return;
  var esVivo = url.pathname.endsWith("index.html") || url.pathname.endsWith("/") || url.pathname.endsWith("datos.json");
  if (esVivo) {
    ev.respondWith(fetch(ev.request).then(function (res) {
      var copia = res.clone();
      caches.open(CACHE).then(function (c) { c.put(ev.request, copia); });
      return res;
    }).catch(function () { return caches.match(ev.request); }));
  } else {
    ev.respondWith(caches.match(ev.request).then(function (res) {
      if (res) return res;
      return fetch(ev.request).then(function (r) {
        var copia = r.clone();
        caches.open(CACHE).then(function (c) { c.put(ev.request, copia); });
        return r;
      });
    }));
  }
});
