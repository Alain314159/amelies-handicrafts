// Buscador por significado: Workers AI (bge-m3, multilingüe) + Vectorize.
const MODELO = "@cf/baai/bge-m3";
async function embed(env, textos) {
  const r = await env.AI.run(MODELO, { text: textos });
  return r.data;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
    try {
      if (url.pathname === "/indexar" && req.method === "POST") {
        const piezas = await req.json(); // [{slug, texto}]
        let hechas = 0;
        for (let i = 0; i < piezas.length; i += 50) {
          const lote = piezas.slice(i, i + 50);
          const vectores = await embed(env, lote.map(p => p.texto));
          await env.VECTORIZE.upsert(lote.map((p, j) => ({
            id: p.slug, values: vectores[j], metadata: { slug: p.slug }
          })));
          hechas += lote.length;
        }
        return new Response(JSON.stringify({ indexadas: hechas }), { headers: cors });
      }
      if (url.pathname === "/buscar" && req.method === "POST") {
        const { q, n } = await req.json();
        const [vector] = await embed(env, [q]);
        const r = await env.VECTORIZE.query(vector, { topK: n || 12, returnMetadata: "all" });
        return new Response(JSON.stringify({
          resultados: r.matches.map(m => ({ slug: m.id, parecido: Math.round(m.score * 1000) / 1000 }))
        }), { headers: cors });
      }
      if (url.pathname === "/parecidas" && req.method === "POST") {
        const { slug, n } = await req.json();
        const [v] = await env.VECTORIZE.getByIds([slug]);
        if (!v) return new Response(JSON.stringify({ error: "no indexada" }), { status: 404, headers: cors });
        const r = await env.VECTORIZE.query(v.values, { topK: (n || 8) + 1, returnMetadata: "all" });
        return new Response(JSON.stringify({
          resultados: r.matches.filter(m => m.id !== slug).slice(0, n || 8)
            .map(m => ({ slug: m.id, parecido: Math.round(m.score * 1000) / 1000 }))
        }), { headers: cors });
      }
      return new Response(JSON.stringify({ ok: true, uso: "POST /buscar {q} · POST /parecidas {slug}" }), { headers: cors });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: cors });
    }
  }
};
