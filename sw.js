/* Amélie's Handicrafts · service worker: el sitio funciona sin conexión
   Y siempre muestra la última versión cuando hay internet.
   - HTML (incluidas navegaciones a /panel, /privacidad y /pieza/*),
     datos.json, CSS y JS: primero la red con revalidación condicional
     (no-cache, aprovecha el ETag: un 304 si no cambió); si la red tarda
     más de 3 s o falla, se sirve la copia guardada y la red sigue en
     segundo plano actualizando la copia para la próxima visita.
   - Fotos y logo, también las del Worker amelies-fotos y las de
     Supabase Storage: al momento desde la copia guardada y se
     actualizan en segundo plano, con tope de entradas para no llenar
     el teléfono. Sin conexión, el catálogo se ve con sus fotos.
   - Las claves de caché van sin query (?utm_source=..., ?pieza=...):
     una sola copia por dirección, no una por combinación de parámetros.
   Cuando se publica una versión nueva, el service worker nuevo toma el
   control enseguida y la página se recarga sola una vez. */
/* v4: la v3 guardaba respuestas opacas (no-cors) sin ver su status,
   así que un 404/502 del Worker quedaba cacheado como si fuera la
   foto; subir la versión purga esas copias envenenadas. */
var CACHE = "amelies-v4";
var CACHE_FOTOS = "amelies-fotos-v4";
var TOPE_FOTOS = 160;
var TIMEOUT_MS = 3000;
var NUCLEO = ["./", "index.html", "estilos.css", "comun.js", "app.js", "datos.json", "logo.jpg", "favicon.svg", "privacidad.html"];
var VIVO = ["index.html", "datos.json", "comun.js", "app.js", "estilos.css"];
/* Orígenes de fotos permitidos para la caché en tiempo de ejecución.
   Cualquier otro origen se deja pasar sin tocar (Supabase API, eventos,
   Instagram...), para no guardar respuestas de datos ni de terceros. */
var ORIGENES_FOTOS = [
  "https://amelies-fotos.tienda-ul5r2q.workers.dev",
  "https://cjquipvwiccvimfyujxw.supabase.co"
];

function esVivo(url) {
  if (url.pathname === "/" || url.pathname.endsWith("/")) return true;
  return VIVO.some(function (n) { return url.pathname.endsWith("/" + n); });
}

function esFotoExterna(url) {
  if (ORIGENES_FOTOS.indexOf(url.origin) === -1) return false;
  /* solo fotos: el Worker en /foto y el bucket público de Storage */
  return url.pathname === "/foto" ||
    url.pathname.indexOf("/storage/v1/object/public/catalogo/") === 0;
}

/* clave sin query: /?pieza=appa&utm_source=x y / comparten copia */
function claveSinQuery(url) {
  return url.origin + url.pathname;
}

function guardar(cacheNombre, clave, respuesta) {
  var copia = respuesta.clone();
  return caches.open(cacheNombre).then(function (c) { return c.put(clave, copia); })
    .catch(function () { /* sin espacio: el sitio sigue igual */ });
}

/* borra las fotos más viejas (orden de inserción) hasta quedar en el tope */
function podarFotos() {
  return caches.open(CACHE_FOTOS).then(function (c) {
    return c.keys().then(function (claves) {
      var sobran = claves.length - TOPE_FOTOS;
      if (sobran <= 0) return null;
      return Promise.all(claves.slice(0, sobran).map(function (k) { return c.delete(k); }));
    });
  }).catch(function () { return null; });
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
      /* Solo cachés propias: en un origen compartido (GitHub Pages)
         borrar todas arrasaba las de otros sitios del mismo origen. */
      return Promise.all(nombres
        .filter(function (n) {
          return n.indexOf("amelies-") === 0 && n !== CACHE && n !== CACHE_FOTOS;
        })
        .map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* primero la red, con timeout: si tarda o falla, la copia guardada */
function redPrimero(ev, url) {
  var clave = claveSinQuery(url);
  var esNavegacion = ev.request.mode === "navigate";
  var red = fetch(ev.request.url, { cache: "no-cache" }).then(function (res) {
    /* solo guardar respuestas buenas: un error guardado se vería siempre.
       En navegaciones a /pieza/* y /panel también se guarda la página,
       para poder abrirla sin conexión. Guardar va dentro de waitUntil
       (#78/#79): si la copia ganó el timeout, la respuesta ya se sirvió
       y sin waitUntil el navegador podía terminar el SW antes de que
       la copia nueva quedara guardada. */
    /* con ?pieza=/?evento= el HTML trae title/OG de esa pieza/evento
       (middleware #38/#61): guardarlo bajo la clave sin query
       envenenaría la copia de / al servirla sin conexión */
    var ogDinamico = url.searchParams.has("pieza") || url.searchParams.has("evento");
    if (res.ok && !ogDinamico) ev.waitUntil(guardar(CACHE, clave, res));
    return res;
  });
  /* waitUntil registrado ya, en síncrono desde el fetch: mantiene vivo
     el evento hasta que la red resuelva y pueda registrar el guardado,
     aunque el timeout ya haya servido la copia. */
  ev.waitUntil(red.catch(function () { return null; }));
  var copiaGuardada = caches.match(clave, { ignoreSearch: true }).then(function (res) {
    if (res || !esNavegacion) return res;
    /* navegación sin copia propia (p. ej. /panel sin visitar): el
       catálogo guardado es mejor que el error del navegador */
    return caches.match(self.location.origin + "/index.html", { ignoreSearch: true });
  });
  return copiaGuardada.then(function (copia) {
    if (!copia) return red;
    var vencio = new Promise(function (resolve) {
      setTimeout(function () { resolve(copia); }, TIMEOUT_MS);
    });
    /* si la red gana, se sirve fresca; si vence el timeout o la red
       falla, la copia. La petición sigue viva y actualiza la copia. */
    return Promise.race([red, vencio]).catch(function () { return copia; });
  });
}

/* fotos: al momento desde la copia, y se actualizan en segundo plano */
function fotoPrimeroCopia(ev, url, externa) {
  var cacheNombre = externa ? CACHE_FOTOS : CACHE;
  /* en fotos externas la query SÍ distingue la imagen (?w= y ?src=),
     así que la clave la conserva; en las propias se guarda sin query */
  var clave = externa ? ev.request.url : claveSinQuery(url);
  /* Fondo registrado en síncrono desde el fetch (#78/#79): la búsqueda
     en caché es asíncrona y sin esto el evento podía terminar antes de
     registrar el guardado/borrado de la foto en waitUntil. */
  var avisarFin;
  var fondo = new Promise(function (resolve) { avisarFin = resolve; });
  ev.waitUntil(fondo);
  return caches.match(clave, { ignoreSearch: !externa }).then(function (copia) {
    function pedir(modo) {
      var opciones = { cache: "no-cache" };
      if (modo) opciones.mode = modo;
      return fetch(ev.request.url, opciones);
    }
    function borrarCopia() {
      return caches.open(cacheNombre)
        .then(function (c) { return c.delete(clave); })
        .catch(function () { return null; });
    }
    /* Solo se guarda una foto de verdad, con status legible: 2xx y
       tipo imagen. Una respuesta opaca (no-cors) no deja ver si es
       200 o 404/502, y guardarla envenenaba la caché con el error
       como si fuera la foto (#77/#78/#79). Un 404/410 legible además
       borra la copia vieja: la foto ya no existe. */
    /* Devuelve la promesa del trabajo de caché y la registra en
       waitUntil (#78/#79): guardar la foto, podar y borrar la copia
       envenenada por un 404/410 ya no quedan como promesas flotantes
       que el navegador pueda cortar al terminar el SW. */
    function guardarSiFoto(r) {
      var tipo = r.headers.get("content-type") || "";
      if (r.ok && tipo.indexOf("image/") === 0) {
        var guardado = guardar(cacheNombre, clave, r).then(function () {
          return externa ? podarFotos() : null;
        });
        ev.waitUntil(guardado);
        return guardado;
      }
      if (r.status === 404 || r.status === 410) {
        var borrado = borrarCopia();
        ev.waitUntil(borrado);
        return borrado;
      }
      return Promise.resolve(null);
    }
    /* Fotos externas en cors: el Worker amelies-fotos y Supabase
       Storage mandan Access-Control-Allow-Origin, así que la
       respuesta es legible y se puede exigir status 2xx antes de
       guardar. Si el CORS rechazara (p. ej. Worker viejo aún sin
       ACAO desplegado), se reintenta en no-cors solo para mostrar
       la foto: esa respuesta opaca NUNCA se guarda. */
    var red = pedir(externa ? "cors" : null).then(function (r) {
      if (r.type === "opaque" || r.status === 0) {
        return pedir("no-cors").catch(function () { return copia; });
      }
      /* encadenado también en la respuesta: sin copia previa, el
         respondWith no termina hasta que la caché quedó al día */
      return guardarSiFoto(r).then(function () { return r; });
    }).catch(function () {
      if (!externa) return copia;
      return pedir("no-cors").catch(function () { return copia; });
    });
    /* el fondo síncrono se cierra cuando la red y su trabajo de caché
       terminan, se sirva la copia o la respuesta fresca */
    red.then(avisarFin, avisarFin);
    if (copia) {
      ev.waitUntil(red.catch(function () { return null; }));
      return copia;
    }
    return red;
  }).catch(function (err) {
    avisarFin();
    throw err;
  });
}

self.addEventListener("fetch", function (ev) {
  if (ev.request.method !== "GET") return;
  var url = new URL(ev.request.url);
  if (url.origin !== self.location.origin) {
    if (esFotoExterna(url)) ev.respondWith(fotoPrimeroCopia(ev, url, true));
    return;
  }
  if (ev.request.mode === "navigate" || esVivo(url)) {
    ev.respondWith(redPrimero(ev, url));
  } else {
    ev.respondWith(fotoPrimeroCopia(ev, url, false));
  }
});
