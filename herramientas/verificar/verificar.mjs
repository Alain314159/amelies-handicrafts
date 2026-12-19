#!/usr/bin/env node
// Puerta de verificación del portafolio (auditoría #91).
// Sin dependencias: solo Node >= 18 y python3 (para generar.py en seco).
//
// Uso:
//   node herramientas/verificar/verificar.mjs            -> todas las comprobaciones
//   node herramientas/verificar/verificar.mjs --solo buscador,xss
//   node herramientas/verificar/verificar.mjs --lista
//
// Sale con código 1 si alguna comprobación falla (para usarlo en CI antes
// de desplegar). Los avisos no hacen fallar la puerta.
//
// Principio: se prueba el código real del repo (se extrae y se ejecuta el
// buscador de app.js y el escape de panel.html), no una copia reimplementada
// aquí; así un arreglo en esas zonas se refleja sin tocar este archivo.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), "utf8");
const existe = (rel) => fs.existsSync(path.join(RAIZ, rel));

/* ---------- utilidades de extracción de código real ---------- */

// Devuelve el texto de `function nombre(...) { ... }` contando llaves y
// saltando cadenas/comentarios, o null si no está.
function extraerFuncion(codigo, nombre) {
  const re = new RegExp("function\\s+" + nombre + "\\s*\\(");
  const m = re.exec(codigo);
  if (!m) return null;
  let i = codigo.indexOf("{", m.index);
  if (i === -1) return null;
  let profundidad = 0;
  let previo = ""; // último carácter significativo: decide si "/" abre regex o divide
  for (let j = i; j < codigo.length; j++) {
    const c = codigo[j], sig = codigo[j + 1];
    if (c === "/" && sig !== "/" && sig !== "*" && "(=,:[!&|?{};+-*%<>^~".includes(previo)) {
      // literal regex (p. ej. /'/g): saltarlo entero, con clases [...] y escapes
      j++;
      let enClase = false;
      while (j < codigo.length) {
        if (codigo[j] === "\\") { j += 2; continue; }
        if (codigo[j] === "[") enClase = true;
        else if (codigo[j] === "]") enClase = false;
        else if (codigo[j] === "/" && !enClase) break;
        j++;
      }
      while (j + 1 < codigo.length && /[a-z]/i.test(codigo[j + 1])) j++; // flags
      previo = "/";
    } else if (c === '"' || c === "'" || c === "`") {
      j++;
      while (j < codigo.length && codigo[j] !== c) { if (codigo[j] === "\\") j++; j++; }
    } else if (c === "/" && sig === "/") {
      while (j < codigo.length && codigo[j] !== "\n") j++;
    } else if (c === "/" && sig === "*") {
      j += 2;
      while (j < codigo.length && !(codigo[j] === "*" && codigo[j + 1] === "/")) j++;
      j++;
    } else if (c === "{") profundidad++;
    else if (c === "}") { profundidad--; if (profundidad === 0) return codigo.slice(m.index, j + 1); }
    if (c === '"' || c === "'" || c === "`") previo = "x"; // cadena: tras ella "/" divide
    else if (!(c === "/" && (sig === "/" || sig === "*")) && !/\s/.test(c)) previo = c;
  }
  return null;
}

function scriptsEnLinea(html) {
  const salida = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    if (/\bsrc\s*=/.test(attrs)) continue;
    const tipo = (/type\s*=\s*["']([^"']+)["']/.exec(attrs) || [])[1] || "";
    salida.push({ tipo, codigo: m[2] });
  }
  return salida;
}

/* ---------- comprobaciones ---------- */
// Cada una devuelve { fallos: [..], avisos: [..], detalle: ".." }

function checkSintaxis() {
  const fallos = [];
  const archivos = ["comun.js", "app.js", "sw.js"];
  const dirWorkers = path.join(RAIZ, "herramientas", "workers");
  if (fs.existsSync(dirWorkers))
    for (const f of fs.readdirSync(dirWorkers).filter((f) => f.endsWith(".js")).sort())
      archivos.push("herramientas/workers/" + f);
  for (const rel of archivos) {
    if (!existe(rel)) { fallos.push(rel + ": no existe"); continue; }
    try { execFileSync(process.execPath, ["--check", path.join(RAIZ, rel)], { stdio: "pipe" }); }
    catch (e) { fallos.push(rel + ": " + String(e.stderr || e.message).split("\n").slice(0, 3).join(" ")); }
  }
  // JS en línea de los HTML (raíz + pieza/, deduplicado por contenido)
  const htmls = fs.readdirSync(RAIZ).filter((f) => f.endsWith(".html")).sort();
  const dirPieza = path.join(RAIZ, "pieza");
  if (fs.existsSync(dirPieza))
    for (const f of fs.readdirSync(dirPieza).filter((f) => f.endsWith(".html")).sort())
      htmls.push("pieza/" + f);
  const vistos = new Set();
  let enLinea = 0;
  for (const rel of htmls) {
    for (const s of scriptsEnLinea(leer(rel))) {
      if (s.tipo && !/javascript|module/.test(s.tipo)) continue; // ld+json lo valida checkJson
      if (!s.codigo.trim() || vistos.has(s.codigo)) continue;
      vistos.add(s.codigo); enLinea++;
      try { new vm.Script(s.codigo, { filename: rel + " (script en línea)" }); }
      catch (e) { fallos.push(rel + " script en línea: " + e.message); }
    }
  }
  // comun.js debe cargarse antes que app.js (tienda y privacidad) y
  // antes del script del panel: sin él no hay sesión ni supaFetch.
  for (const [rel, despues] of [["index.html", 'src="app.js"'],
      ["privacidad.html", 'src="app.js"'], ["panel.html", "configurarComun"]]) {
    const html = leer(rel);
    const iComun = html.indexOf('src="comun.js"');
    if (iComun === -1 || iComun > html.indexOf(despues))
      fallos.push(rel + ": comun.js no se carga antes de " + despues);
  }
  return { fallos, avisos: [], detalle: archivos.length + " archivos JS + " + enLinea + " scripts en línea únicos" };
}

function checkJson() {
  const fallos = [];
  let datos = null;
  for (const rel of ["datos.json", "contenido.json"]) {
    try { const v = JSON.parse(leer(rel)); if (rel === "datos.json") datos = v; }
    catch (e) { fallos.push(rel + ": JSON inválido: " + e.message); }
  }
  if (datos) {
    const cats = datos.categorias || [];
    const fotos = cats.flatMap((c) => c.fotos || []);
    if (datos.total !== fotos.length)
      fallos.push("datos.json: total=" + datos.total + " pero hay " + fotos.length + " fotos");
    const slugs = new Set(), archivos = new Set();
    for (const f of fotos) {
      if (!f.slug || !f.titulo || !f.archivo) fallos.push("datos.json: foto sin slug/titulo/archivo: " + JSON.stringify(f).slice(0, 80));
      if (slugs.has(f.slug)) fallos.push("datos.json: slug duplicado " + f.slug);
      if (archivos.has(f.archivo)) fallos.push("datos.json: archivo duplicado " + f.archivo);
      slugs.add(f.slug); archivos.add(f.archivo);
    }
  }
  for (const rel of fs.readdirSync(RAIZ).filter((f) => f.endsWith(".html"))) {
    for (const s of scriptsEnLinea(leer(rel))) {
      if (s.tipo !== "application/ld+json") continue;
      try { JSON.parse(s.codigo); } catch (e) { fallos.push(rel + ": ld+json inválido: " + e.message); }
    }
  }
  return { fallos, avisos: [], detalle: "datos.json + contenido.json + ld+json" };
}

// #53: la lista que daba 0 (o 1 de varios) en la auditoría, sobre datos.json
// y con el buscador real extraído de app.js.
function checkBuscador() {
  const fallos = [];
  const app = leer("app.js");
  const iniSin = app.search(/(?:var|let|const)\s+SINONIMOS\s*=/);
  const fotoVisible = extraerFuncion(app, "fotoVisible");
  if (iniSin === -1 || !fotoVisible)
    return { fallos: ["app.js: no se encontró SINONIMOS/fotoVisible para extraer el buscador real"], avisos: [], detalle: "" };
  const finFoto = app.indexOf(fotoVisible) + fotoVisible.length;
  const trozo = app.slice(iniSin, finFoto); // SINONIMOS + helpers + fotoVisible
  const ctx = { filtroActual: "todos", textoBusqueda: "", console };
  vm.createContext(ctx);
  try { vm.runInContext(trozo, ctx, { filename: "app.js (buscador extraído)" }); }
  catch (e) { return { fallos: ["app.js buscador extraído no ejecuta: " + e.message], avisos: [], detalle: "" }; }
  if (typeof ctx.fotoVisible !== "function")
    return { fallos: ["app.js: fotoVisible no quedó definida al extraer"], avisos: [], detalle: "" };
  const normalizar = typeof ctx.sinAcentos === "function"
    ? (t) => ctx.sinAcentos(t.trim().toLowerCase())
    : (t) => t.trim().toLowerCase();
  const datos = JSON.parse(leer("datos.json"));
  const plano = (datos.categorias || []).flatMap((c) =>
    (c.fotos || []).map((f) => ({ ...f, categoriaSlug: c.slug, categoriaNombre: c.nombre })));
  const casos = [ // [consulta, mínimo esperado] — auditoría #53
    ["champiñón", 1], ["muñecos", 1], ["carteras", 1], ["abeja", 1],
    ["tortuga", 1], ["pez", 1], ["gatos", 2], ["hongos", 2],
    ["aretes", 1], ["pollitos", 1], ["xqzwkj", 0],
  ];
  const conteos = [];
  for (const [consulta, minimo] of casos) {
    ctx.textoBusqueda = normalizar(consulta);
    let n;
    try { n = plano.filter((f) => ctx.fotoVisible(f)).length; }
    catch (e) { fallos.push("buscador «" + consulta + "» lanzó: " + e.message); continue; }
    conteos.push(consulta + "=" + n);
    if (minimo === 0 ? n !== 0 : n < minimo)
      fallos.push("buscador «" + consulta + "» da " + n + " (esperado " + (minimo === 0 ? "0" : "≥" + minimo) + ")");
  }
  return { fallos, avisos: [], detalle: conteos.join(" ") + " sobre " + plano.length + " piezas" };
}

// #1: el escape real de Estadísticas (panel.html) debe pintar literal un payload.
function checkXss() {
  const fallos = [];
  const panel = leer("panel.html");
  const nombre = ["texto", "escapar", "escapeHtml", "esc"].find((n) => extraerFuncion(panel, n));
  if (!nombre) return { fallos: ["panel.html: no se encontró función de escape (texto/escapar/…)"], avisos: [], detalle: "" };
  const ctx = { console };
  vm.createContext(ctx);
  // tabla/barras usan texto() y num(): se extraen también para probar el camino
  // completo; esc() es el escape del resto del panel y se prueba igual.
  const partes = [extraerFuncion(panel, nombre), extraerFuncion(panel, "esc"),
    extraerFuncion(panel, "num"), extraerFuncion(panel, "tabla"), extraerFuncion(panel, "barras")]
    .filter(Boolean);
  try { vm.runInContext(partes.join("\n"), ctx, { filename: "panel.html (escape extraído)" }); }
  catch (e) { return { fallos: ["panel.html escape extraído no ejecuta: " + e.message], avisos: [], detalle: "" }; }
  const payload = '<img src=x onerror="alert(1)">';
  const salida = String(ctx[nombre](payload));
  if (salida.includes("<img") || salida.includes('onerror="'))
    fallos.push(nombre + "() no escapa: " + salida);
  if (!salida.includes("&lt;")) fallos.push(nombre + "() no produce &lt;: " + salida);
  const comillas = String(ctx[nombre]("\"'&"));
  if (comillas.includes('"') || comillas.includes("'") || !comillas.includes("&amp;"))
    fallos.push(nombre + "() no escapa comillas/&: " + comillas);
  if (typeof ctx.tabla === "function") {
    const html = ctx.tabla([{ valor: payload, n: 1 }], [["Valor", (f) => f.valor], ["N", (f) => f.n]]);
    if (html.includes("<img")) fallos.push("tabla() pinta el payload sin escapar");
  }
  if (typeof ctx.barras === "function") {
    const html = ctx.barras([{ valor: payload, n: 1 }], (f) => f.valor);
    if (html.includes("<img")) fallos.push("barras() pinta el payload sin escapar");
  }
  if (typeof ctx.esc === "function" && nombre !== "esc") {
    const s = String(ctx.esc(payload));
    if (s.includes("<img") || !s.includes("&lt;")) fallos.push("esc() no escapa: " + s);
  }
  return { fallos, avisos: [], detalle: nombre + "() + esc() + tabla()/barras() con payload <img onerror>" };
}

// #91: generar.py en seco sobre una copia temporal; lo generado debe coincidir
// con datos.json y pieza/ del repo (detecta foto subida sin regenerar).
function checkGenerar() {
  const fallos = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amelies-verificar-"));
  try {
    fs.mkdirSync(path.join(tmp, "herramientas"), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, "herramientas", "generar.py"), path.join(tmp, "herramientas", "generar.py"));
    fs.copyFileSync(path.join(RAIZ, "contenido.json"), path.join(tmp, "contenido.json"));
    // generar.py solo mira nombres de archivo en fotos/, no los bytes
    const dirFotos = path.join(RAIZ, "fotos");
    for (const cat of fs.readdirSync(dirFotos)) {
      const origen = path.join(dirFotos, cat);
      if (!fs.statSync(origen).isDirectory()) continue;
      fs.mkdirSync(path.join(tmp, "fotos", cat), { recursive: true });
      for (const f of fs.readdirSync(origen)) fs.writeFileSync(path.join(tmp, "fotos", cat, f), "");
    }
    execFileSync("python3", [path.join(tmp, "herramientas", "generar.py"), path.join(tmp, "datos.json")],
      { stdio: "pipe" });
    const generado = JSON.parse(fs.readFileSync(path.join(tmp, "datos.json"), "utf8"));
    const actual = JSON.parse(leer("datos.json"));
    if (JSON.stringify(generado) !== JSON.stringify(actual))
      fallos.push("generar en seco: datos.json difiere de lo que genera generar.py (¿foto/contenido sin regenerar?)");
    const enRepo = new Set(fs.readdirSync(path.join(RAIZ, "pieza")).filter((f) => f.endsWith(".html")));
    const enTmp = new Set(fs.readdirSync(path.join(tmp, "pieza")).filter((f) => f.endsWith(".html")));
    for (const f of enTmp) if (!enRepo.has(f)) fallos.push("generar en seco: falta pieza/" + f + " en el repo");
    for (const f of enRepo) if (!enTmp.has(f)) fallos.push("generar en seco: sobra pieza/" + f + " en el repo");
    let distintas = 0;
    for (const f of enTmp) {
      if (!enRepo.has(f)) continue;
      if (fs.readFileSync(path.join(tmp, "pieza", f), "utf8") !== leer("pieza/" + f)) distintas++;
    }
    if (distintas) fallos.push("generar en seco: " + distintas + " páginas pieza/ difieren de la plantilla actual");
    return { fallos, avisos: [], detalle: enTmp.size + " páginas pieza + datos.json regenerados en temporal" };
  } catch (e) {
    return { fallos: ["generar en seco lanzó: " + String((e.stdout || "") + (e.stderr || "") || e.message).trim().split("\n").slice(0, 3).join(" ")], avisos: [], detalle: "" };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function checkEnlaces() {
  const fallos = [], avisos = [];
  const htmls = fs.readdirSync(RAIZ).filter((f) => f.endsWith(".html")).sort()
    .concat(fs.existsSync(path.join(RAIZ, "pieza"))
      ? fs.readdirSync(path.join(RAIZ, "pieza")).filter((f) => f.endsWith(".html")).sort().map((f) => "pieza/" + f)
      : []);
  let revisados = 0;
  const resolver = (desdeRel, destino) => {
    let p = destino.split("#")[0].split("?")[0];
    if (!p) return null;
    try { p = decodeURIComponent(p); } catch { /* se deja tal cual */ }
    const base = p.startsWith("/") ? RAIZ : path.join(RAIZ, path.dirname(desdeRel));
    const abs = path.normalize(path.join(base, p.replace(/^\//, "")));
    const candidatos = [abs, abs + ".html", path.join(abs, "index.html")];
    if (p === "/" || p === "") candidatos.push(path.join(RAIZ, "index.html"));
    return candidatos.some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  };
  for (const rel of htmls) {
    const html = leer(rel);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
      const url = m[1].trim();
      if (!url) { avisos.push(rel + ": href/src vacío"); continue; }
      if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(url)) continue;
      revisados++;
      if (url.startsWith("#")) {
        if (url.length > 1 && !ids.has(url.slice(1))) fallos.push(rel + ": ancla " + url + " sin id en la página");
        continue;
      }
      if (!resolver(rel, url)) fallos.push(rel + ": enlace interno roto «" + url + "»");
    }
    for (const m of html.matchAll(/url=([^"'\s]+)/g)) { // meta refresh de pieza/
      const url = m[1];
      if (/^https?:/i.test(url)) continue;
      revisados++;
      if (!resolver(rel, url)) fallos.push(rel + ": refresh roto «" + url + "»");
    }
  }
  const datos = JSON.parse(leer("datos.json"));
  for (const c of datos.categorias || []) for (const f of c.fotos || []) {
    revisados += 2;
    if (!existe(f.archivo)) fallos.push("datos.json: no existe la foto " + f.archivo);
    if (!existe("pieza/" + f.slug + ".html")) fallos.push("datos.json: falta pieza/" + f.slug + ".html");
  }
  if (existe("sitemap.xml")) {
    for (const m of leer("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const ruta = m[1].replace(/^https?:\/\/[^/]+/, "") || "/";
      revisados++;
      if (!resolver("index.html", ruta)) fallos.push("sitemap.xml: URL sin página «" + m[1] + "»");
    }
  }
  // decisiones vigentes que no deben reaparecer
  for (const rel of ["index.html", "app.js", "datos.json"]) {
    if (/pieza única/i.test(leer(rel))) fallos.push(rel + ": contiene la frase prohibida «pieza única»");
  }
  return { fallos, avisos: [...new Set(avisos)], detalle: revisados + " enlaces/rutas internos en " + htmls.length + " HTML" };
}

// #98: contraste WCAG calculado desde estilos.css (variables + botones reales).
function luminancia(hex) {
  const h = hex.replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contraste = (a, b) => {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

function checkContraste() {
  const fallos = [], avisos = [];
  const css = leer("estilos.css");
  const vars = {};
  const raiz = /:root\s*\{([\s\S]*?)\}/.exec(css);
  if (raiz) for (const m of raiz[1].matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) vars[m[1]] = m[2];
  const resolverColor = (valor) => {
    if (!valor) return null;
    valor = valor.trim();
    const v = /^var\((--[\w-]+)\)$/.exec(valor);
    if (v) return vars[v[1]] || null;
    if (/^#[0-9a-fA-F]{3,6}$/.test(valor)) return valor;
    if (/^#fff(fff)?$/i.test(valor) || valor === "white") return "#ffffff";
    return null;
  };
  const regla = (selector) => {
    const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}");
    const m = re.exec(css);
    if (!m) return {};
    const props = {};
    for (const p of m[1].matchAll(/([\w-]+)\s*:\s*([^;}]+);?/g)) props[p[1]] = p[2].trim();
    return props;
  };
  const pares = []; // [etiqueta, texto, fondo, mínimo, esFallo]
  for (const sel of [".btn-wa", ".btn-wa:hover", ".btn-grupo", ".btn-grupo:hover"]) {
    const base = regla(sel.replace(":hover", ""));
    const props = { ...base, ...regla(sel) };
    pares.push([sel, resolverColor(props.color), resolverColor(props.background || props["background-color"]), 4.5, true]);
  }
  if (vars["--rosa-fuerte"] && vars["--rosa-suave"])
    pares.push(["--rosa-fuerte sobre --rosa-suave", vars["--rosa-fuerte"], vars["--rosa-suave"], 4.5, true]);
  if (vars["--texto"] && vars["--crema"])
    pares.push(["--texto sobre --crema", vars["--texto"], vars["--crema"], 4.5, true]);
  if (vars["--muted"] && vars["--crema"])
    pares.push(["--muted sobre --crema", vars["--muted"], vars["--crema"], 4.5, false]);
  const medidos = [];
  for (const [etiqueta, texto, fondo, minimo, esFallo] of pares) {
    if (!texto || !fondo) { fallos.push("contraste " + etiqueta + ": no se pudo resolver el color en estilos.css"); continue; }
    const r = contraste(texto, fondo);
    medidos.push(etiqueta + "=" + r.toFixed(2));
    if (r < minimo) {
      const msg = "contraste " + etiqueta + " " + texto + "/" + fondo + " = " + r.toFixed(2) + ":1 < " + minimo + ":1 (AA)";
      (esFallo ? fallos : avisos).push(msg);
    }
  }
  return { fallos, avisos, detalle: medidos.join(" ") };
}

/* ---------- ronda 2: P1/P2 de verificadores ---------- */

// P1: ?pieza=<slug del panel> llega antes de fusionar productos del panel.
// Debe abrirse DESPUÉS de cargarProductosPanel, no solo resincronizar
// visorIdx: si la pieza aún no estaba en PLANO, el visor nunca se abrió y
// resincronizar un índice no la abre.
//
// Ronda 3 (P2 verificador: esto era una heurística textual que pasaba con
// solo nombrar las funciones cerca de la llamada): ahora se EJECUTA el
// arranque real de app.js —el fetch("datos.json")…catch tal cual— junto a
// cargarProductosPanel/aplanar/resolverPieza/avisarPiezaDesconocida
// extraídas, en una vm con Supabase simulado. Solo se sustituye el DOM:
// pintarTodo se reduce a PLANO=[]+aplanar() real (el resto pinta rejilla/
// hero/filtros y no interviene en resolver la pieza) y abrirVisor registra
// qué índice/slug se abrió. Si el arranque se reescribe (p. ej. la
// resolución pasa dentro de pintarTodo), esta puerta se pone roja y hay
// que actualizar el harness: nunca verde por heurística.
async function checkPiezaPanel() {
  const app = leer("app.js");
  const fallos = [], avisos = [];
  const nombres = ["cargarProductosPanel", "aplanar", "resolverPieza", "avisarPiezaDesconocida"];
  const funciones = nombres.map((n) => extraerFuncion(app, n));
  const faltan = nombres.filter((n, i) => !funciones[i]);
  if (faltan.length)
    return { fallos: ["app.js: no se pudo extraer " + faltan.join(", ") + " para ejecutar pieza-panel (¿renombrada? actualiza el harness)"], avisos, detalle: "" };
  const trasResolver = app.indexOf("function resolverPieza");
  const mFetch = /fetch\(\s*["']datos\.json["']\s*\)/.exec(app.slice(trasResolver === -1 ? 0 : trasResolver));
  if (!mFetch)
    return { fallos: ["app.js: no se encontró el arranque fetch(datos.json) tras resolverPieza; actualiza el harness de pieza-panel"], avisos, detalle: "" };
  const iniArranque = (trasResolver === -1 ? 0 : trasResolver) + mFetch.index;
  const finArranque = app.indexOf("/* ---------- service worker", iniArranque);
  // instrumentación del harness: que el catch del arranque no se trague el error
  const arranque = app.slice(iniArranque, finArranque === -1 ? undefined : finArranque)
    .replace(/\.catch\(function \(\) \{ mostrarError\(\); \}\)/,
      ".catch(function (e) { __erroresArranque++; __detalleError = String(e && e.message || e); })");

  const PRELUDIO = `
    var PLANO = [], DATOS = null, visorSlug = null, visorIdx = -1, novedadesPanel = [];
    var __aperturas = [], __avisos = [], __urlSync = [], __rutasSupa = [], __erroresArranque = 0, __detalleError = "";
    function abrirVisor(idx) {
      __aperturas.push({ idx: idx, slug: PLANO[idx] ? PLANO[idx].slug : null });
      visorIdx = idx; visorSlug = PLANO[idx] ? PLANO[idx].slug : null;
    }
    function pintarTodo() { PLANO = []; aplanar(); }
    function sincronizarUrlPieza(slug) { __urlSync.push(slug); }
    function mostrarError() { __erroresArranque++; }
    function cargarRanking() {} function cargarSocial() {} function cargarEventos() {}
    function refrescarCorazones() {} function pintarConteos() {}
    function supaFetch(ruta) { __rutasSupa.push(ruta); return __supa(ruta); }
    function el(tag, clase, texto) {
      return { tag: tag, textContent: texto || "", style: {}, children: [],
        setAttribute: function () {}, addEventListener: function () {},
        appendChild: function (h) { this.children.push(h); }, remove: function () {} };
    }
    var document = { getElementById: function (id) {
      return __avisos.some(function (a) { return a.id === id; }) ? __avisos[0] : null; } };
    function $(sel) {
      return sel === "#rejilla"
        ? { parentNode: { insertBefore: function (aviso) { __avisos.push(aviso); } } }
        : { hidden: true, textContent: "" };
    }
    function __estado() {
      return JSON.stringify({ aperturas: __aperturas, avisos: __avisos.map(function (a) { return a.textContent; }),
        urlSync: __urlSync, rutasSupa: __rutasSupa, erroresArranque: __erroresArranque, detalleError: __detalleError,
        plano: PLANO.map(function (f) { return f.slug; }) });
    }`;
  const datosLocales = () => JSON.parse(JSON.stringify({
    categorias: [{ slug: "llaveros", nombre: "Llaveros", fotos: [
      { slug: "local-uno", titulo: "Local uno", archivo: "fotos/llaveros/uno.jpg" },
      { slug: "local-dos", titulo: "Local dos", archivo: "fotos/llaveros/dos.jpg" },
    ] }],
  }));
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  async function escenario(search, supa) {
    const ctx = {
      console, URLSearchParams, setTimeout, clearTimeout,
      window: { location: { search } },
      __supa: supa,
      fetch: async () => ({ ok: true, json: async () => datosLocales() }),
    };
    vm.createContext(ctx);
    vm.runInContext(PRELUDIO + "\n" + funciones.join("\n"), ctx, { filename: "app.js (pieza-panel extraído)" });
    vm.runInContext(arranque, ctx, { filename: "app.js (arranque extraído)" });
    const estado = () => JSON.parse(vm.runInContext("__estado()", ctx));
    const esperar = async (cond) => {
      for (let i = 0; i < 400 && !cond(estado()); i++) await dormir(5);
      await dormir(30); // margen para aperturas/avisos duplicados tardíos
      return estado();
    };
    return { ctx, estado, esperar };
  }
  const prod = (slug, cat) => ({ slug, titulo: slug, descripcion: "", tamano: "",
    categoria_slug: cat, categoria_nombre: cat, foto_url: "https://ejemplo.invalid/" + slug + ".jpg" });

  try {
    // A) Pieza del panel en categoría existente: entra al principio de su
    // categoría (desplaza índices), sin duplicar la local ni a sí misma, y
    // el visor abre ESA pieza con su índice ya fusionado.
    let e = await escenario("?pieza=pieza-panel", async () => [
      prod("pieza-panel", "llaveros"), prod("local-uno", "llaveros"),
      prod("pieza-panel", "llaveros"), prod("otra-panel", "nueva-cat"),
    ]);
    let s = await e.esperar((x) => x.aperturas.length >= 1);
    if (JSON.stringify(s.aperturas) !== JSON.stringify([{ idx: 0, slug: "pieza-panel" }]))
      fallos.push("pieza-panel: ?pieza=pieza-panel abrió " + JSON.stringify(s.aperturas) + " (esperado una apertura idx 0 pieza-panel tras fusionar)");
    if (JSON.stringify(s.plano) !== JSON.stringify(["pieza-panel", "local-uno", "local-dos", "otra-panel"]))
      fallos.push("pieza-panel: PLANO tras fusionar = " + JSON.stringify(s.plano) + " (duplicados o categoría nueva mal fusionados)");
    if (s.avisos.length) fallos.push("pieza-panel: avisó «ya no está» de una pieza del panel que sí existe");
    if (!s.rutasSupa.some((r) => r.includes("productos")))
      fallos.push("pieza-panel: el arranque no pidió los productos del panel a Supabase");
    if (s.erroresArranque) fallos.push("pieza-panel: el arranque cayó en mostrarError() con datos y panel válidos: " + s.detalleError);

    // B) Pieza local: abre sin esperar a que responda el panel, y al llegar
    // este (vacío) no se reabre.
    let resolverSupa;
    e = await escenario("?pieza=local-uno", () => new Promise((r) => { resolverSupa = r; }));
    s = await e.esperar((x) => x.aperturas.length >= 1);
    if (JSON.stringify(s.aperturas) !== JSON.stringify([{ idx: 0, slug: "local-uno" }]))
      fallos.push("pieza-panel: la pieza local no abrió antes de que respondiera el panel: " + JSON.stringify(s.aperturas));
    if (typeof resolverSupa !== "function") fallos.push("pieza-panel: el arranque nunca pidió el panel (pieza local)");
    else resolverSupa([]);
    await dormir(50);
    if (e.estado().aperturas.length !== 1)
      fallos.push("pieza-panel: la pieza local se reabrió al llegar el panel vacío");

    // C) Slug desconocido tras cargar también el panel: aviso y ?pieza=
    // limpio, sin abrir nada.
    e = await escenario("?pieza=no-existe", async () => []);
    s = await e.esperar((x) => x.avisos.length >= 1);
    if (s.aperturas.length) fallos.push("pieza-panel: un slug desconocido abrió el visor " + JSON.stringify(s.aperturas));
    if (s.avisos.length !== 1 || !/ya no está/.test(s.avisos[0] || "") || !s.urlSync.includes(null))
      fallos.push("pieza-panel: slug desconocido sin aviso único/limpieza de ?pieza= (avisos=" + JSON.stringify(s.avisos) + ", urlSync=" + JSON.stringify(s.urlSync) + ")");

    // D) La dirección cambió mientras llegaba el panel (la persona cerró):
    // manda la dirección actual, no se abre ni se avisa de la antigua.
    e = await escenario("?pieza=pieza-panel", () => new Promise((r) => { resolverSupa = r; }));
    await e.esperar((x) => x.rutasSupa.length >= 1);
    e.ctx.window.location.search = "";
    if (typeof resolverSupa !== "function") fallos.push("pieza-panel: el arranque nunca pidió el panel (URL cambiada)");
    else resolverSupa([prod("pieza-panel", "llaveros")]);
    await dormir(80);
    s = e.estado();
    if (s.aperturas.length || s.avisos.length)
      fallos.push("pieza-panel: con ?pieza= ya retirado abrió/avisó igualmente " + JSON.stringify(s.aperturas) + " avisos=" + JSON.stringify(s.avisos));

    // E) Fallo de red del panel (#41): la pieza puede existir, así que ni
    // «ya no está» ni limpiar ?pieza= (un aviso de reintento sí vale).
    e = await escenario("?pieza=pieza-panel", async () => { throw new Error("red caída"); });
    s = await e.esperar((x) => x.avisos.length >= 1 || x.erroresArranque >= 1 || x.urlSync.length >= 1);
    if (s.aperturas.length) fallos.push("pieza-panel #41: con el panel caído abrió el visor " + JSON.stringify(s.aperturas));
    if (s.avisos.some((a) => /ya no está/.test(a)) || s.urlSync.includes(null))
      fallos.push("pieza-panel #41: fallo de red del panel anunciado como pieza borrada o ?pieza= limpiado (avisos=" + JSON.stringify(s.avisos) + ", urlSync=" + JSON.stringify(s.urlSync) + ")");
  } catch (err) {
    fallos.push("pieza-panel: el harness lanzó " + err.message + " (¿cambió el arranque de app.js? actualiza el harness, no lo vuelvas heurístico)");
  }
  return { fallos, avisos, detalle: "arranque real ejecutado: panel abre tras fusionar sin duplicados, local abre sin esperar al panel, desconocida avisa y limpia ?pieza=, URL cambiada manda, red caída no anuncia pieza borrada (#41)" };
}

// Harness común para ejecutar el Worker real de eventos (ESM) en una vm,
// con fetch de catálogo simulado y D1 respaldado por SQLite real
// (python3): así se prueban también las consultas SQL tal cual, no una
// copia. La semilla y las escrituras se reproducen en cada consulta.
const PY_SQLITE = `
import json, sqlite3, sys
datos = json.load(sys.stdin)
con = sqlite3.connect(":memory:")
con.row_factory = sqlite3.Row
con.execute("CREATE TABLE eventos (ts TEXT, tipo TEXT, pieza TEXT, categoria TEXT, boton TEXT, valor TEXT, visitante TEXT, ip TEXT, ua TEXT, pantalla TEXT, idioma TEXT, ref TEXT)")
for f in datos["semilla"]:
    con.execute("INSERT INTO eventos VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", f)
for sql, args in datos["escrituras"]:
    con.execute(sql, args)
salida = []
for sql, args in datos["consultas"]:
    cur = con.execute(sql, args)
    salida.append([dict(r) for r in cur.fetchall()] if cur.description else [])
print(json.dumps(salida))
`;
function crearDbSqlite(semilla) {
  const escrituras = [];
  const ejecutar = (consultas) => JSON.parse(execFileSync("python3", ["-c", PY_SQLITE], {
    input: JSON.stringify({ semilla, escrituras, consultas }), encoding: "utf8",
  }));
  const preparar = (sql) => {
    let args = [];
    const stmt = {
      sql, get args() { return args; },
      bind(...a) { args = a; return stmt; },
      async run() { escrituras.push([sql, args]); return { success: true }; },
      async first() { const r = ejecutar([[sql, args]])[0]; return r[0] || null; },
      async all() { return { results: ejecutar([[sql, args]])[0] }; },
    };
    return stmt;
  };
  return {
    prepare: preparar,
    async batch(stmts) {
      const consultas = stmts.map((s) => [s.sql, s.args]);
      const resultados = ejecutar(consultas);
      // Las escrituras del lote quedan para consultas posteriores.
      for (const [sql, args] of consultas)
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) escrituras.push([sql, args]);
      return resultados.map((results) => ({ results, success: true }));
    },
    consultar(sql, args = []) { return ejecutar([[sql, args]])[0]; },
  };
}
function cargarWorkerEventos() {
  const rel = "herramientas/workers/amelies-eventos.js";
  if (!existe(rel)) return null;
  const codigo = leer(rel)
    .replace(/export\s+default/, "globalThis.__worker =")
    .replace(/export\s+(?=(const|let|var|function|async)\b)/g, "");
  const datos = JSON.parse(leer("datos.json"));
  const fetchMock = async (url) => {
    const u = String(url);
    const cuerpo = u.includes("/datos.json") ? datos : [];
    return { ok: true, status: 200, json: async () => cuerpo };
  };
  const ctx = {
    console, URL, Request, Response, Headers, TextEncoder, setTimeout, clearTimeout,
    crypto: globalThis.crypto, fetch: fetchMock,
    caches: { default: { match: async () => null, put: async () => {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx, { filename: rel });
  return ctx.__worker;
}
const ORIGEN_OK = "https://amelies-handicrafts.pages.dev";
function peticionEventos(cuerpo) {
  return new Request("https://amelies-eventos.tienda-ul5r2q.workers.dev/e", {
    method: "POST",
    headers: { Origin: ORIGEN_OK, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
}
function eventoVista() {
  const datos = JSON.parse(leer("datos.json"));
  const cat = datos.categorias[0];
  return {
    t: "vista", p: cat.fotos[0].titulo, c: cat.slug,
    vid: "12345678-1234-1234-1234-123456789abc",
    pan: "390x844", idi: "es", ref: "facebook/grupo-prueba",
  };
}

// P2/#77: el lote de telemetría {"eventos":[...]} (hasta 20, como agrupa
// app.js) debe aceptarlo el Worker entero: el límite de 2048 bytes lo
// rechazaba con 413 y el reenvío 1 a 1 se perdía al salir de la página.
// Se prueba el contrato del Worker siempre, mande app.js en lote o suelto,
// para que volver a agrupar no reintroduzca la pérdida en silencio.
async function checkTelemetriaLote() {
  const fallos = [], avisos = [];
  const worker = cargarWorkerEventos();
  if (!worker) return { fallos: ["falta herramientas/workers/amelies-eventos.js"], avisos, detalle: "" };
  // Evento suelto: regresión básica, siempre debe entrar.
  {
    const db = crearDbSqlite([]);
    const r = await worker.fetch(peticionEventos(eventoVista()), { DB: db }, {});
    const n = db.consultar("SELECT COUNT(*) AS n FROM eventos")[0].n;
    if (r.status !== 200 || n !== 1)
      fallos.push("telemetría: un evento suelto válido da " + r.status + " y guarda " + n + " (esperado 200 y 1)");
  }
  // Lote completo de 20, como el que agrupa app.js al llenarse la cola.
  const lote = Array.from({ length: 20 }, eventoVista);
  const bytes = JSON.stringify({ eventos: lote }).length;
  {
    const db = crearDbSqlite([]);
    const r = await worker.fetch(peticionEventos({ eventos: lote }), { DB: db }, {});
    const n = db.consultar("SELECT COUNT(*) AS n FROM eventos")[0].n;
    if (r.status !== 200 || n !== 20)
      fallos.push("telemetría lote: {eventos:[20]} (" + bytes + " bytes) da " + r.status +
        " y guarda " + n + " de 20; el Worker debe aceptar el lote de app.js sin 400/413");
  }
  // Lote mixto: lo inventado no se guarda (rechazar todo también vale:
  // app.js reenvía 1 a 1 si el lote no da 200).
  {
    const db = crearDbSqlite([]);
    const falso = { ...eventoVista(), p: "Pieza Inventada XYZ" };
    const r = await worker.fetch(peticionEventos({ eventos: [eventoVista(), falso, { t: "inventado" }] }), { DB: db }, {});
    const n = db.consultar("SELECT COUNT(*) AS n FROM eventos")[0].n;
    if (n > 1) fallos.push("telemetría lote mixto: se guardaron " + n + " eventos y solo 1 era válido (lista blanca #6)");
    if (r.status === 200 && n !== 1)
      fallos.push("telemetría lote mixto: responde 200 pero guarda " + n + " (esperado 1, el válido)");
  }
  // Lote desmedido: aviso si se acepta sin tope razonable (app.js manda ≤20).
  {
    const db = crearDbSqlite([]);
    const grande = Array.from({ length: 60 }, eventoVista);
    const r = await worker.fetch(peticionEventos({ eventos: grande }), { DB: db }, {});
    const n = db.consultar("SELECT COUNT(*) AS n FROM eventos")[0].n;
    if (r.status === 200 && n > 25)
      avisos.push("telemetría lote: un lote de 60 se acepta entero (" + n + " guardados); conviene un tope cercano a los 20 que manda app.js");
  }
  return { fallos, avisos, detalle: "lote de 20 (" + bytes + " bytes) + mixto + suelto contra el Worker real con D1/SQLite" };
}

// #69: /resumen no debe publicar ninguna celda ni subcelda de 1 a 4
// (wa/abiertas/compartidos dentro de una fila grande, embudo, social…).
// Se siembra una D1 real donde las celdas grandes valen ≥5 y las
// subceldas 1-4: cualquier número 1-4 en la respuesta (salvo la hora,
// que va en tramos de 6) es una celda pequeña exacta publicada.
async function checkResumenCeldas() {
  const fallos = [];
  const worker = cargarWorkerEventos();
  if (!worker) return { fallos: ["falta herramientas/workers/amelies-eventos.js"], avisos: [], detalle: "" };
  const datos = JSON.parse(leer("datos.json"));
  const cat = datos.categorias[0];
  const pieza = cat.fotos[0].titulo, categoria = cat.slug;
  const ahora = new Date().toISOString();
  const fila = (tipo, extra = {}) => [ahora, tipo,
    extra.pieza ?? null, extra.categoria ?? null, extra.boton ?? null,
    extra.valor ?? null, extra.visitante ?? null, extra.ip ?? null,
    "Android · Chrome", "390x844", "es", "facebook"];
  const semilla = [];
  for (let i = 1; i <= 10; i++) // vistas=10, dispositivos=10
    semilla.push(fila("vista", { pieza, categoria, visitante: "v" + i, ip: "ip" + i }));
  semilla.push(fila("visor", { pieza, categoria, visitante: "v1", ip: "ip1" })); // abiertas=1
  // wa: 5 toques de 2 visitantes (totales wa=5, subcelda wa de pieza=2)
  semilla.push(fila("wa", { pieza, categoria, boton: "visor", visitante: "v1", ip: "ip1" }));
  semilla.push(fila("wa", { pieza, categoria, boton: "visor", visitante: "v2", ip: "ip2" }));
  for (let i = 0; i < 3; i++)
    semilla.push(fila("wa", { boton: "cabecera", visitante: "v1", ip: "ip1" }));
  for (let i = 0; i < 10; i++) // social n=10, dispositivos=1
    semilla.push(fila("corazon", { visitante: "v1", ip: "ip1" }));
  for (let i = 1; i <= 6; i++)
    semilla.push(fila("scroll", { valor: "25", visitante: "v" + i, ip: "ip" + i }));
  for (let i = 1; i <= 6; i++) // término literal viejo: no debe salir
    semilla.push(fila("buscar", { valor: "termino-secreto", visitante: "v" + i, ip: "ip" + i }));
  const db = crearDbSqlite(semilla);
  const req = new Request("https://amelies-eventos.tienda-ul5r2q.workers.dev/resumen", {
    headers: { Origin: ORIGEN_OK },
  });
  const r = await worker.fetch(req, { DB: db }, {});
  if (r.status !== 200)
    return { fallos: ["/resumen da " + r.status + " con la D1 sembrada"], avisos: [], detalle: "" };
  const cuerpo = await r.json();
  const texto = JSON.stringify(cuerpo);
  if (texto.includes("termino-secreto")) fallos.push("/resumen publica el término buscado literal (#69)");
  if (texto.includes("390x844")) fallos.push("/resumen publica la resolución exacta de pantalla (#69)");
  const pequenas = [];
  const recorrer = (v, ruta) => {
    if (typeof v === "number") {
      if (v >= 1 && v < 5 && !/(^|\.)hora$/.test(ruta)) pequenas.push(ruta + "=" + v);
    } else if (Array.isArray(v)) v.forEach((x, i) => recorrer(x, ruta + "[" + i + "]"));
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) recorrer(x, ruta ? ruta + "." + k : k);
  };
  recorrer(cuerpo, "");
  if (pequenas.length)
    fallos.push("/resumen publica celdas/subceldas <5 exactas (#69): " + pequenas.slice(0, 12).join(", ") +
      (pequenas.length > 12 ? "… (" + pequenas.length + " en total)" : "") +
      "; deben suprimirse (null/omitir la fila) aunque la fila padre sea ≥5");
  return { fallos, avisos: [], detalle: "D1 sembrada: vistas=10 abiertas=1 wa pieza=2 social dispositivos=1; ningún número 1-4 debe salir" };
}

// P1: el SW pide las fotos cross-origin del Worker amelies-fotos; si lo
// hace en modo cors y el Worker no manda Access-Control-Allow-Origin, la
// primera carga de cada foto falla por CORS. Vale cualquiera de las dos
// vías: SW en no-cors (o fetch(ev.request), que conserva el no-cors del
// <img>) o ACAO en la respuesta de fotos del Worker.
async function checkSwCors() {
  const fallos = [];
  const fotos = existe("herramientas/workers/amelies-fotos.js") ? leer("herramientas/workers/amelies-fotos.js") : "";
  const fotosSinComentarios = fotos.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const workerMandaAcao = /Access-Control-Allow-Origin/.test(fotosSinComentarios);
  const manejadores = {};
  const llamadasFetch = [];
  const respuestaFoto = {
    ok: true, status: 200, type: "opaque",
    headers: new Headers({ "content-type": "image/jpeg" }),
    clone() { return this; },
  };
  const ctx = {
    console, URL, Headers, setTimeout, clearTimeout,
    location: { origin: ORIGEN_OK },
    caches: {
      match: async () => undefined,
      open: async () => ({ put: async () => {}, keys: async () => [], delete: async () => true, addAll: async () => {} }),
      keys: async () => [], delete: async () => true,
    },
    fetch: async (entrada, opciones) => { llamadasFetch.push([entrada, opciones]); return respuestaFoto; },
  };
  ctx.self = {
    addEventListener: (nombre, fn) => { manejadores[nombre] = fn; },
    location: { origin: ORIGEN_OK },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  vm.createContext(ctx);
  try { vm.runInContext(leer("sw.js"), ctx, { filename: "sw.js" }); }
  catch (e) { return { fallos: ["sw.js no ejecuta en el harness: " + e.message], avisos: [], detalle: "" }; }
  if (!manejadores.fetch) return { fallos: ["sw.js: sin manejador fetch"], avisos: [], detalle: "" };
  const peticion = {
    method: "GET", mode: "no-cors", // como la pide un <img> cross-origin
    url: "https://amelies-fotos.tienda-ul5r2q.workers.dev/foto?src=" +
      encodeURIComponent("https://amelies-handicrafts.pages.dev/logo.jpg") + "&w=400",
  };
  let respuesta = null;
  const ev = {
    request: peticion,
    respondWith(p) { respuesta = Promise.resolve(p); },
    waitUntil() {},
  };
  manejadores.fetch(ev);
  if (!respuesta)
    return { fallos: ["sw.js: no intercepta la foto cross-origin de amelies-fotos (se pierde la caché de fotos #79)"], avisos: [], detalle: "" };
  await respuesta.catch(() => null);
  await new Promise((res) => setTimeout(res, 10));
  if (!llamadasFetch.length)
    fallos.push("sw.js: intercepta la foto pero nunca la pide a la red sin copia guardada");
  const modos = llamadasFetch.map(([entrada, opciones]) =>
    entrada && typeof entrada === "object" ? (entrada.mode || "cors")
      : (opciones && opciones.mode) || "cors");
  const swNoCors = modos.length > 0 && modos.every((m) => m === "no-cors");
  if (!swNoCors && !workerMandaAcao)
    fallos.push("SW/CORS P1: sw.js pide la foto cross-origin en modo " + modos.join(",") +
      " y amelies-fotos no manda Access-Control-Allow-Origin: la primera carga de cada foto puede fallar por CORS. " +
      "Arreglo: mode:'no-cors' o fetch(ev.request) en el SW, o ACAO en el Worker de fotos");
  return {
    fallos, avisos: [],
    detalle: "fetch del SW en modo " + (modos.join(",") || "—") +
      "; amelies-fotos " + (workerMandaAcao ? "manda" : "no manda") + " Access-Control-Allow-Origin",
  };
}

// #102 P2: cabecera a 320px con @usuario largo. Se resuelve el CSS real
// que aplica a 320px (base + media queries, por especificidad y orden) y
// se estima el ancho de la primera fila: marca + cuenta (tope de ancho) +
// WhatsApp + lupa + huecos + relleno. Si no cabe en 320, la fila envuelve
// y la cabecera crece por encima del scroll-margin de las anclas.
function reglasCss(css) {
  const limpio = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const reglas = [];
  let orden = 0;
  const recorrer = (texto, media) => {
    let i = 0;
    while (i < texto.length) {
      const abre = texto.indexOf("{", i);
      if (abre === -1) break;
      const cabecera = texto.slice(i, abre).trim();
      let profundidad = 0, j = abre;
      for (; j < texto.length; j++) {
        if (texto[j] === "{") profundidad++;
        else if (texto[j] === "}" && --profundidad === 0) break;
      }
      const cuerpo = texto.slice(abre + 1, j);
      if (/^@media\b/.test(cabecera)) recorrer(cuerpo, cabecera);
      else if (cabecera && !cabecera.startsWith("@")) {
        const props = {};
        for (const p of cuerpo.matchAll(/([\w-]+)\s*:\s*([^;}]+)/g))
          props[p[1]] = p[2].trim().replace(/!important$/, "").trim();
        for (const sel of cabecera.split(",").map((s) => s.trim()).filter(Boolean))
          reglas.push({ sel, props, media, orden: orden++ });
      }
      i = j + 1;
    }
  };
  recorrer(limpio, null);
  return reglas;
}
function mediaAplica320(media) {
  if (!media) return true;
  if (/prefers-reduced-motion|prefers-color-scheme|print/.test(media)) return false;
  const max = /max-width\s*:\s*([\d.]+)px/.exec(media);
  const min = /min-width\s*:\s*([\d.]+)px/.exec(media);
  if (max && 320 > Number(max[1])) return false;
  if (min && 320 < Number(min[1])) return false;
  return true;
}
function estiloEfectivo(reglas, selectores) {
  const especificidad = (sel) =>
    (sel.match(/#/g) || []).length * 100 + (sel.match(/\./g) || []).length * 10;
  const aplicables = reglas
    .filter((r) => selectores.includes(r.sel) && mediaAplica320(r.media))
    .sort((a, b) => especificidad(a.sel) - especificidad(b.sel) || a.orden - b.orden);
  const estilo = {};
  for (const r of aplicables) Object.assign(estilo, r.props);
  return estilo;
}
const px = (v, defecto = 0) => {
  const m = /^(-?[\d.]+)px$/.exec(String(v || "").trim());
  return m ? Number(m[1]) : defecto;
};
function rellenoHorizontal(estilo) {
  if (estilo["padding-left"] || estilo["padding-right"])
    return px(estilo["padding-left"]) + px(estilo["padding-right"]);
  const partes = String(estilo.padding || "").trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return 0;
  if (partes.length === 1) return 2 * px(partes[0]);
  if (partes.length <= 3) return 2 * px(partes[1]);
  return px(partes[1]) + px(partes[3]);
}
function checkCabecera320() {
  const fallos = [];
  const reglas = reglasCss(leer("estilos.css"));
  const barra = estiloEfectivo(reglas, [".barra"]);
  const marcaSpan = estiloEfectivo(reglas, [".barra-marca span"]);
  const logo = estiloEfectivo(reglas, [".barra-logo"]);
  const cuenta = estiloEfectivo(reglas, [".btn-cuenta"]);
  const wa = estiloEfectivo(reglas, [".btn", ".btn-wa", ".btn-wa-chico", ".barra .btn-wa-chico", "#wa-cabecera"]);
  const lupa = estiloEfectivo(reglas, [".btn-lupa"]);
  const derecha = estiloEfectivo(reglas, [".barra-derecha"]);
  const enlaces = estiloEfectivo(reglas, [".barra-links"]);
  const anclas = estiloEfectivo(reglas, ["section", "main"]);
  const hueco = px(String(barra.gap || "").split(/\s+/).pop(), 0);
  const anchoLogo = px(logo.width, 40);
  const marcaVisible = marcaSpan.display !== "none";
  // @usuario largo: manda el tope de ancho; sin tope ni encogido, no cabe.
  const cuentaEncoge = (cuenta["min-width"] === "0" || cuenta["min-width"] === "0px") &&
    cuenta.flex !== "none" && !/^0\s+0/.test(cuenta.flex || "") &&
    cuenta["flex-shrink"] !== "0";
  let anchoCuenta;
  if (cuenta.display === "none") anchoCuenta = 0;
  else if (cuenta["max-width"] && px(cuenta["max-width"], Infinity) !== Infinity)
    anchoCuenta = Math.min(px(cuenta["max-width"]), cuentaEncoge ? 96 : Infinity);
  else if (cuentaEncoge) anchoCuenta = 96;
  else {
    anchoCuenta = 220;
    fallos.push("cabecera 320px: .btn-cuenta sin max-width ni encogido (min-width:0 + flex-shrink) a 320px: un @usuario largo empuja la fila y la cabecera envuelve (#102)");
  }
  const fuenteWa = px(wa["font-size"], 15);
  const anchoWa = wa.display === "none" ? 0
    : Math.round(8 * fuenteWa * 0.52) + rellenoHorizontal(wa) + 4; // «WhatsApp» + relleno + borde
  const anchoLupa = lupa.display === "none" ? 0 : px(lupa.width, 44);
  const huecoDerecha = derecha.display === "none" ? 0 : px(String(derecha.gap || "").split(/\s+/).pop(), 0);
  const piezas = [
    ["relleno", rellenoHorizontal(barra)],
    ["logo", anchoLogo],
    ["marca", marcaVisible ? 150 : 0],
    ["cuenta", anchoCuenta],
    ["whatsapp", anchoWa],
    ["lupa", anchoLupa],
    ["huecos", 2 * hueco + huecoDerecha],
  ];
  const total = piezas.reduce((s, [, n]) => s + n, 0);
  if (total > 320)
    fallos.push("cabecera 320px: la primera fila estima " + total + "px > 320 (" +
      piezas.filter(([, n]) => n > 0).map(([k, n]) => k + " " + n).join(" + ") +
      "); con @usuario largo envuelve y tapa las anclas (#102). Recortar cuenta/WhatsApp/rellenos a ≤480px o esconder un duplicado");
  // Alto estimado: fila 1 (44px) + fila de enlaces si va debajo + rellenos.
  const rellenoVertical = (() => {
    const partes = String(barra.padding || "").trim().split(/\s+/).filter(Boolean);
    return partes.length ? 2 * px(partes[0]) : 0;
  })();
  const filaEnlaces = enlaces.display === "none" ? 0 : 36;
  const alto = rellenoVertical + 44 + (filaEnlaces ? px(String(barra.gap || "").split(/\s+/)[0], 0) + filaEnlaces : 0);
  const margen = px(anclas["scroll-margin-top"], 0);
  if (total <= 320 && margen < alto)
    fallos.push("cabecera 320px: scroll-margin-top " + margen + "px < alto estimado de cabecera " + alto + "px: las anclas quedan bajo la barra (#102)");
  return {
    fallos, avisos: [],
    detalle: "fila 1 estimada " + total + "/320px (cuenta≤" + anchoCuenta + ", WA " + anchoWa +
      ", lupa " + anchoLupa + "); alto ~" + alto + "px, scroll-margin " + margen + "px",
  };
}

/* ---------- ejecutor ---------- */

const CHECKS = {
  sintaxis: checkSintaxis,
  json: checkJson,
  buscador: checkBuscador,
  xss: checkXss,
  generar: checkGenerar,
  enlaces: checkEnlaces,
  contraste: checkContraste,
  "pieza-panel": checkPiezaPanel,
  "sw-cors": checkSwCors,
  "telemetria-lote": checkTelemetriaLote,
  "resumen-celdas": checkResumenCeldas,
  "cabecera-320": checkCabecera320,
};

const args = process.argv.slice(2);
if (args.includes("--lista")) {
  console.log(Object.keys(CHECKS).join("\n"));
  process.exit(0);
}
let seleccion = Object.keys(CHECKS);
const iSolo = args.indexOf("--solo");
if (iSolo !== -1) {
  seleccion = (args[iSolo + 1] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const desconocidas = seleccion.filter((s) => !CHECKS[s]);
  if (desconocidas.length) {
    console.error("Comprobaciones desconocidas: " + desconocidas.join(", ") + " (usa --lista)");
    process.exit(2);
  }
}

let totalFallos = 0;
for (const nombre of seleccion) {
  let r;
  try { r = await CHECKS[nombre](); }
  catch (e) { r = { fallos: ["lanzó una excepción: " + e.message], avisos: [], detalle: "" }; }
  const ok = r.fallos.length === 0;
  totalFallos += r.fallos.length;
  console.log((ok ? "OK   " : "FALLO") + " " + nombre + (r.detalle ? " — " + r.detalle : ""));
  for (const f of r.fallos) console.log("      ✗ " + f);
  for (const a of r.avisos) console.log("      ⚠ " + a);
}
console.log(totalFallos === 0
  ? "\nPuerta de verificación: VERDE (" + seleccion.length + " comprobaciones)"
  : "\nPuerta de verificación: ROJA (" + totalFallos + " fallos en " + seleccion.length + " comprobaciones)");
process.exit(totalFallos === 0 ? 0 : 1);
