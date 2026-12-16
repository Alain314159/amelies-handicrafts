// Tarjetas de marca al compartir, con Browser Run (antes Browser Rendering).
// GET /tarjeta?slug=pareja-pinguinos&nombre=Pareja%20de%20pingüinos&foto=https://...
// Devuelve la imagen JPEG 1200x630 de la tarjeta.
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
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== "/tarjeta") {
      return new Response(JSON.stringify({ ok: true, uso: "GET /tarjeta?nombre=...&foto=https://..." }),
        { headers: { "Content-Type": "application/json" } });
    }
    const nombre = url.searchParams.get("nombre") || "Pieza tejida a mano";
    const foto = url.searchParams.get("foto") || "";
    const html = plantilla(nombre, foto);
    // Quick Action de captura de Browser Run vía binding
    const r = await env.BROWSER.quickAction("screenshot", {
      html,
      viewport: { width: 1200, height: 630 },
      screenshotOptions: { type: "jpeg", quality: 82 }
    });
    const cab = new Headers(r.headers);
    cab.set("Content-Type", "image/jpeg");
    cab.set("Cache-Control", "public, max-age=86400");
    return new Response(r.body, { status: r.status, headers: cab });
  }
};
