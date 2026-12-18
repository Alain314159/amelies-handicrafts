// Fotos a medida con el binding de Images: tamaño exacto y formato
// según el teléfono. GET /foto?src=https://...&w=400
// Solo sirve fotos del propio catálogo (bucket público de Supabase y
// el sitio en Pages) y solo en los anchos que usa la web; cualquier
// otro src o w se rechaza sin gastar transformaciones (#5). La
// respuesta transformada se cachea en el borde por src+w+formato,
// así cada foto se transforma una vez y no en cada visita (#77/#85).
// CORS abierto (ACAO *): son fotos públicas del catálogo, sin
// credenciales, y el service worker las pide cross-origin en modo
// cors; sin ACAO la primera carga fallaba y rompía las fotos del
// panel (P1 ronda 1). La caché es corta (1 h, no immutable): si una
// foto se reemplaza en la misma URL, la vieja deja de servirse en
// como mucho una hora en vez de un año.

const ANCHOS = new Set(["200", "400", "1000"]);
const HOST_SUPABASE = "cjquipvwiccvimfyujxw.supabase.co";
const RUTA_SUPABASE = "/storage/v1/object/public/catalogo/";
const HOST_SITIO = "amelies-handicrafts.pages.dev";

const EXT_OK = /\.(?:jpe?g|png|webp|avif)$/i;
function srcPermitido(src) {
  let u;
  try { u = new URL(src); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  // Sin query ni hash: variar ?x=1, ?x=2... en el src no puede quemar
  // transformaciones ni multiplicar la caché; la foto es la ruta y
  // nada más (#5). Tampoco rutas con separadores codificados (%2f,
  // %5c) ni otra cosa que no sea una imagen del catálogo.
  u.search = "";
  u.hash = "";
  if (/%(?:2f|5c)/i.test(u.pathname) || !EXT_OK.test(u.pathname)) return null;
  if (u.hostname === HOST_SUPABASE && u.pathname.startsWith(RUTA_SUPABASE)) return u;
  if (u.hostname === HOST_SITIO &&
      (u.pathname.startsWith("/fotos/") || u.pathname === "/logo.jpg")) return u;
  return null;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

function error(texto, status) {
  return new Response(texto, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname !== "/foto") {
      return new Response(JSON.stringify({ ok: true, uso: "GET /foto?src=https://...&w=400" }),
        { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return error("método no permitido", 405);

    const src = url.searchParams.get("src");
    if (!src) return error("falta src", 400);
    const origen = srcPermitido(src);
    if (!origen) return error("src no permitido", 403);
    const w = url.searchParams.get("w") || "400";
    if (!ANCHOS.has(w)) return error("w no permitido", 400);

    const acepta = req.headers.get("Accept") || "";
    const formato = acepta.includes("image/avif") ? "avif"
      : acepta.includes("image/webp") ? "webp" : "jpeg";

    const cache = caches.default;
    // Clave v3 (origen ya sin query): variar la query del src o de
    // la petición cae siempre en la misma entrada y la foto se
    // transforma una sola vez por ancho y formato.
    const clave = new Request(
      "https://cache.amelies/foto-v3?w=" + w + "&f=" + formato +
      "&src=" + encodeURIComponent(origen.href));
    const enCache = await cache.match(clave);
    if (enCache) {
      const cabCache = new Headers(enCache.headers);
      for (const [k, v] of Object.entries(CORS)) cabCache.set(k, v);
      return new Response(enCache.body, { status: enCache.status, headers: cabCache });
    }

    let original;
    try {
      original = await fetch(origen.href, { cf: { cacheTtl: 3600, cacheEverything: true } });
    } catch { return error("foto no disponible", 502); }
    if (!original.ok || !original.body) return error("foto no encontrada", 404);

    let r;
    try {
      r = await env.IMAGES.input(original.body)
        .transform({ width: Number(w) })
        .output({ format: "image/" + formato, quality: 82 });
    } catch { return error("no se pudo transformar la foto", 502); }

    const respuesta = r.response();
    const cab = new Headers(respuesta.headers);
    cab.set("Content-Type", "image/" + formato);
    // TTL corto (1 h): foto reemplazada en la misma URL se refresca
    // sola; nada de immutable porque la URL no lleva versión.
    cab.set("Cache-Control", "public, max-age=3600, s-maxage=3600");
    cab.set("Vary", "Accept");
    for (const [k, v] of Object.entries(CORS)) cab.set(k, v);
    const salida = new Response(respuesta.body, { status: 200, headers: cab });
    if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(clave, salida.clone()));
    else await cache.put(clave, salida.clone());
    return salida;
  }
};
