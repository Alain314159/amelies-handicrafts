// Reindexado de Vectorize (#94): sube las piezas reales de datos.json
// al Worker amelies-buscar (POST /indexar) y retira los slugs
// fantasma que se le pasen. Listo para el líder; sin --aplicar solo
// muestra el plan y no toca nada.
//
// Uso:
//   node herramientas/workers/reindexar.mjs                 (plan, en seco)
//   INDEXAR_CLAVE=... node herramientas/workers/reindexar.mjs --aplicar
//   INDEXAR_CLAVE=... node herramientas/workers/reindexar.mjs --aplicar --borrar slug-viejo,otro-slug
//
// La clave va SOLO por entorno (INDEXAR_CLAVE), nunca en el repo ni
// como argumento. BUSCAR_URL permite apuntar a otro despliegue.
// Texto indexado: título + categoría + descripción de datos.json, tal
// cual; etiqueta: la categoría real de la pieza. Nada inventado.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aplicar = process.argv.includes("--aplicar");
const iBorrar = process.argv.indexOf("--borrar");
const borrar = iBorrar >= 0 && process.argv[iBorrar + 1]
  ? process.argv[iBorrar + 1].split(",").map((s) => s.trim()).filter(Boolean)
  : [];
const url = (process.env.BUSCAR_URL ||
  "https://amelies-buscar.tienda-ul5r2q.workers.dev") + "/indexar";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const datos = JSON.parse(readFileSync(join(raiz, "datos.json"), "utf8"));
const piezas = [];
for (const cat of datos.categorias || []) {
  for (const f of cat.fotos || []) {
    piezas.push({
      slug: f.slug,
      texto: [f.titulo, cat.nombre, f.descripcion].filter(Boolean).join(". "),
      etiquetas: [cat.slug],
    });
  }
}

// Mismos límites que valida el Worker: fallar aquí antes que a medias.
const SLUG_OK = /^[a-z0-9][a-z0-9-]{0,79}$/;
const vistos = new Set();
for (const p of piezas) {
  if (!SLUG_OK.test(p.slug || "") || vistos.has(p.slug) ||
      !p.texto.trim() || p.texto.length > 2000) {
    console.error("pieza no válida o duplicada:", p.slug);
    process.exit(1);
  }
  vistos.add(p.slug);
}
for (const s of borrar) {
  if (!SLUG_OK.test(s) || vistos.has(s)) {
    console.error("borrar: slug no válido o es una pieza real:", s);
    process.exit(1);
  }
}
if (piezas.length > 200 || borrar.length > 200) {
  console.error("más de 200 piezas o borrados: el Worker lo rechaza");
  process.exit(1);
}

console.log(`plan: indexar ${piezas.length} piezas, borrar ${borrar.length} slugs fantasma`);
if (borrar.length) console.log("borrar:", borrar.join(", "));
if (!aplicar) {
  console.log("en seco: nada enviado. Para aplicar: INDEXAR_CLAVE=... node herramientas/workers/reindexar.mjs --aplicar");
  process.exit(0);
}
if (!process.env.INDEXAR_CLAVE) {
  console.error("falta INDEXAR_CLAVE en el entorno");
  process.exit(1);
}
const r = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-clave-indexar": process.env.INDEXAR_CLAVE,
  },
  body: JSON.stringify({ piezas, borrar }),
});
const cuerpo = await r.json().catch(() => ({}));
console.log(r.status, JSON.stringify(cuerpo));
if (!r.ok || cuerpo.indexadas !== piezas.length || cuerpo.borradas !== borrar.length) {
  console.error("reindexado NO confirmado: revisar antes de darlo por hecho");
  process.exit(1);
}
console.log("reindexado confirmado:", cuerpo.indexadas, "indexadas,", cuerpo.borradas, "borradas");
