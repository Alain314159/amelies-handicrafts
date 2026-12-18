// Buscador por significado: Workers AI (bge-m3, multilingüe) + Vectorize.
// Sin conectar a la web hasta el sí pendiente; aun así con límites
// (#94): q ≤ 120, n ≤ 12, umbral de parecido 0.45, ritmo por IP y
// CORS solo para el sitio. /indexar exige el secreto INDEXAR_CLAVE
// (header x-clave-indexar); sin secreto configurado queda cerrado,
// para que nadie queme Workers AI ni envenene el índice (#4).
// /indexar acepta el formato de siempre [{slug, texto}] o
// {piezas: [...], borrar: [slug, ...]} para retirar huérfanos al
// reindexar; cada pieza puede traer etiquetas: [...] (se guardan en
// la metadata; las etiquetas reales se revisan antes de conectar).
const MODELO = "@cf/baai/bge-m3";
const ORIGENES = [
  "https://amelies-handicrafts.pages.dev",
  "https://alain314159.github.io",
];
const SLUG_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;
const UMBRAL = 0.45;

async function embed(env, textos) {
  const r = await env.AI.run(MODELO, { text: textos });
  const datos = r && r.data;
  // Si Workers AI devuelve otra cosa, fallar limpio (500 JSON con
  // CORS) antes que indexar vectores undefined o buscar con NaN.
  if (!Array.isArray(datos) || datos.length !== textos.length ||
      datos.some((v) => !Array.isArray(v) || !v.length ||
        v.some((n) => typeof n !== "number" || !Number.isFinite(n)))) {
    throw new Error("embeddings no válidos");
  }
  return datos;
}

/* Límite de ritmo en memoria del isolate (mejor esfuerzo): 60
   búsquedas por minuto y por IP. */
const ritmo = new Map();
function dentroDeRitmo(ip) {
  const ahora = Date.now();
  const lista = (ritmo.get(ip) || []).filter((t) => ahora - t < 60000);
  if (lista.length >= 60) { ritmo.set(ip, lista); return false; }
  lista.push(ahora);
  ritmo.set(ip, lista);
  if (ritmo.size > 5000) ritmo.clear();
  return true;
}

function nValido(n, defecto) {
  const v = Number.isInteger(n) ? n : defecto;
  return Math.min(12, Math.max(1, v));
}

/* Cuerpo JSON tolerante: null, un número o texto suelto no son un
   error interno (500); se tratan como cuerpo vacío y la validación
   de cada ruta responde 400. JSON ilegible también es 400. */
async function cuerpoJson(req) {
  let cuerpo;
  try { cuerpo = await req.json(); } catch { return null; }
  if (Array.isArray(cuerpo)) return cuerpo;
  return cuerpo && typeof cuerpo === "object" ? cuerpo : {};
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ORIGENES.includes(origin) ? origin : ORIGENES[0],
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Vary": "Origin",
    };
    const json = (data, status) =>
      new Response(JSON.stringify(data), { status: status || 200, headers: cors });
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type, x-clave-indexar" } });
    }
    try {
      if (url.pathname === "/indexar" && req.method === "POST") {
        if (!env.INDEXAR_CLAVE) return json({ error: "indexar cerrado: falta el secreto INDEXAR_CLAVE" }, 503);
        if (req.headers.get("x-clave-indexar") !== env.INDEXAR_CLAVE) return json({ error: "clave no válida" }, 403);
        const cuerpo = await cuerpoJson(req);
        if (cuerpo === null) return json({ error: "JSON no válido" }, 400);
        const piezas = Array.isArray(cuerpo) ? cuerpo : (cuerpo.piezas || []);
        const borrar = Array.isArray(cuerpo) ? [] : (cuerpo.borrar || []);
        if (!Array.isArray(piezas) || piezas.length > 200) return json({ error: "piezas: lista de hasta 200" }, 400);
        if (!piezas.length && !(Array.isArray(borrar) && borrar.length)) {
          return json({ error: "nada que indexar ni borrar" }, 400);
        }
        if (!Array.isArray(borrar) || borrar.length > 200 || borrar.some((s) => !SLUG_OK.test(String(s)))) {
          return json({ error: "borrar: lista de slugs de hasta 200" }, 400);
        }
        for (const p of piezas) {
          if (!p || !SLUG_OK.test(String(p.slug || "")) ||
              typeof p.texto !== "string" || !p.texto.trim() || p.texto.length > 2000) {
            return json({ error: "pieza no válida: slug y texto de hasta 2000" }, 400);
          }
          if (p.etiquetas !== undefined &&
              (!Array.isArray(p.etiquetas) || p.etiquetas.length > 10 ||
               p.etiquetas.some((e) => typeof e !== "string" || e.length > 40))) {
            return json({ error: "etiquetas: lista de hasta 10 textos cortos" }, 400);
          }
        }
        let hechas = 0;
        for (let i = 0; i < piezas.length; i += 50) {
          const lote = piezas.slice(i, i + 50);
          const vectores = await embed(env, lote.map(p => p.texto));
          await env.VECTORIZE.upsert(lote.map((p, j) => ({
            id: p.slug,
            values: vectores[j],
            metadata: { slug: p.slug, etiquetas: (p.etiquetas || []).join(",") },
          })));
          hechas += lote.length;
        }
        let borradas = 0;
        if (borrar.length) {
          await env.VECTORIZE.deleteByIds(borrar);
          borradas = borrar.length;
        }
        return json({ indexadas: hechas, borradas });
      }
      if ((url.pathname === "/buscar" || url.pathname === "/parecidas") && req.method === "POST") {
        if (!dentroDeRitmo(req.headers.get("CF-Connecting-IP") || "sin-ip")) {
          return json({ error: "demasiadas búsquedas, espera un minuto" }, 429);
        }
        const cuerpo = await cuerpoJson(req);
        if (cuerpo === null || Array.isArray(cuerpo)) return json({ error: "JSON no válido" }, 400);
        if (url.pathname === "/buscar") {
          const q = typeof cuerpo.q === "string" ? cuerpo.q.trim() : "";
          if (q.length < 2 || q.length > 120) return json({ error: "q: de 2 a 120 caracteres" }, 400);
          const n = nValido(cuerpo.n, 12);
          const [vector] = await embed(env, [q]);
          const r = await env.VECTORIZE.query(vector, { topK: n, returnMetadata: "all" });
          return json({
            resultados: r.matches
              .filter(m => m.score >= UMBRAL)
              .map(m => ({ slug: m.id, parecido: Math.round(m.score * 1000) / 1000 }))
          });
        }
        const slug = String(cuerpo.slug || "");
        if (!SLUG_OK.test(slug)) return json({ error: "slug no válido" }, 400);
        const n = nValido(cuerpo.n, 8);
        const [v] = await env.VECTORIZE.getByIds([slug]);
        if (!v) return json({ error: "no indexada" }, 404);
        const r = await env.VECTORIZE.query(v.values, { topK: n + 1, returnMetadata: "all" });
        return json({
          resultados: r.matches
            .filter(m => m.id !== slug && m.score >= UMBRAL)
            .slice(0, n)
            .map(m => ({ slug: m.id, parecido: Math.round(m.score * 1000) / 1000 }))
        });
      }
      return json({ ok: true, uso: "POST /buscar {q} · POST /parecidas {slug}" });
    } catch (e) {
      return json({ error: "error interno" }, 500);
    }
  }
};
