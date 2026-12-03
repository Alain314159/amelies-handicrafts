/* Amélie's Handicrafts · service worker: el sitio funciona sin conexión
   Y siempre muestra la última versión cuando hay internet.
   - HTML, datos.json, CSS y JS: primero la red, sin usar el caché del
     navegador; si no hay internet, usa la copia guardada.
   - Fotos y logo: se muestran al momento desde la copia guardada y se
     actualizan en segundo plano, para no gastar datos de más.
   Cuando se publica una versión nueva, el service worker nuevo toma el
   control enseguida y la página se recarga sola una vez. */
var CACHE = "amelies-v1";
var NUCLEO = ["./", "index.html", "estilos.css", "app.js", "datos.json", "logo.jpg", "favicon.svg"];
var VIVO = ["index.html", "datos.json", "app.js", "estilos.css"];

function esVivo(url) {
  if (url.pathname === "/" || url.pathname.endsWith("/")) return true;
  return VIVO.some(function (n) { return url.pathname.endsWith(n); });
}

self.addEventListener("install", function (ev) {
  ev.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(NUCLEO); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (ev) {
  ev.waitUntil(
    caches.keys().then(function (nombres) {
      return Promise.all(nombres.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (ev) {
  var url = new URL(ev.request.url);
  if (url.origin !== self.location.origin || ev.request.method !== "GET") return;
  if (esVivo(url)) {
    // primero la red, sin caché del navegador; si no hay red, la copia guardada
    ev.respondWith(fetch(ev.request.url, {cache: "no-store"}).then(function (res) {
      // solo guardar respuestas buenas: un error guardado se vería siempre
      if (res.ok) {
        var copia = res.clone();
        caches.open(CACHE).then(function (c) { c.put(ev.request, copia); });
      }
      return res;
    }).catch(function () { return caches.match(ev.request); }));
  } else {
    // fotos: al momento desde la copia, y se actualizan en segundo plano
    ev.respondWith(caches.match(ev.request).then(function (res) {
      var red = fetch(ev.request.url, {cache: "no-store"}).then(function (r) {
        // solo guardar fotos de verdad: si falta la foto, Cloudflare
        // devuelve la página principal y eso no es una imagen
        var tipo = r.headers.get("content-type") || "";
        if (r.ok && tipo.indexOf("image/") === 0) {
          var copia = r.clone();
          caches.open(CACHE).then(function (c) { c.put(ev.request, copia); });
        }
        return r;
      }).catch(function () { return res; });
      return res || red;
    }));
  }
});
