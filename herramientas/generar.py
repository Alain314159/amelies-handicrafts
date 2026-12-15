#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Herramienta · Regenerar el catálogo del portafolio (datos.json)
==============================================================
Lee las imágenes de fotos/<carpeta-de-categoría>/ y las combina con los
metadatos opcionales de contenido.json para producir datos.json, el único
archivo que el sitio lee para montar toda la galería.

Además genera, para que el catálogo pese poco y cada pieza tenga su
enlace propio para compartir (Facebook, WhatsApp):
  - fotos-mini/<categoría>/<pieza>.webp : miniatura ligera de cada foto
    (la rejilla usa la miniatura; la foto grande solo se carga al abrirla).
    Necesita Pillow; sin Pillow se conservan las miniaturas ya creadas.
  - pieza/<pieza>.html : página por pieza con vista previa (Open Graph)
    que lleva al catálogo con esa pieza abierta.

Ejecución:
    python3 herramientas/generar.py                     → escribe datos.json en la raíz
    python3 herramientas/generar.py _sitio/datos.json   → escribe en la ruta indicada

Para AÑADIR una foto nueva: colocarla en fotos/<categoría>/ y correr
esta herramienta antes de subir (crea su miniatura y su página). Los
títulos y descripciones son OPCIONALES: si el archivo no figura en
contenido.json, el título se deduce del nombre del archivo.
"""
import html
import json
import os
import re
import sys

EXTENSIONES = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITIO = "https://amelies-handicrafts.pages.dev"
ANCHO_MINI = 480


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


def crear_miniatura(origen, destino):
    """Miniatura WebP ligera. Devuelve True si la creó o ya estaba al día."""
    if os.path.isfile(destino) and os.path.getmtime(destino) >= os.path.getmtime(origen):
        return True
    try:
        from PIL import Image
    except ImportError:
        return os.path.isfile(destino)
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    with Image.open(origen) as im:
        im = im.convert("RGB")
        if im.width > ANCHO_MINI:
            alto = round(im.height * ANCHO_MINI / im.width)
            im = im.resize((ANCHO_MINI, alto), Image.LANCZOS)
        im.save(destino, "WEBP", quality=72, method=6)
    return True


def escanear_fotos(contenido):
    fotos_dir = os.path.join(RAIZ, "fotos")
    if not os.path.isdir(fotos_dir):
        print("ERROR: no existe la carpeta fotos/")
        sys.exit(1)

    metadatos = contenido.get("fotos", {})
    vistos = {}          # nombre de archivo → categoría (para detectar duplicados)
    categorias = {}
    minis_creadas = 0
    minis_faltantes = []

    for slug in sorted(os.listdir(fotos_dir)):
        carpeta = os.path.join(fotos_dir, slug)
        if not os.path.isdir(carpeta):
            continue
        piezas = []
        for nombre in sorted(os.listdir(carpeta)):
            if os.path.splitext(nombre)[1].lower() not in EXTENSIONES:
                continue
            if nombre in vistos and vistos[nombre] != slug:
                print("AVISO: nombre duplicado «%s» (en %s y en %s) — renómbralo." % (nombre, vistos[nombre], slug))
            vistos[nombre] = slug
            meta = metadatos.get(nombre, {})
            base = os.path.splitext(nombre)[0]
            mini_rel = "fotos-mini/%s/%s.webp" % (slug, base)
            if crear_miniatura(os.path.join(carpeta, nombre), os.path.join(RAIZ, mini_rel)):
                minis_creadas += 1
            else:
                minis_faltantes.append(mini_rel)
                mini_rel = "fotos/%s/%s" % (slug, nombre)
            piezas.append({
                "archivo": "fotos/%s/%s" % (slug, nombre),
                "mini": mini_rel,
                "slug": base,
                "titulo": meta.get("titulo") or titulo_desde_nombre(nombre),
                "descripcion": meta.get("descripcion", ""),
                "tamano": meta.get("tamano", ""),
                "orden": meta.get("orden", 900),
            })
        if piezas:
            piezas.sort(key=lambda p: (p["orden"], p["archivo"]))
            categorias[slug] = piezas

    if not categorias:
        print("ERROR: fotos/ está vacío (no hay imágenes en carpetas de categoría).")
        sys.exit(1)
    if minis_faltantes:
        print("AVISO: sin miniatura (falta Pillow) para %d fotos; se usa la foto completa." % len(minis_faltantes))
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
<meta http-equiv="refresh" content="0; url=/?pieza={slug}">
<style>body{{font-family:system-ui,sans-serif;text-align:center;padding:3rem 1rem;color:#5b3a46}} a{{color:#c24e74}}</style>
</head>
<body>
<p>{titulo} · Amélie's Handicrafts</p>
<p><a href="/?pieza={slug}">Ver esta pieza en el catálogo</a></p>
<script>
  // llevar al catálogo con la pieza abierta, conservando el origen
  // (?utm_source=facebook y demás) para saber de dónde vino la visita
  var extra = window.location.search ? "&" + window.location.search.slice(1) : "";
  window.location.replace("/?pieza={slug}" + extra);
</script>
</body>
</html>
"""


def generar_paginas_pieza(categorias, nombres):
    """Una página por pieza con vista previa para compartir el enlace."""
    carpeta = os.path.join(RAIZ, "pieza")
    os.makedirs(carpeta, exist_ok=True)
    esperadas = set()
    for slug_cat, piezas in categorias.items():
        nombre_cat = nombres.get(slug_cat, {}).get("nombre", slug_cat)
        for p in piezas:
            descripcion = p["descripcion"] or (
                "%s, tejido a mano. Pregunta el precio por WhatsApp y recoge en el parque Calixto García, en Holguín."
                % nombre_cat)
            if p.get("tamano"):
                descripcion = descripcion.rstrip(".") + ". Tamaño: " + p["tamano"] + "."
            pagina = PLANTILLA_PIEZA.format(
                titulo=html.escape(p["titulo"], quote=True),
                descripcion=html.escape(descripcion, quote=True),
                slug=p["slug"],
                url_pieza="%s/pieza/%s" % (SITIO, p["slug"]),
                url_foto="%s/%s" % (SITIO, p["archivo"]),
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


def main():
    contenido = cargar_contenido()
    nombres = contenido.get("categorias", {})
    orden_cat = contenido.get("orden_categorias", {})

    categorias_encontradas = escanear_fotos(contenido)
    paginas = generar_paginas_pieza(categorias_encontradas, nombres)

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
    print("Total: %d fotos en %d categorías · %d páginas de pieza" % (total, len(lista), paginas))


if __name__ == "__main__":
    main()
