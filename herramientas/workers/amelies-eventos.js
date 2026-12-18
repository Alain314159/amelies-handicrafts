/* Amélie's Handicrafts · eventos del sitio
   - POST /e : guarda un evento (toque en WhatsApp, pieza vista o
     abierta, filtro, búsqueda, hasta dónde se llega).
   - GET /resumen : devuelve las estadísticas agregadas para la
     página de estadísticas, sin contraseña (orden de Alain,
     2026-12-14). Solo agregados anónimos; la página no está
     enlazada en el sitio y lleva noindex.
   Los datos viven en D1 (tabla eventos). Sin datos personales: solo
   qué se tocó y cuándo, y un código anónimo por navegador para contar
   dispositivos distintos (la IP se guarda solo como un código, nunca
   la IP real; el teléfono manda solo su modelo, pantalla e idioma).

   Arreglos de la auditoría (#6, #69, #70 parcial, #85):
   - Lista blanca al guardar: tipo, botón, categoría y pieza tienen
     que existir en el catálogo real (datos.json + productos y
     eventos del panel en Supabase); lo inventado se rechaza y no
     puede inflar «Más pedido». Límite de ritmo por IP+visitante y
     tope de toques de WhatsApp por visitante y pieza al día.
   - No se guarda el término buscado literal ni la resolución
     exacta: la búsqueda cuenta sin palabra y la pantalla se guarda
     por tramos. El idioma se recorta a 2 letras.
   - /resumen no publica celdas pequeñas: todo desglose con menos
     de 5 se suprime, sin búsquedas literales ni resoluciones
     exactas, y las filas viejas que no son del catálogo (pruebas o
     forjadas) no salen. Se cachea 3 minutos en el borde para no
     gastar cuota en cada visita.
   Ronda 2: POST /e acepta también el lote {eventos: [...]} de la
   web (hasta 50, cada uno con la misma validación); las subceldas
   de 1 a 4 dentro de filas grandes salen como null en /resumen;
   GET /ranking devuelve solo las piezas para «Más pedido» sin
   descargar el resumen completo (#76); un catálogo parcial por
   una fuente caída no se cachea 10 minutos.
   Ronda 3: tipo «entrada» y botón «novedades» en la lista blanca
   (la web ya los mandaba y se rechazaban); el lote con fallo
   parcial de BD/catálogo/ritmo responde el error con los índices
   fallidos, nunca 200 perdiendo el evento; la IP se guarda como
   HMAC con el secreto IP_SAL (sin secreto, null: nada reversible
   por diccionario IPv4); /ranking da 0 y no null en subceldas <5
   para que la web no reste NaN al ordenar. */

const ORIGENES = [
  "https://amelies-handicrafts.pages.dev",
  "https://alain314159.github.io",
];
const SITIO = ORIGENES[0];
const SUPABASE = "https://cjquipvwiccvimfyujxw.supabase.co";
// Clave pública (anon) de Supabase: la misma que usa la web.
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcXVpcHZ3aWNjdmltZnl1anh3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkzNjksImV4cCI6MjExMjk2NTM2OX0.zvp9BnezBd6FFV5GtmLtta0OmFzuSy4XIEmNkpb8B3k";

const TIPOS = ["wa", "visor", "vista", "filtro", "buscar", "scroll", "grupo", "corazon", "comentarios", "comentario", "cuenta", "compartir", "instagram", "entrada"];
const BOTONES = new Set(["tarjeta", "visor", "cabecera", "hero", "cierre", "flotante",
  "grupo", "grupo-cierre", "evento", "nativo", "copiado", "video", "google",
  "nuevo", "respuesta", "instagram-cierre", "novedades"]);
const CATEGORIAS_BASE = ["amigurumis", "ramos", "aretes", "llaveros", "gorros",
  "bolsos", "patucos", "accesorios"];
const SCROLL_OK = new Set(["25", "50", "75", "100"]);
const MIN_CELDA = 5;

/* Supresión de celdas pequeñas (#69): un conteo exacto de 1 a 4 se
   publica como null («menos de 5»), también en las SUBceldas de
   una fila que en total sí llega a 5 (p. ej. una pieza con 20
   vistas y 2 toques de WhatsApp ya no enseña ese 2). El 0 se deja:
   no hay ninguna persona detrás. */
function celda(n) {
  return typeof n === "number" && n > 0 && n < MIN_CELDA ? null : n;
}
function suprimir(fila, campos) {
  if (!fila || typeof fila !== "object") return fila;
  const salida = { ...fila };
  for (const campo of campos) {
    if (campo in salida) salida[campo] = celda(salida[campo]);
  }
  return salida;
}
function suprimirLista(lista, campos) {
  return lista.map((f) => suprimir(f, campos));
}

function corsHeaders(origin) {
  const permitido = ORIGENES.includes(origin) ? origin : ORIGENES[0];
  return {
    "Access-Control-Allow-Origin": permitido,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function json(data, status, origin, cacheControl) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": cacheControl || "no-store",
      ...corsHeaders(origin),
    },
  });
}

/* Catálogo real para la lista blanca, en memoria 10 min. Si la red
   falla se usa la última copia buena; sin copia, null. Un catálogo
   PARCIAL (una fuente caída) nunca se cachea 10 min: con copia
   anterior se sigue con ella y se reintenta en 60 s; sin copia se
   usa el parcial solo 60 s (P2 ronda 1). */
let catalogoCache = null;
let catalogoCuando = 0;
let catalogoTtl = 600000;

async function catalogo() {
  if (catalogoCache && Date.now() - catalogoCuando < catalogoTtl) return catalogoCache;
  const cab = { apikey: SUPABASE_ANON, Authorization: "Bearer " + SUPABASE_ANON };
  const traer = (url, headers) => fetch(url, {
    headers, cf: { cacheTtl: 300, cacheEverything: true },
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [datos, productos, eventos] = await Promise.all([
    traer(SITIO + "/datos.json"),
    traer(SUPABASE + "/rest/v1/productos?activo=eq.true&select=slug,titulo,categoria_slug", cab),
    traer(SUPABASE + "/rest/v1/eventos?select=slug,titulo", cab),
  ]);
  const completo = !!datos && Array.isArray(productos) && Array.isArray(eventos);
  if (!completo && catalogoCache) {
    catalogoCuando = Date.now();
    catalogoTtl = 60000;
    return catalogoCache;
  }
  if (!datos && !productos && !eventos) return catalogoCache;
  const piezas = new Set();
  const categorias = new Set(CATEGORIAS_BASE);
  for (const cat of (datos && datos.categorias) || []) {
    if (cat.slug) categorias.add(cat.slug);
    for (const f of cat.fotos || []) {
      if (f.titulo) piezas.add(f.titulo);
      if (f.slug) piezas.add(f.slug);
    }
  }
  for (const p of productos || []) {
    if (p.titulo) piezas.add(p.titulo);
    if (p.slug) piezas.add(p.slug);
    if (p.categoria_slug) categorias.add(p.categoria_slug);
  }
  for (const e of eventos || []) {
    if (e.titulo) piezas.add(e.titulo);
    if (e.slug) { piezas.add(e.slug); piezas.add("evento:" + e.slug); }
  }
  if (!piezas.size) return catalogoCache;
  catalogoCache = { piezas, categorias };
  catalogoCuando = Date.now();
  catalogoTtl = completo ? 600000 : 60000;
  return catalogoCache;
}

/* Límite de ritmo en memoria del isolate (mejor esfuerzo). En Cuba
   mucha gente comparte IP, así que el tope fino es por
   IP+visitante y el de IP sola es alto. */
const ritmo = new Map();
function dentroDeRitmo(clave, tope) {
  const ahora = Date.now();
  const lista = (ritmo.get(clave) || []).filter((t) => ahora - t < 60000);
  if (lista.length >= tope) { ritmo.set(clave, lista); return false; }
  lista.push(ahora);
  ritmo.set(clave, lista);
  if (ritmo.size > 5000) ritmo.clear();
  return true;
}

/* Pantalla por tramos, nunca la resolución exacta (#69/#70). */
function tramoPantalla(pan) {
  const m = String(pan || "").match(/^(\d{2,5})x(\d{2,5})$/);
  if (!m) return null;
  const ancho = Number(m[1]);
  if (ancho <= 480) return "hasta 480";
  if (ancho <= 768) return "481-768";
  if (ancho <= 1024) return "769-1024";
  return "más de 1024";
}

/* Código de IP para la BD: HMAC-SHA256 con el secreto IP_SAL del
   Worker. Un SHA-256 pelado de una IPv4 se revierte por diccionario
   (2^32 candidatos); con sal secreta no. Sin IP_SAL configurado se
   guarda null antes que un código reversible: se pierde el conteo
   de IPs distintas, nunca la privacidad. La sal no va en el repo. */
async function codigoIp(ip, sal) {
  if (!ip || !sal) return null;
  try {
    const clave = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(String(sal)),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const buf = await crypto.subtle.sign("HMAC", clave, new TextEncoder().encode(ip));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  } catch { return null; }
}

/* Clave de ritmo en memoria (nunca se guarda): basta un hash pelado
   para no tener la IP en claro ni siquiera en el isolate. */
async function claveRitmoIp(ip) {
  if (!ip) return "?";
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  } catch { return "?"; }
}

/* Del User-Agent (lo que manda el teléfono solo) sacamos solo una
   etiqueta corta: sistema + modelo + navegador. Nada personal. */
function etiquetaDispositivo(ua) {
  if (!ua) return null;
  let sistema = "Otro";
  let modelo = "";
  let nav = "";
  if (/iPhone|iPad/.test(ua)) {
    sistema = /iPad/.test(ua) ? "iPad" : "iPhone";
    const v = ua.match(/OS (\d+)[_.](\d+)/);
    if (v) modelo = "iOS " + v[1] + "." + v[2];
  } else if (/Android/.test(ua)) {
    sistema = "Android";
    const v = ua.match(/Android (\d+(?:\.\d+)?)/);
    const m = ua.match(/Android [^;]+; ([^;\)]+)/);
    if (v) modelo = v[1];
    if (m && !/Build\//.test(m[1])) modelo += (modelo ? " · " : "") + m[1].trim();
    else if (m) modelo += (modelo ? " · " : "") + m[1].replace(/\s+Build\/.*/, "").trim();
  } else if (/Windows/.test(ua)) sistema = "Windows";
  else if (/Macintosh/.test(ua)) sistema = "Mac";
  else if (/Linux/.test(ua)) sistema = "Linux";
  if (/Edg\//.test(ua)) nav = "Edge";
  else if (/SamsungBrowser/.test(ua)) nav = "Samsung Internet";
  else if (/Firefox/.test(ua)) nav = "Firefox";
  else if (/Chrome/.test(ua)) nav = "Chrome";
  else if (/Safari/.test(ua)) nav = "Safari";
  return [sistema, modelo, nav].filter(Boolean).join(" · ").slice(0, 80);
}


/* Guarda UN evento ya parseado; devuelve el código HTTP que le
   tocaría suelto (200 guardado o aceptado sin guardar por el tope
   de WhatsApp, 400 no válido, 429 ritmo, 503 sin catálogo, 500
   base de datos). Lo usan el evento suelto y el lote
   {eventos: [...]} que manda la web agrupando toques (#77/#85):
   cada evento del lote pasa por la misma lista blanca, el mismo
   ritmo por evento y el mismo tope anti-inflado. */
async function guardarEvento(env, body, comun) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return 400;
  if (!TIPOS.includes(body.t)) return 400;

  const pieza = typeof body.p === "string" && body.p ? body.p.slice(0, 120) : null;
  const categoria = typeof body.c === "string" && body.c ? body.c.slice(0, 40) : null;
  const boton = typeof body.b === "string" && body.b ? body.b.slice(0, 30) : null;
  if (boton && !BOTONES.has(boton)) return 400;

  // Lista blanca contra el catálogo real (#6).
  if (pieza || categoria) {
    const cat = await catalogo();
    if (!cat) return 503;
    if (pieza && !cat.piezas.has(pieza)) return 400;
    if (categoria && categoria !== "todos" && !cat.categorias.has(categoria)) return 400;
  }

  // Valor: el término buscado literal no se guarda (#69/#70);
  // scroll solo acepta sus tramos; el resto no lleva valor.
  let valor = null;
  if (body.t === "scroll") {
    if (!SCROLL_OK.has(String(body.v))) return 400;
    valor = String(body.v);
  }

  const visitante = /^[A-Za-z0-9-]{8,40}$/.test(String(body.vid || "")) ? String(body.vid) : null;
  const idioma = /^[a-z]{2}/.test(String(body.idi || "").toLowerCase())
    ? String(body.idi).toLowerCase().slice(0, 2) : null;
  const refCrudo = String(body.ref || "").toLowerCase().slice(0, 60);
  const ref = /^[a-z0-9][a-z0-9.-]*(\/[a-z0-9-]+)?$/.test(refCrudo) ? refCrudo : "directo";

  if (!dentroDeRitmo((comun.ritmoIp || "?") + "|" + (visitante || "?"), 180) ||
      !dentroDeRitmo(comun.ritmoIp || "?", 900)) {
    return 429;
  }

  try {
    // Tope anti-inflado: 3 toques de WhatsApp por visitante,
    // pieza y día; el resto se acepta sin guardar.
    if (body.t === "wa" && pieza && visitante) {
      const ya = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM eventos WHERE tipo='wa' AND pieza=? AND visitante=?" +
        " AND substr(ts,1,10) >= date('now','-1 day')"
      ).bind(pieza, visitante).first();
      if (ya && ya.n >= 3) return 200;
    }
    await env.DB.prepare(
      "INSERT INTO eventos (ts, tipo, pieza, categoria, boton, valor, visitante, ip, ua, pantalla, idioma, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      new Date().toISOString(), body.t, pieza, categoria, boton, valor,
      visitante, comun.ip, comun.ua, tramoPantalla(body.pan), idioma, ref
    ).run();
  } catch (e) {
    return 500;
  }
  return 200;
}

async function manejar(request, env, ctx, origin, url) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return json({ ok: true, servicio: "amelies-eventos" }, 200, origin);
    }

    if (url.pathname === "/e" && request.method === "POST") {
      if (!ORIGENES.includes(origin)) return json({ ok: false }, 403, origin);
      const texto = await request.text();
      // Un evento suelto cabe en 2 KB; el lote de la web (hasta 20
      // eventos agrupados, tope 50) necesita más sitio (#77/#85).
      if (texto.length > 16384) return json({ ok: false }, 413, origin);
      let body = null;
    try { body = JSON.parse(texto); } catch { return json({ ok: false }, 400, origin); }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json({ ok: false }, 400, origin);
    }
      const ipCruda = request.headers.get("CF-Connecting-IP") || "";
      const comun = {
        ip: await codigoIp(ipCruda, env.IP_SAL),
        ritmoIp: await claveRitmoIp(ipCruda),
        ua: etiquetaDispositivo(request.headers.get("User-Agent") || ""),
    };
      if (Array.isArray(body.eventos)) {
        // Lote {eventos: [...]}: cada evento se valida y guarda por
        // separado; los no válidos se descartan sin tumbar el resto.
        if (!body.eventos.length || body.eventos.length > 50) {
          return json({ ok: false }, 400, origin);
        }
        let guardados = 0;
        let rechazados = 0;
        let falloGrave = 0;
        const fallidos = [];
        for (let i = 0; i < body.eventos.length; i++) {
          let codigo = await guardarEvento(env, body.eventos[i], comun);
          // Un fallo de BD puede ser transitorio: un reintento aquí
          // evita perder el evento sin obligar a reenviar el lote.
          if (codigo === 500) codigo = await guardarEvento(env, body.eventos[i], comun);
          if (codigo === 200) guardados++;
          else if (codigo === 503 || codigo === 500 || codigo === 429) {
            if (codigo !== 429) falloGrave = codigo;
            fallidos.push(i);
          } else rechazados++;
        }
        // Fallo parcial (BD/catálogo/ritmo) NO es 200: con 200 la web
        // daba el lote por bueno y el evento fallido se perdía. Se
        // devuelve el error y los índices fallidos para reenviar solo
        // esos; los rechazados por lista blanca (400) sí se descartan.
        if (fallidos.length) {
          return json({ ok: false, guardados, rechazados, fallidos },
            falloGrave || 429, origin);
        }
        return json({ ok: true, guardados, rechazados }, 200, origin);
    }
      if (texto.length > 2048) return json({ ok: false }, 413, origin);
      const codigo = await guardarEvento(env, body, comun);
      return json({ ok: codigo === 200 }, codigo, origin);
    }

    if (url.pathname === "/ranking" && request.method === "GET") {
      // Ranking ligero (#76): la portada solo necesita las piezas
      // para «Más pedido»; ya no tiene que descargar el resumen
      // completo de estadísticas en cada visita. Solo piezas del
      // catálogo y fila con n>=5; a diferencia de /resumen, aquí la
      // subcelda <5 sale como 0 y nunca null: la web resta estos
      // números para ordenar y null - null daba NaN y ordenaba mal
      // (#56). El 0 no revela si hubo 0 o 1-4. Caché de borde 3 min.
      const cache = caches.default;
      // Clave v2: la v1 guardaba subceldas null.
      const claveCache = new Request("https://cache.amelies/ranking-v2");
      const enCache = await cache.match(claveCache);
      if (enCache) {
        const datos = await enCache.json();
        return json(datos, 200, origin, "public, max-age=180");
    }
      const r = await env.DB.prepare(
        "SELECT pieza, categoria, COALESCE(SUM(tipo='vista'),0) AS vistas," +
        " COALESCE(SUM(tipo='visor'),0) AS abiertas, COALESCE(SUM(tipo='wa'),0) AS wa," +
        " COALESCE(SUM(tipo='compartir'),0) AS compartidos," +
        " COALESCE(SUM(tipo='instagram'),0) AS instagram" +
        " FROM eventos WHERE pieza IS NOT NULL GROUP BY pieza, categoria" +
        " HAVING COUNT(*) >= " + MIN_CELDA + " ORDER BY wa DESC, vistas DESC LIMIT 200"
      ).all();
      const cat = await catalogo();
      const lista = (r.results || []).filter((f) => !cat ||
        (cat.piezas.has(f.pieza) &&
          (!f.categoria || f.categoria === "todos" || cat.categorias.has(f.categoria))));
      const sinNulos = (f) => {
        const salida = { ...f };
        for (const campo of ["vistas", "abiertas", "wa", "compartidos", "instagram"]) {
          const n = Number(salida[campo]);
          salida[campo] = Number.isFinite(n) && n >= MIN_CELDA ? n : 0;
        }
        return salida;
    };
      const datos = { ok: true, piezas: lista.map(sinNulos) };
      const paraCache = new Response(JSON.stringify(datos), {
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=180" },
    });
      if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(claveCache, paraCache));
      else await cache.put(claveCache, paraCache);
      return json(datos, 200, origin, "public, max-age=180");
    }

    if (url.pathname === "/resumen" && request.method === "GET") {
      // Caché de borde 3 minutos (#85): cada visita ya no gasta una
      // tanda completa de consultas D1 solo para «Más pedido».
      const cache = caches.default;
      // Clave v2: la v1 guardaba subceldas exactas <5.
      const claveCache = new Request("https://cache.amelies/resumen-v2");
      const enCache = await cache.match(claveCache);
      if (enCache) {
        const datos = await enCache.json();
        return json(datos, 200, origin, "public, max-age=180");
    }

      const q = (sql) => env.DB.prepare(sql);
      /* Hora de Cuba: D1/SQLite no conoce America/Havana; se aproxima
         con UTC-5 fijo (horario estándar cubano). Si Cuba vuelve al
         horario de verano, las horas se corren una en esos meses. */
      const DIA_CUBA = "substr(datetime(ts,'-5 hours'),1,10)";
      const embudo = (cond) => q(
        "SELECT COUNT(DISTINCT visitante) AS dispositivos," +
        " COUNT(DISTINCT CASE WHEN tipo='vista' THEN visitante END) AS vieron," +
        " COUNT(DISTINCT CASE WHEN tipo='visor' THEN visitante END) AS abrieron," +
        " COUNT(DISTINCT CASE WHEN tipo='wa' THEN visitante END) AS wa," +
        " COUNT(DISTINCT CASE WHEN tipo='grupo' THEN visitante END) AS grupo," +
        " COALESCE(SUM(tipo='wa'),0) AS waToques, COALESCE(SUM(tipo='grupo'),0) AS grupoToques" +
        " FROM eventos WHERE visitante IS NOT NULL" + (cond ? " AND " + cond : ""));
      /* Celdas con n<5 suprimidas en todo desglose (#69): en SQL con
         HAVING y, para filas viejas fuera del catálogo, filtrando
         después contra la lista blanca. */
      const [totales, hoy, ultimos7, embudoHoy, embudo7, embudoTotal, piezas, categorias, origenes, tendencia, porHora,
        porDia, waPieza, waBoton, masAbiertas, masVistas, filtros, busquedas, scroll, grupo,
        visitantes, porDispositivo, porPantalla, porIdioma, porOrigen, visitantesPorDia, social] =
        await env.DB.batch([
          q("SELECT COUNT(*) AS total, COALESCE(SUM(tipo='wa'),0) AS wa, MIN(ts) AS desde, MAX(ts) AS hasta FROM eventos"),
          q("SELECT COUNT(*) AS total, COALESCE(SUM(tipo='wa'),0) AS wa, COUNT(DISTINCT visitante) AS dispositivos FROM eventos WHERE " + DIA_CUBA + " = date('now','-5 hours')"),
          q("SELECT COUNT(*) AS total, COALESCE(SUM(tipo='wa'),0) AS wa, COUNT(DISTINCT visitante) AS dispositivos FROM eventos WHERE " + DIA_CUBA + " >= date('now','-5 hours','-6 days')"),
          embudo(DIA_CUBA + " = date('now','-5 hours')"),
          embudo(DIA_CUBA + " >= date('now','-5 hours','-6 days')"),
          embudo(""),
          q("SELECT pieza, categoria, COALESCE(SUM(tipo='vista'),0) AS vistas, COALESCE(SUM(tipo='visor'),0) AS abiertas, COALESCE(SUM(tipo='wa'),0) AS wa, COALESCE(SUM(tipo='compartir'),0) AS compartidos, COALESCE(SUM(tipo='instagram'),0) AS instagram FROM eventos WHERE pieza IS NOT NULL GROUP BY pieza, categoria HAVING COUNT(*) >= " + MIN_CELDA + " ORDER BY wa DESC, vistas DESC LIMIT 200"),
          q("SELECT categoria, COALESCE(SUM(tipo='vista'),0) AS vistas, COALESCE(SUM(tipo='visor'),0) AS abiertas, COALESCE(SUM(tipo='wa'),0) AS wa FROM eventos WHERE categoria IS NOT NULL GROUP BY categoria HAVING COUNT(*) >= " + MIN_CELDA + " ORDER BY wa DESC, vistas DESC"),
          q("SELECT COALESCE(ref,'directo') AS origen, COUNT(DISTINCT visitante) AS dispositivos," +
            " COUNT(DISTINCT CASE WHEN tipo='visor' THEN visitante END) AS abrieron," +
            " COUNT(DISTINCT CASE WHEN tipo='wa' THEN visitante END) AS preguntaron," +
            " COALESCE(SUM(tipo='wa'),0) AS wa, COUNT(*) AS total FROM eventos GROUP BY origen HAVING dispositivos >= " + MIN_CELDA + " ORDER BY wa DESC, dispositivos DESC LIMIT 15"),
          q("SELECT " + DIA_CUBA + " AS dia, COUNT(DISTINCT visitante) AS dispositivos, COALESCE(SUM(tipo='wa'),0) AS wa, COUNT(*) AS total FROM eventos WHERE " + DIA_CUBA + " >= date('now','-5 hours','-29 days') GROUP BY dia HAVING dispositivos >= " + MIN_CELDA + " ORDER BY dia"),
          q("SELECT CAST(strftime('%H', datetime(ts,'-5 hours')) AS INTEGER) / 6 * 6 AS hora, COUNT(*) AS total, COALESCE(SUM(tipo='wa'),0) AS wa FROM eventos GROUP BY hora HAVING COUNT(DISTINCT visitante) >= " + MIN_CELDA + " ORDER BY hora"),
          q("SELECT " + DIA_CUBA + " AS dia, COUNT(*) AS n FROM eventos WHERE " + DIA_CUBA + " >= date('now','-5 hours','-29 days') GROUP BY dia HAVING COUNT(DISTINCT visitante) >= " + MIN_CELDA + " ORDER BY dia"),
          q("SELECT pieza, categoria, COUNT(*) AS n FROM eventos WHERE tipo='wa' AND pieza IS NOT NULL GROUP BY pieza, categoria HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 20"),
          q("SELECT boton, COUNT(*) AS n FROM eventos WHERE tipo='wa' AND boton IS NOT NULL GROUP BY boton HAVING n >= " + MIN_CELDA + " ORDER BY n DESC"),
          q("SELECT pieza, categoria, COUNT(*) AS n FROM eventos WHERE tipo='visor' AND pieza IS NOT NULL GROUP BY pieza, categoria HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 20"),
          q("SELECT pieza, categoria, COUNT(*) AS n FROM eventos WHERE tipo='vista' AND pieza IS NOT NULL GROUP BY pieza, categoria HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 20"),
          q("SELECT categoria, COUNT(*) AS n FROM eventos WHERE tipo='filtro' AND categoria IS NOT NULL GROUP BY categoria HAVING n >= " + MIN_CELDA + " ORDER BY n DESC"),
          q("SELECT COUNT(*) AS n FROM eventos WHERE tipo='buscar'"),
          q("SELECT valor, COUNT(*) AS n FROM eventos WHERE tipo='scroll' AND valor IN ('25','50','75','100') GROUP BY valor HAVING n >= " + MIN_CELDA + " ORDER BY CAST(valor AS INTEGER)"),
          q("SELECT boton, COUNT(*) AS n FROM eventos WHERE tipo='grupo' AND boton IS NOT NULL GROUP BY boton HAVING n >= " + MIN_CELDA + " ORDER BY n DESC"),
          q("SELECT COUNT(DISTINCT visitante) AS dispositivos, COUNT(DISTINCT ip) AS ips FROM eventos WHERE visitante IS NOT NULL"),
          q("SELECT ua AS valor, COUNT(DISTINCT visitante) AS n FROM eventos WHERE visitante IS NOT NULL AND ua IS NOT NULL GROUP BY ua HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 10"),
          q("SELECT CASE WHEN pantalla LIKE '%x%' THEN CASE WHEN CAST(pantalla AS INTEGER) <= 480 THEN 'hasta 480' WHEN CAST(pantalla AS INTEGER) <= 768 THEN '481-768' WHEN CAST(pantalla AS INTEGER) <= 1024 THEN '769-1024' ELSE 'más de 1024' END ELSE pantalla END AS valor, COUNT(DISTINCT visitante) AS n FROM eventos WHERE visitante IS NOT NULL AND pantalla IS NOT NULL GROUP BY valor HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 10"),
          q("SELECT substr(idioma,1,2) AS valor, COUNT(DISTINCT visitante) AS n FROM eventos WHERE visitante IS NOT NULL AND idioma IS NOT NULL GROUP BY valor HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 10"),
          q("SELECT ref AS valor, COUNT(DISTINCT visitante) AS n FROM eventos WHERE visitante IS NOT NULL AND ref IS NOT NULL GROUP BY ref HAVING n >= " + MIN_CELDA + " ORDER BY n DESC LIMIT 10"),
          q("SELECT " + DIA_CUBA + " AS dia, COUNT(DISTINCT visitante) AS n FROM eventos WHERE visitante IS NOT NULL AND " + DIA_CUBA + " >= date('now','-5 hours','-29 days') GROUP BY dia HAVING n >= " + MIN_CELDA + " ORDER BY dia"),
          q("SELECT tipo, COALESCE(boton,'') AS boton, COUNT(*) AS n, COUNT(DISTINCT visitante) AS dispositivos FROM eventos WHERE tipo IN ('corazon','comentarios','comentario','cuenta','compartir','instagram') GROUP BY tipo, boton HAVING n >= " + MIN_CELDA + " ORDER BY n DESC"),
        ]);
      const primero = (r) => (r.results && r.results[0]) || {};
      const filas = (r) => r.results || [];

      // Filas viejas de prueba o forjadas fuera del catálogo no
      // salen en el resumen (#6); si el catálogo no carga, manda la
      // supresión de celdas pequeñas ya aplicada en SQL.
      const cat = await catalogo();
      const soloPiezas = (lista) => cat
        ? lista.filter((f) => cat.piezas.has(f.pieza) &&
            (!f.categoria || f.categoria === "todos" || cat.categorias.has(f.categoria)))
        : lista;
      const soloCategorias = (lista) => cat
        ? lista.filter((f) => f.categoria === "todos" || cat.categorias.has(f.categoria))
        : lista;
      const soloBotones = (lista) => lista.filter((f) => BOTONES.has(f.boton));
      const totalBusquedas = primero(busquedas).n || 0;

      const totalesCrudos = primero(totales);
      const datos = {
        ok: true,
        // Subceldas <5 suprimidas en TODO el resumen (#69): null =
        // «menos de 5», nunca el número exacto de 1 a 4.
        totales: {
          ...suprimir(totalesCrudos, ["total", "wa"]),
          desde: totalesCrudos.total >= MIN_CELDA ? totalesCrudos.desde : null,
          hasta: totalesCrudos.total >= MIN_CELDA ? totalesCrudos.hasta : null,
        },
        hoy: suprimir(primero(hoy), ["total", "wa", "dispositivos"]),
        ultimos7: suprimir(primero(ultimos7), ["total", "wa", "dispositivos"]),
        embudo: {
          hoy: suprimir(primero(embudoHoy), ["dispositivos", "vieron", "abrieron", "wa", "grupo", "waToques", "grupoToques"]),
          ultimos7: suprimir(primero(embudo7), ["dispositivos", "vieron", "abrieron", "wa", "grupo", "waToques", "grupoToques"]),
          total: suprimir(primero(embudoTotal), ["dispositivos", "vieron", "abrieron", "wa", "grupo", "waToques", "grupoToques"]),
        },
        piezas: suprimirLista(soloPiezas(filas(piezas)), ["vistas", "abiertas", "wa", "compartidos", "instagram"]),
        categorias: suprimirLista(soloCategorias(filas(categorias)), ["vistas", "abiertas", "wa"]),
        origenes: suprimirLista(filas(origenes), ["dispositivos", "abrieron", "preguntaron", "wa", "total"]),
        tendencia: suprimirLista(filas(tendencia), ["dispositivos", "wa", "total"]),
        porHora: suprimirLista(filas(porHora), ["total", "wa"]),
        porDia: suprimirLista(filas(porDia), ["n"]),
        waPieza: soloPiezas(filas(waPieza)),
        waBoton: soloBotones(filas(waBoton)),
        masAbiertas: soloPiezas(filas(masAbiertas)),
        masVistas: soloPiezas(filas(masVistas)),
        filtros: soloCategorias(filas(filtros)),
        // Sin búsquedas literales (#69): solo el total, y solo si
        // llega al mínimo de celda.
        busquedas: [],
        busquedasTotal: totalBusquedas >= MIN_CELDA ? totalBusquedas : null,
        scroll: filas(scroll),
        grupo: soloBotones(filas(grupo)),
        visitantes: suprimir(primero(visitantes), ["dispositivos", "ips"]),
        porDispositivo: filas(porDispositivo),
        porPantalla: filas(porPantalla),
        porIdioma: filas(porIdioma),
        porOrigen: filas(porOrigen),
        visitantesPorDia: filas(visitantesPorDia),
        social: suprimirLista(
          filas(social).filter((f) => !f.boton || BOTONES.has(f.boton)),
          ["n", "dispositivos"]),
    };
      const paraCache = new Response(JSON.stringify(datos), {
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=180" },
    });
      if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(claveCache, paraCache));
      else await cache.put(claveCache, paraCache);
      return json(datos, 200, origin, "public, max-age=180");
    }

    return json({ ok: false, error: "no encontrado" }, 404, origin);
  }

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);
    try {
        return await manejar(request, env, ctx, origin, url);
    } catch (e) {
        // D1 caído o caché de borde fallando: 500 JSON con CORS y
        // no-store, nunca una excepción sin cabeceras (la web cae a
        // su copia y el panel enseña error en vez de colgarse).
        return json({ ok: false, error: "error interno" }, 500, origin);
    }
  },

  // Cron diario: tocar Supabase para que el plan gratis no lo pause.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch(
      SUPABASE + "/rest/v1/eventos?select=id&limit=1",
      { headers: { apikey: SUPABASE_ANON, Authorization: "Bearer " + SUPABASE_ANON } }
    ).catch(() => {}));
  },
};
