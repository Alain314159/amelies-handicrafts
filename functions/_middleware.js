/* Amélie's Handicrafts · OG dinámico en Cloudflare Pages (#38/#61).
   Las piezas del panel se comparten como /?pieza=<slug> y los eventos
   como /?evento=<slug>: sin esto, WhatsApp/Facebook leían el OG
   genérico del logo, sin foto ni título de la pieza o del evento.
   Aquí se consulta Supabase (REST, clave anon pública: lo que se puede
   leer lo decide RLS, igual que en la web y en el Worker de tarjetas)
   y se reescriben las etiquetas OG/twitter/canonical del index con
   HTMLRewriter. La imagen de la pieza es la tarjeta de marca del
   Worker amelies-tarjetas (?slug=, 1200x630); la del evento, su foto.
   Si algo falla —slug raro, pieza/evento que no existe, Supabase caído
   o lento— se pasa tal cual con el OG genérico: compartir nunca se
   rompe por esto. Todo lo demás (sin ?pieza= ni ?evento=, assets,
   /panel, /pieza/* ya generadas) pasa sin tocar y sin consultar. */

const SITIO = "https://amelies-handicrafts.pages.dev";
const SUPABASE = "https://cjquipvwiccvimfyujxw.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqcXVpcHZ3aWNjdmltZnl1anh3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkzNjksImV4cCI6MjExMjk2NTM2OX0.zvp9BnezBd6FFV5GtmLtta0OmFzuSy4XIEmNkpb8B3k";
const TARJETAS = "https://amelies-tarjetas.tienda-ul5r2q.workers.dev/tarjeta";
const LOGO = SITIO + "/logo.jpg";
const SLUG_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;
const TIMEOUT_MS = 2500;

function texto(valor, tope) {
  return String(valor || "").replace(/\s+/g, " ").trim().slice(0, tope);
}

/* Una fila de Supabase por slug, o null si no hay o algo falla. */
async function fila(tabla, slug, campos, filtroExtra) {
  const url = SUPABASE + "/rest/v1/" + tabla +
    "?slug=eq." + encodeURIComponent(slug) +
    (filtroExtra || "") + "&select=" + campos + "&limit=1";
  const control = new AbortController();
  const corte = setTimeout(() => control.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      headers: {
        apikey: SUPABASE_ANON,
        Authorization: "Bearer " + SUPABASE_ANON,
        Accept: "application/json",
      },
      signal: control.signal,
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!r.ok) return null;
    const datos = await r.json();
    const f = Array.isArray(datos) && datos[0];
    return f && f.slug === slug && texto(f.titulo, 120) ? f : null;
  } catch {
    return null;
  } finally {
    clearTimeout(corte);
  }
}

/* Foto del evento: URL completa de Storage o ruta dentro del bucket,
   como la interpreta app.js. Cualquier otra cosa, el logo. */
function fotoEvento(imagen) {
  const ruta = texto(imagen, 500);
  if (!ruta) return null;
  if (/^https:\/\//.test(ruta)) {
    try {
      const u = new URL(ruta);
      const deStorage = u.hostname === "cjquipvwiccvimfyujxw.supabase.co" &&
        u.pathname.startsWith("/storage/v1/object/public/catalogo/");
      const delSitio = u.hostname === "amelies-handicrafts.pages.dev" &&
        u.pathname.startsWith("/fotos/");
      return (deStorage || delSitio) && !u.username && !u.password && !u.port
        ? ruta : null;
    } catch { return null; }
  }
  if (ruta.includes("..") || ruta.startsWith("/")) return null;
  return SUPABASE + "/storage/v1/object/public/catalogo/" + ruta;
}

async function datosOg(url) {
  const pieza = url.searchParams.get("pieza") || "";
  if (pieza && SLUG_OK.test(pieza)) {
    /* solo piezas del panel activas: las del catálogo ya tienen su
       página /pieza/<slug> con OG propio y aquí no aparecen */
    const f = await fila("productos", pieza,
      "slug,titulo,descripcion,categoria_nombre,foto_url", "&activo=eq.true");
    if (!f) return null;
    const titulo = texto(f.titulo, 120);
    return {
      titulo: titulo + " · Amélie's Handicrafts 🧶",
      descripcion: texto(f.descripcion, 300) ||
        ((texto(f.categoria_nombre, 60)
          ? texto(f.categoria_nombre, 60) + " tejido a mano. "
          : "Pieza tejida a mano. ") +
         "El precio se confirma por chat; recogida en Holguín."),
      tipo: "product",
      url: SITIO + "/?pieza=" + pieza,
      imagen: f.foto_url ? TARJETAS + "?slug=" + pieza : LOGO,
      imagenAncho: f.foto_url ? "1200" : "400",
      imagenAlto: f.foto_url ? "630" : "400",
      imagenAlt: titulo + ", tejido a mano a crochet",
      tarjeta: f.foto_url ? "summary_large_image" : "summary",
    };
  }
  const evento = url.searchParams.get("evento") || "";
  if (evento && SLUG_OK.test(evento)) {
    const f = await fila("eventos", evento, "slug,titulo,descripcion,imagen,estado");
    if (!f) return null;
    const titulo = texto(f.titulo, 120);
    const foto = fotoEvento(f.imagen);
    return {
      titulo: titulo + " · Amélie's Handicrafts",
      descripcion: texto(f.descripcion, 300) ||
        ("Evento de Amélie's Handicrafts, crochet hecho a mano en Holguín." +
         (f.estado === "cerrado" ? " Este evento ya cerró." : "")),
      tipo: "website",
      url: SITIO + "/?evento=" + evento,
      imagen: foto || LOGO,
      /* de la foto del evento no se conocen las medidas: se quitan
         width/height en vez de declarar las del logo, que serían falsas */
      imagenAncho: foto ? null : "400",
      imagenAlto: foto ? null : "400",
      imagenAlt: titulo,
      tarjeta: foto ? "summary_large_image" : "summary",
    };
  }
  return null;
}

function poner(valor) {
  return { element(el) { el.setAttribute("content", valor); } };
}
function quitar() {
  return { element(el) { el.remove(); } };
}

export async function onRequest(context) {
  const { request, next } = context;
  if (request.method !== "GET") return next();
  const url = new URL(request.url);
  if (url.pathname !== "/" && url.pathname !== "/index.html") return next();
  if (!url.searchParams.has("pieza") && !url.searchParams.has("evento")) return next();

  let og = null;
  try { og = await datosOg(url); } catch { og = null; }
  if (!og) return next(); /* si falla, pasa con el OG genérico */

  const respuesta = await next();
  const tipo = respuesta.headers.get("content-type") || "";
  if (!respuesta.ok || !tipo.includes("text/html")) return respuesta;

  return new HTMLRewriter()
    .on("title", { element(el) { el.setInnerContent(og.titulo); } })
    .on('meta[name="description"]', poner(og.descripcion))
    .on('meta[property="og:title"]', poner(og.titulo))
    .on('meta[property="og:description"]', poner(og.descripcion))
    .on('meta[property="og:type"]', poner(og.tipo))
    .on('meta[property="og:url"]', poner(og.url))
    .on('meta[property="og:image"]', poner(og.imagen))
    .on('meta[property="og:image:width"]',
      og.imagenAncho ? poner(og.imagenAncho) : quitar())
    .on('meta[property="og:image:height"]',
      og.imagenAlto ? poner(og.imagenAlto) : quitar())
    .on('meta[property="og:image:alt"]', poner(og.imagenAlt))
    .on('meta[name="twitter:card"]', poner(og.tarjeta))
    .on('meta[name="twitter:title"]', poner(og.titulo))
    .on('meta[name="twitter:description"]', poner(og.descripcion))
    .on('meta[name="twitter:image"]', poner(og.imagen))
    .on('link[rel="canonical"]',
      { element(el) { el.setAttribute("href", og.url); } })
    .transform(respuesta);
}
