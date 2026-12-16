// Fotos a medida con el binding de Images: tamaño exacto y formato
// según el teléfono. GET /foto?src=https://...&w=400
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== "/foto") {
      return new Response(JSON.stringify({ ok: true, uso: "GET /foto?src=https://...&w=400" }),
        { headers: { "Content-Type": "application/json" } });
    }
    const src = url.searchParams.get("src");
    const w = Math.min(1600, Math.max(80, parseInt(url.searchParams.get("w") || "400", 10)));
    const original = await fetch(src);
    if (!original.ok) return new Response("foto no encontrada", { status: 404 });
    const acepta = req.headers.get("Accept") || "";
    const formato = acepta.includes("image/avif") ? "avif"
      : acepta.includes("image/webp") ? "webp" : "jpeg";
    const r = await env.IMAGES.input(original.body)
      .transform({ width: w })
      .output({ format: "image/" + formato, quality: 82 });
    return r.response();
  }
};
