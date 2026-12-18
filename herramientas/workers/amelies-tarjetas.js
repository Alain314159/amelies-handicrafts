// Tarjetas de marca al compartir, con Browser Run (antes Browser Rendering).
// GET /tarjeta?slug=pareja-pinguinos
// Devuelve la imagen JPEG 1200x630 de la tarjeta.
//
// Solo slugs del catálogo (#37): el nombre y la foto salen de
// datos.json (o de los productos del panel en Supabase), nunca de
// parámetros libres, así nadie quema la cuota de Browser Run con
// tarjetas inventadas. Las URL antiguas ?nombre=...&foto=... siguen
// funcionando: el slug se deduce del nombre del archivo de la foto
// y nombre/foto se ignoran. Cada tarjeta se guarda en la caché del
// borde por slug y se sirve la copia; si Browser Run falla, se
// responde no-store (nunca un error cacheado como jpeg) con
// redirección a la foto original de la pieza.

const SITIO = "https://amelies-handicrafts.pages.dev";
const SUPABASE = "https://cjquipvwiccvimfyujxw.supabase.co";
// Clave pública (anon) de Supabase: la misma que usa la web; lo que
// se puede leer lo deciden las reglas RLS, no la clave.
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcXVpcHZ3aWNjdmltZnl1anh3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkzNjksImV4cCI6MjExMjk2NTM2OX0.zvp9BnezBd6FFV5GtmLtta0OmFzuSy4XIEmNkpb8B3k";
const SLUG_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;

function plantilla(nombre, foto) {
  const n = nombre.replace(/[<>&"]/g, "");
  const f = foto.replace(/[<>&"]/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0;box-sizing:border-box;font-family:Georgia,serif}
    body{width:1200px;height:630px;display:flex;background:#fdeef3}
    .foto{width:640px;height:630px;object-fit:cover}
    .lado{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:40px;text-align:center}
    h1{color:#c24e74;font-size:64px;font-style:italic;line-height:1.1}
    h2{color:#4a2c3a;font-size:42px}
    p{color:#967882;font-size:30px}
    .boton{background:#25d366;color:#fff;font-size:28px;font-weight:bold;padding:18px 36px;border-radius:999px;font-family:sans-serif}
  </style></head><body>
    <img class="foto" src="${f}">
    <div class="lado">
      <h1>Amélie's<br>Handicrafts</h1>
      <h2>${n}</h2>
      <p>Tejidos a mano</p>
      <div class="boton">Preguntar por WhatsApp</div>
      <p>Recogida en Holguín</p>
    </div>
  </body></html>`;
}

/* Catálogo slug -> {titulo, foto}, en memoria del isolate 10 min.
   Si la red falla se usa la última copia buena; si nunca hubo
   copia, null y el Worker responde 503 sin gastar Browser Run.
   Un catálogo PARCIAL (una fuente caída) nunca se cachea 10 min:
   con copia anterior se sigue con ella y se reintenta en 60 s;
   sin copia se usa el parcial solo 60 s, para que las piezas de
   la fuente caída no den 404 durante 10 minutos (P2 ronda 1). */
let catalogoCache = null;
let catalogoCuando = 0;
let catalogoTtl = 600000;

async function catalogo() {
  if (catalogoCache && Date.now() - catalogoCuando < catalogoTtl) return catalogoCache;
  try {
    const [datos, productos] = await Promise.all([
      fetch(SITIO + "/datos.json", { cf: { cacheTtl: 300, cacheEverything: true } })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(SUPABASE + "/rest/v1/productos?activo=eq.true&select=slug,titulo,foto_url", {
        headers: { apikey: SUPABASE_ANON, Authorization: "Bearer " + SUPABASE_ANON },
        cf: { cacheTtl: 300, cacheEverything: true },
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const completo = !!datos && Array.isArray(productos);
    if (!completo && catalogoCache) {
      // Reintentar en 60 s sin perder la última copia completa.
      catalogoCuando = Date.now();
      catalogoTtl = 60000;
      return catalogoCache;
    }
    if (!datos && !(productos && productos.length)) return catalogoCache;
    const mapa = new Map();
    for (const cat of (datos && datos.categorias) || []) {
      for (const f of cat.fotos || []) {
        if (f.slug && f.archivo) mapa.set(f.slug, { titulo: f.titulo || f.slug, foto: SITIO + "/" + f.archivo });
      }
    }
    for (const p of productos || []) {
      if (p.slug && p.foto_url && !mapa.has(p.slug)) {
        mapa.set(p.slug, { titulo: p.titulo || p.slug, foto: p.foto_url });
      }
    }
    if (mapa.size) {
      catalogoCache = mapa;
      catalogoCuando = Date.now();
      catalogoTtl = completo ? 600000 : 60000;
    }
    return catalogoCache;
  } catch { return catalogoCache; }
}

function fotoPermitida(foto) {
  try {
    const u = new URL(foto);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    if (/%(?:2f|5c)/i.test(u.pathname) ||
        !/\.(?:jpe?g|png|webp|avif)$/i.test(u.pathname)) return false;
    if (u.hostname === "amelies-handicrafts.pages.dev" && u.pathname.startsWith("/fotos/")) return true;
    return u.hostname === "cjquipvwiccvimfyujxw.supabase.co" &&
      u.pathname.startsWith("/storage/v1/object/public/catalogo/");
  } catch { return false; }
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
    if (url.pathname !== "/tarjeta") {
      return new Response(JSON.stringify({ ok: true, uso: "GET /tarjeta?slug=..." }),
        { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return error("método no permitido", 405);

    let slug = url.searchParams.get("slug") || "";
    if (!slug) {
      // URL antigua ?nombre=...&foto=.../fotos/<cat>/<slug>.jpg
      const foto = url.searchParams.get("foto") || "";
      const m = foto.match(/\/([a-z0-9][a-z0-9-]*)\.(?:jpe?g|png|webp|avif)(?:\?.*)?$/i);
      slug = m ? m[1].toLowerCase() : "";
    }
    if (!SLUG_OK.test(slug)) return error("falta slug", 400);

    const cache = caches.default;
    // Clave v2: las v1 podían servir 7 días una tarjeta con la foto
    // o el título ya reemplazados en la misma URL.
    const clave = new Request("https://cache.amelies/tarjeta-v2/" + slug);
    const enCache = await cache.match(clave);
    if (enCache) return enCache;

    const mapa = await catalogo();
    if (!mapa) return error("catálogo no disponible", 503);
    const pieza = mapa.get(slug);
    if (!pieza || !fotoPermitida(pieza.foto)) return error("pieza no encontrada", 404);

    let r;
    try {
      r = await env.BROWSER.quickAction("screenshot", {
        html: plantilla(String(pieza.titulo).slice(0, 80), pieza.foto),
        viewport: { width: 1200, height: 630 },
        screenshotOptions: { type: "jpeg", quality: 82 }
      });
    } catch { r = null; }

    const tipo = r && (r.headers.get("Content-Type") || "");
    if (!r || !r.ok || !tipo.startsWith("image/")) {
      // Fallo (p. ej. 429 de cuota): no-store, sin forzar jpeg, y
      // respaldo a la foto original para que compartir siga viéndose.
      return new Response(null, {
        status: 302,
        headers: { Location: pieza.foto, "Cache-Control": "no-store", ...CORS },
      });
    }

    const cab = new Headers();
    cab.set("Content-Type", "image/jpeg");
    // 1 día como mucho: si la foto o el título cambian, la tarjeta
    // vieja no sigue circulando una semana.
    cab.set("Cache-Control", "public, max-age=3600, s-maxage=86400");
    for (const [k, v] of Object.entries(CORS)) cab.set(k, v);
    const salida = new Response(r.body, { status: 200, headers: cab });
    if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(clave, salida.clone()));
    else await cache.put(clave, salida.clone());
    return salida;
  }
};
