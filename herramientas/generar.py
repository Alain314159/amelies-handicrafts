#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Herramienta · Regenerar el catálogo del portafolio (datos.json)
==============================================================
Lee las imágenes de fotos/<carpeta-de-categoría>/ y las combina con los
metadatos opcionales de contenido.json para producir datos.json, el único
archivo que el sitio lee para montar toda la galería.

Además genera pieza/<pieza>.html : página por pieza con contenido real
(foto, descripción y enlaces al catálogo y a WhatsApp) y vista previa
(Open Graph) para compartir e indexar, y sitemap.xml con la portada,
/privacidad y todas las piezas. Las fotos
viven en Supabase Storage y el Worker amelies-fotos las entrega a
medida en AVIF/WebP, así que ya no se generan miniaturas.

Ejecución:
    python3 herramientas/generar.py                     → escribe datos.json en la raíz
    python3 herramientas/generar.py _sitio/datos.json   → escribe en la ruta indicada

Para AÑADIR una foto nueva: colocarla en fotos/<categoría>/ y correr
esta herramienta antes de subir (crea su página) y subirla al bucket catalogo de Supabase. Los
títulos y descripciones son OPCIONALES: si el archivo no figura en
contenido.json, el título se deduce del nombre del archivo.
"""
import html
import urllib.parse
import json
import os
import re
import sys

EXTENSIONES = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITIO = "https://amelies-handicrafts.pages.dev"


def titulo_desde_nombre(nombre_archivo):
    """Convierte 'mi-gatito-nuevo.jpg' → 'Mi gatito nuevo' (para fotos sin metadatos)."""
    base = os.path.splitext(os.path.basename(nombre_archivo))[0]
    base = base.replace("-", " ").replace("_", " ")
    base = re.sub(r"\s+", " ", base).strip()
    return base[:1].upper() + base[1:] if base else "Pieza del taller"


def cargar_contenido():
    ruta = os.path.join(RAIZ, "contenido.json")
    if not os.path.isfile(ruta):
        return {}
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)




def escanear_fotos(contenido):
    fotos_dir = os.path.join(RAIZ, "fotos")
    if not os.path.isdir(fotos_dir):
        print("ERROR: no existe la carpeta fotos/")
        sys.exit(1)

    metadatos = contenido.get("fotos", {})
    vistos = {}          # nombre de archivo → categoría (para detectar duplicados)
    slugs = {}           # slug → archivo (dos piezas no pueden compartir slug:
                         # compartirían página, comentarios y me gusta)
    categorias = {}

    for slug in sorted(os.listdir(fotos_dir)):
        carpeta = os.path.join(fotos_dir, slug)
        if not os.path.isdir(carpeta):
            continue
        piezas = []
        for nombre in sorted(os.listdir(carpeta)):
            if os.path.splitext(nombre)[1].lower() not in EXTENSIONES:
                continue
            if nombre in vistos and vistos[nombre] != slug:
                print("ERROR: nombre duplicado «%s» (en %s y en %s) — renómbralo." % (nombre, vistos[nombre], slug))
                sys.exit(1)
            vistos[nombre] = slug
            base = os.path.splitext(nombre)[0]
            if not re.fullmatch(r"[a-z0-9-]+", base):
                print("ERROR: «%s» no sirve como dirección de pieza: el nombre solo "
                      "puede llevar minúsculas, números y guiones (sin espacios, "
                      "mayúsculas ni eñes) — renómbralo, p. ej. «%s.jpg»."
                      % (nombre, re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-") or "pieza"))
                sys.exit(1)
            if base in slugs:
                print("ERROR: slug repetido «%s» (%s y fotos/%s/%s) — renombra uno: "
                      "compartirían página, comentarios y me gusta."
                      % (base, slugs[base], slug, nombre))
                sys.exit(1)
            slugs[base] = "fotos/%s/%s" % (slug, nombre)
            meta = metadatos.get(nombre, {})
            if meta.get("oculta"):
                continue
            piezas.append({
                "archivo": "fotos/%s/%s" % (slug, nombre),
                "slug": base,
                "titulo": meta.get("titulo") or titulo_desde_nombre(nombre),
                "descripcion": meta.get("descripcion", ""),
                "tamano": meta.get("tamano", ""),
                "video": meta.get("video", ""),
                "video_texto": meta.get("video_texto", ""),
                "galeria": meta.get("galeria", []),
                "orden": meta.get("orden", 900),
            })
        if piezas:
            piezas.sort(key=lambda p: (p["orden"], p["archivo"]))
            categorias[slug] = piezas

    if not categorias:
        print("ERROR: fotos/ está vacío (no hay imágenes en carpetas de categoría).")
        sys.exit(1)
    return categorias


PLANTILLA_PIEZA = """<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{titulo} · Amélie's Handicrafts 🧶</title>
<meta name="description" content="{descripcion}">
<meta property="og:title" content="{titulo} · Amélie's Handicrafts 🧶">
<meta property="og:description" content="{descripcion}">
<meta property="og:type" content="product">
<meta property="og:url" content="{url_pieza}">
<meta property="og:image" content="{url_foto}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="{url_pieza}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<script type="application/ld+json">{json_ld}</script>
<style>
  body{{font-family:system-ui,sans-serif;background:#fff8f3;color:#4a2c35;margin:0;padding:24px 18px;line-height:1.6}}
  main{{max-width:640px;margin:0 auto}}
  h1{{color:#c24e74;font-size:1.6rem;margin:.2em 0}}
  a{{color:#c24e74}}
  img.foto{{width:100%;height:auto;border-radius:16px;display:block}}
  .categoria{{color:#8a5a6b;margin:0}}
  .acciones a{{display:inline-block;margin:.4em .6em .4em 0;padding:.6em 1.1em;border-radius:999px;background:#c24e74;color:#fff;text-decoration:none;font-weight:600}}
  .acciones a.secundario{{background:#fff;color:#c24e74;border:2px solid #c24e74}}
  ul.relacionadas{{padding-left:1.2em}}
</style>
</head>
<body>
<main>
  <p><a href="/">← Amélie's Handicrafts · catálogo</a></p>
  <p class="categoria">{categoria}</p>
  <h1>{titulo}</h1>
  <img class="foto" src="{url_imagen}" alt="{titulo}, tejido a mano a crochet">
{gallery}
  <p>{descripcion}</p>
  <p>El precio se confirma por chat. La recogida es en el parque Calixto García, en Holguín, acordada por WhatsApp.</p>
  <p class="acciones">
    <a href="{url_whatsapp}">Preguntar el precio por WhatsApp</a>
    <a class="secundario" id="ver-catalogo" href="/?pieza={slug}">Ver esta pieza en el catálogo</a>
  </p>
{relacionadas}
</main>
<script>
  // conservar el origen (?utm_source=facebook y demás) al pasar al
  // catálogo, para saber de dónde vino la visita; sin redirección
  // automática: esta página es la de la pieza, con su contenido.
  if (window.location.search) {{
    var enlace = document.getElementById("ver-catalogo");
    enlace.href += "&" + window.location.search.slice(1);
  }}
</script>
</body>
</html>
"""


def generar_paginas_pieza(categorias, nombres, contacto):
    """Una página por pieza, con contenido real: es la dirección que se
    comparte y la que indexan los buscadores (sin refresh al catálogo)."""
    carpeta = os.path.join(RAIZ, "pieza")
    os.makedirs(carpeta, exist_ok=True)
    esperadas = set()
    base_whatsapp = (contacto or {}).get("WhatsApp", "")
    for slug_cat, piezas in categorias.items():
        nombre_cat = nombres.get(slug_cat, {}).get("nombre", slug_cat)
        for p in piezas:
            descripcion = p["descripcion"] or (
                "%s, tejido a mano. Pregunta el precio por WhatsApp y recoge en el parque Calixto García, en Holguín."
                % nombre_cat)
            if p.get("tamano"):
                descripcion = descripcion.rstrip(".") + ". Tamaño: " + p["tamano"] + "."
            url_pieza = "%s/pieza/%s" % (SITIO, p["slug"])
            url_imagen = "%s/%s" % (SITIO, p["archivo"])
            gallery = ""
            for ruta in p.get("galeria", []):
                gallery += ('  <img class="foto" loading="lazy" src="%s/%s" alt="%s, otra vista">\n'
                            % (SITIO, html.escape(ruta, quote=True),
                               html.escape(p["titulo"], quote=True)))
            otras = [q for q in piezas if q["slug"] != p["slug"]][:6]
            relacionadas = ""
            if otras:
                items = "\n".join(
                    '    <li><a href="/pieza/%s">%s</a></li>'
                    % (q["slug"], html.escape(q["titulo"])) for q in otras)
                relacionadas = ("  <h2>Más de %s</h2>\n  <ul class=\"relacionadas\">\n%s\n  </ul>"
                                % (html.escape(nombre_cat), items))
            mensaje = "Hola Amélie, me interesa *%s* (%s). ¿Me dices el precio?\n%s" % (
                p["titulo"], nombre_cat, url_pieza)
            url_whatsapp = (base_whatsapp + "?text=" + urllib.parse.quote(mensaje)
                            if base_whatsapp else "/?pieza=" + p["slug"])
            json_ld = json.dumps({
                "@context": "https://schema.org",
                "@type": "Product",
                "name": p["titulo"],
                "description": descripcion,
                "image": url_imagen,
                "category": nombre_cat,
                "url": url_pieza,
                "brand": {"@type": "Brand", "name": "Amélie's Handicrafts"},
            }, ensure_ascii=False).replace("</", "<\\/")
            pagina = PLANTILLA_PIEZA.format(
                titulo=html.escape(p["titulo"], quote=True),
                descripcion=html.escape(descripcion, quote=True),
                categoria=html.escape(nombre_cat),
                slug=p["slug"],
                url_pieza=url_pieza,
                url_imagen=html.escape(url_imagen, quote=True),
                url_whatsapp=html.escape(url_whatsapp, quote=True),
                gallery=gallery,
                relacionadas=relacionadas,
                json_ld=json_ld,
                url_foto="https://amelies-tarjetas.tienda-ul5r2q.workers.dev/tarjeta?nombre="
                + urllib.parse.quote(p["titulo"]) + "&foto="
                + urllib.parse.quote(url_imagen, safe=""),
            )
            nombre = p["slug"] + ".html"
            esperadas.add(nombre)
            with open(os.path.join(carpeta, nombre), "w", encoding="utf-8") as f:
                f.write(pagina)
    # borrar páginas de piezas que ya no existen
    for nombre in os.listdir(carpeta):
        if nombre.endswith(".html") and nombre not in esperadas:
            os.remove(os.path.join(carpeta, nombre))
    return len(esperadas)


def generar_sitemap(categorias):
    """sitemap.xml con la portada, /privacidad y cada /pieza/<slug>.
    Sin lastmod: así la salida es determinista y CI puede comprobar
    que el sitemap del repo está al día comparando el generado."""
    lineas = ['<?xml version="1.0" encoding="UTF-8"?>',
              '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    urls = [("/", "weekly", "1.0"), ("/privacidad", "monthly", "0.3")]
    for piezas in categorias.values():
        for p in piezas:
            urls.append(("/pieza/" + p["slug"], "monthly", "0.8"))
    for ruta, frecuencia, prioridad in urls:
        lineas += ["  <url>",
                   "    <loc>%s%s</loc>" % (SITIO, ruta),
                   "    <changefreq>%s</changefreq>" % frecuencia,
                   "    <priority>%s</priority>" % prioridad,
                   "  </url>"]
    lineas.append("</urlset>")
    with open(os.path.join(RAIZ, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write("\n".join(lineas) + "\n")
    return len(urls)


def validar_referencias(contenido, categorias):
    """Falla nombrando la referencia rota, antes de escribir nada:
    galería que no existe o que no está oculta (saldría duplicada en
    la rejilla), y destacados/novedades que no son piezas visibles."""
    metadatos = contenido.get("fotos", {})
    visibles = {os.path.basename(p["archivo"])
                for piezas in categorias.values() for p in piezas}
    errores = []
    for nombre, meta in metadatos.items():
        video = (meta.get("video") or "").strip()
        if video:
            partes = urllib.parse.urlparse(video)
            if (partes.scheme != "https" or not partes.hostname
                    or partes.username or partes.password):
                errores.append("video de «%s»: solo se acepta una URL "
                               "https:// con servidor y sin credenciales "
                               "(nada de javascript: ni http:), no «%s»"
                               % (nombre, video))
    for piezas in categorias.values():
        for p in piezas:
            for ruta in p.get("galeria", []):
                nombre = os.path.basename(ruta)
                if not ruta.startswith("fotos/") or ".." in ruta.split("/"):
                    errores.append("galería de «%s»: %s debe ser una ruta "
                                   "dentro de fotos/" % (p["slug"], ruta))
                elif not os.path.isfile(os.path.join(RAIZ, ruta)):
                    errores.append("galería de «%s»: no existe %s" % (p["slug"], ruta))
                elif not metadatos.get(nombre, {}).get("oculta"):
                    errores.append("galería de «%s»: %s debe llevar \"oculta\": true "
                                   "en contenido.json o saldrá también en la rejilla"
                                   % (p["slug"], ruta))
    for clave in ("destacados", "novedades"):
        for nombre in contenido.get(clave, []):
            if nombre not in visibles:
                errores.append("%s: «%s» no es una pieza visible (no existe o "
                               "está oculta); quítala de %s o hazla visible"
                               % (clave, nombre, clave))
    if errores:
        for e in errores:
            print("ERROR: " + e)
        sys.exit(1)


def validar_contacto(contacto):
    """Los enlaces de contacto salen tal cual en datos.json y en el
    botón de WhatsApp de cada página de pieza: un javascript:, un
    wa.me sin número o un Instagram de otro servidor se publicarían
    sin que nadie lo notara. WhatsApp es obligatorio; el resto, si
    viene, debe tener la forma exacta de su servicio."""
    reglas = {
        "WhatsApp": (r"https://wa\.me/\d{7,15}",
                     "https://wa.me/<número con código de país, solo dígitos>"),
        "Grupo": (r"https://chat\.whatsapp\.com/[A-Za-z0-9]+",
                  "https://chat.whatsapp.com/<código del grupo>"),
        "Instagram": (r"https://www\.instagram\.com/[A-Za-z0-9._]+/?",
                      "https://www.instagram.com/<usuario>/"),
        "Correo": (r"[^@\s]+@[^@\s]+\.[^@\s]+", "nombre@dominio"),
    }
    errores = []
    if not isinstance(contacto, dict):
        print("ERROR: contacto debe ser un objeto en contenido.json")
        sys.exit(1)
    for clave, (patron, forma) in reglas.items():
        valor = (contacto.get(clave) or "").strip()
        if not valor:
            if clave == "WhatsApp":
                errores.append("contacto.WhatsApp falta: es el enlace de "
                               "pedido de todo el catálogo (%s)" % forma)
            continue
        if not re.fullmatch(patron, valor):
            errores.append("contacto.%s: «%s» no tiene la forma %s"
                           % (clave, valor, forma))
    if errores:
        for e in errores:
            print("ERROR: " + e)
        sys.exit(1)


def main():
    contenido = cargar_contenido()
    validar_contacto(contenido.get("contacto", {}))
    nombres = contenido.get("categorias", {})
    orden_cat = contenido.get("orden_categorias", {})

    categorias_encontradas = escanear_fotos(contenido)
    validar_referencias(contenido, categorias_encontradas)
    paginas = generar_paginas_pieza(categorias_encontradas, nombres,
                                    contenido.get("contacto", {}))
    urls_sitemap = generar_sitemap(categorias_encontradas)

    lista = []
    for slug, piezas in categorias_encontradas.items():
        info = nombres.get(slug, {})
        lista.append({
            "slug": slug,
            "nombre": info.get("nombre", slug.replace("-", " ").capitalize()),
            "subtitulo": info.get("subtitulo", ""),
            "dato": info.get("dato", ""),
            "nota": info.get("nota", ""),
            "orden": orden_cat.get(slug, 900),
            "fotos": piezas,
        })
    lista.sort(key=lambda c: (c["orden"], c["nombre"]))

    total = sum(len(c["fotos"]) for c in lista)
    datos = {
        "total": total,
        "contacto": contenido.get("contacto", {}),
        "destacados": contenido.get("destacados", []),
        "novedades": contenido.get("novedades", []),
        "categorias": lista,
    }

    ruta_salida = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(RAIZ, "datos.json")
    os.makedirs(os.path.dirname(ruta_salida) or RAIZ, exist_ok=True)
    with open(ruta_salida, "w", encoding="utf-8") as f:
        json.dump(datos, f, ensure_ascii=False, indent=2)

    print("OK → %s" % ruta_salida)
    for c in lista:
        print("  · %-12s %-14s %2d fotos" % (c["slug"], c["nombre"], len(c["fotos"])))
    print("Total: %d fotos en %d categorías · %d páginas de pieza · sitemap con %d URL"
          % (total, len(lista), paginas, urls_sitemap))


if __name__ == "__main__":
    main()
