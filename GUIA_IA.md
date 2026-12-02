# GUIA PARA IA · Mantener el portafolio web de «Amélie's Handicrafts 🧶»

> **Para quién es esto:** cualquier asistente de inteligencia artificial (o persona)
> que reciba este repositorio y la petición «añade esta foto al portafolio».
> Con leer esta guía basta — **no hace falta tocar ni una línea de código.**

---

## 0. Bitácora de renovación · 2026-12-02

El **2 de diciembre de 2026** el sitio se reconstruyó desde cero:

- **87 fotos nuevas desde Drive** (carpeta «Amelies Handicrafts - fotos nuevas»):
  9 amigurumis, 7 ramos, 12 aretes, 51 llaveros, 3 gorros, 1 bolso, 1 patucos,
  3 accesorios. Las 50 fotos viejas del repo se descartaron por orden de Alain.
- **Fotos verificadas una por una con visión** antes de publicar. Correcciones
  aplicadas: «aretes azui» → azul, «llavero diglet» → patito de hule (la foto
  es un patito, no un Diglett), «scronchies» → scrunchies (coleteros).
  Piezas nuevas que llegaron: Ronaldo, Pochita, Jiji, Totoro, capibaras
  (varios disfraces), cerezas, medusas, ranas, hongos de Mario, donas,
  galleticas, ballenas fresa, dinosaurios y ojos turcos.
- **Fotos comprimidas** al subirlas: máximo 1080 px de lado, calidad 82.
  El total pasó de 17,5 MB a 7,5 MB; la más pesada quedó en 182 KB
  (antes había archivos de 1,3–1,7 MB).
- **Diseño nuevo con la paleta del logo** (rosa y crema, `logo.jpg`):
  hero con propuesta y botón de WhatsApp, beneficios, cómo pedir en 3 pasos,
  catálogo con filtros por categoría y buscador, sección del grupo de
  novedades, preguntas frecuentes y cierre con contacto.
- **Venta por WhatsApp:** wa.me/5356819009 (+53 56819009). Cada pieza trae su
  botón y el chat se abre con el nombre de la pieza ya escrito. Precio por
  chat, sin precios publicados. Entrega solo recogida en el parque Calixto García.
- **Grupo de novedades:** https://chat.whatsapp.com/GiD11HcFpFyBJW4l9Yh9xc —
  botón en el sitio para unirse.
- El sistema de mantenimiento NO cambió: fotos en `fotos/`, metadatos en
  `contenido.json`, `datos.json` generado por `herramientas/generar.py`.

## 0b. Bitácora anterior · 2026-11-20

El **20 de noviembre de 2026** el catálogo fue renovado por completo:

- Se **eliminaron las 37 fotos antiguas** (recortes que quedaron mal) de todas
  las categorías.
- Amélie ahora entrega las fotos **ya finalizadas**: son láminas ilustradas
  (collages con la pieza al centro y ambientación a juego con su color).
  **Se suben tal cual, sin recortar nada.**
- **Primera tanda recibida: ARETES** (10 láminas).
- **Tanda 2 (misma fecha):** 10 piezas más y se estrenaron dos categorías
  nuevas: `gorros` (fresa para bebé, mandarina para gato, pescador para perro)
  y `bolsos` (bolso naranja con rosa roja). También se sumaron 2 aretes
  (bosque, lila), el amigurumi My Melody, el girasol del taller y 2 llaveros
  (ramilletes, Haunter). **Estado actual: 20 piezas en 6 categorías.**
- **Tanda 3 (misma fecha):** 10 piezas más y se estrenaron dos categorías
  nuevas: `patucos` (zapatitos de bebé) y `accesorios` (bandiña verde menta).
  También se sumaron 3 amigurumis (Chococat, bichito verde, ratoncitos) y
  5 llaveros/colgantes (cruasán con campanilla, mini ramo de campánulas,
  Tata de BT21, ajolote con dragón y limones colgantes).
  **Estado actual: 30 piezas en 8 categorías.**
- **Tanda 4 (misma fecha):** llegó una tanda de 12 imágenes, de las cuales 2
  resultaron **duplicados** de fotos ya publicadas (una era el bichito verde y
  otra los limones colgantes) y se descartaron. Se añadieron 10 piezas: 9
  llaveros (abejita, Caballero de Hollow Knight, Calcifer, vochito,
  Demogorgon, dientecito, patito de hule —el archivo llegó como «diglet» pero
  la visión confirmó que es un patito—, dona, flor y corazón) y el amigurumi
  Kodama de Mononoke. Además se corrigió la descripción del ajolote: el blanco
  representa a Furia Ligera, la novia de Chimuelo.
  **Estado actual: 40 piezas en 8 categorías.**
- **Tanda 5 (misma fecha):** 10 llaveros nuevos más: gatito dormilón, mora
  azul, pareja de pollitos, perrito, pececito, pingüinito, rosa roja (como
  colgante de bolso), Snitch dorada, Spider-Man y tortuguita.
  **Estado actual: 50 piezas en 8 categorías.**
- Las 6 carpetas ya tienen fotos; las próximas tandas solo AÑADEN archivos a
  las carpetas existentes (o crean categorías nuevas si llega algo distinto).

### Protocolo para tandas futuras (importante para la IA)

1. Amélie manda las imágenes con un **nombre descriptivo que es solo una
   guía** — puede tener errores o faltas de ortografía (p. ej. mandó
   «aretes azui» y la imagen era azul). **Antes de publicar, verificar cada
   imagen con análisis de visión** para confirmar qué producto es y su color
   exacto.
2. Renombrar a un slug limpio y corregido: minúsculas, guiones, sin
   acentos (`aretes-azul.jpg`, no «aretes azui.jpg»).
3. Copiar a `fotos/<categoría>/`, escribir su entrada en `contenido.json`
   (título + descripción basada en lo verificado) y subir el cambio.
4. Publicar y verificar. Nada de recortes: la lámina se sube íntegra.

## 1. Qué es este sitio

- **Marca:** Amélie's Handicrafts 🧶 — taller de crochet hecho a mano.
- **Alojamiento:** GitHub Pages, gratuito. La dirección es del tipo
  `https://<usuario>.github.io/amelies-handicrafts/`.
- **Publicación:** automática. Cada vez que se sube un cambio a la rama `main`,
  el flujo `.github/workflows/publicar.yml` regenera el catálogo y vuelve a
  publicar el sitio (1–2 minutos).
- **Filosofía:** las fotos viven en carpetas por categoría y el catálogo
  (`datos.json`) se genera solo. **Añadir contenido = añadir archivos; jamás
  editar código.**

## 2. Mapa del repositorio

```
index.html        ← estructura del sitio        (NO EDITAR salvo petición expresa)
estilos.css       ← diseño y colores             (NO EDITAR salvo petición expresa)
app.js            ← motor que monta la galería  (NO EDITAR salvo petición expresa)
logo.jpg          ← logo del taller (foto, circular, fondo rosa) (NO EDITAR)
favicon.svg       ← ícono de pestaña, ovillo rosa      (NO EDITAR)
contenido.json    ← ✏️ TÍTULOS, DESCRIPCIONES Y CONTACTO (se puede editar)
fotos/            ← 📷 LAS FOTOS, en carpetas por categoría (aquí se añade)
  ├─ amigurumis/
  ├─ ramos/
  ├─ aretes/
  ├─ llaveros/
  ├─ gorros/          (bebé, gatos y perros)
  ├─ bolsos/
  ├─ patucos/         (zapatitos de bebé)
  └─ accesorios/      (bandiñas, pañuelos, diademas…)
datos.json        ← generado automáticamente por herramientas/generar.py (NO EDITAR)
herramientas/generar.py   ← regenera datos.json (NO EDITAR)
.github/workflows/publicar.yml  ← publicación automática (NO EDITAR)
GUIA_IA.md        ← esta guía
README.md         ← resumen para humanos
```

## 3. AÑADIR UNA FOTO NUEVA (caso normal)

**Paso 1.** Copiar la imagen a la carpeta de su categoría:

- Muñeco relleno → `fotos/amigurumis/`
- Ramo o flor → `fotos/ramos/`
- Pendiente/arete → `fotos/aretes/`
- Colgante de llaves → `fotos/llaveros/`
- Gorro/sombrero (bebé o mascota) → `fotos/gorros/`
- Bolso/bolsa → `fotos/bolsos/`
- Zapatito de bebé → `fotos/patucos/`
- Bandiña, pañuelo o diadema → `fotos/accesorios/`
- Categoría nueva → crear carpeta `fotos/<nombre-nuevo>/` (minusculas, sin
  acentos ni espacios; usa guiones: `bolsos`, `patucos`…). El sitio la
  mostrará automáticamente.

**Paso 2.** Subir el cambio (commit en `main`).

**Paso 3.** Nada más. El flujo de trabajo regenera el catálogo y publica.
La foto aparece en la galería con:
- **Título** = su nombre de archivo convertido: `mi-gatito.jpg` → «Mi gatito».
  (Usa nombres de archivo limpios y sin acentos.)
- **Descripción** = vacía hasta que alguien la escriba (opcional, ver §4).

**Reglas de oro para los archivos de foto:**
- Formatos admitidos: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`.
- Nombres en minúsculas, sin espacios ni acentos, con guiones
  (`ramo-girasoles.jpg`, NO `Ramo Girasoles (2).JPG`).
- Un nombre de archivo no puede repetirse entre carpetas (el generador avisa
  si pasa). Renombra en caso de duda: `ramo-2.jpg`, `ramo-3.jpg`…
- Orientación: la rejilla recorta al formato 4:5 con `object-fit: cover`;
  se ven bien tanto verticales como cuadradas.

## 4. OPCIONAL · Poner título y descripción bonitos

Editar **`contenido.json`** (solo texto; jamás el HTML/CSS/JS). En la sección
`"fotos"` añadir, usando como clave el **nombre exacto del archivo**:

```json
"mi-gatito.jpg": {
  "titulo": "Gatito dormilón",
  "descripcion": "Michi de lana gris con patitas rosadas, listo para adoptarse.",
  "orden": 19
}
```

- `titulo` (texto): nombre con el que se muestra.
- `descripcion` (texto): 1–2 frases para el visor ampliado.
- `orden` (número): posición dentro de su categoría (opcional; si falta, la
  foto va al final).

También en `contenido.json`:
- `"contacto"` → `"WhatsApp"` es el enlace wa.me y `"Grupo"` el enlace del
  grupo de novedades; `"Instagram"` y `"Correo"` están vacíos y no se muestran.
  La entrega (parque Calixto García) y el precio por chat viven en el texto del
  sitio (`index.html`), no en `contenido.json`.
- `"orden_categorias"` → número de orden de cada sección en la galería.
- `"categorias"` → nombre visible, subtítulo, dato y nota de cada categoría
  (útil al estrenar una carpeta nueva).
- `"destacados"` → hasta 3 nombres de archivo que salen en la portada.

## 5. Crear una CATEGORÍA nueva

1. Crear la carpeta `fotos/<nuevo>/` y poner dentro su primera foto.
2. (Opcional, recomendado) añadir en `contenido.json`:
   - en `"categorias"`: `"<nuevo>": {"nombre": "Nombre bonito", "subtitulo": "...", "dato": "...", "nota": "..."}`
   - en `"orden_categorias"`: su posición (5, 6…).
3. Subir. La sección aparece sola en la navegación y la galería.

## 6. Despliegue y verificación

- Al subir a `main`, GitHub Actions ejecuta `publicar.yml`: copia el sitio a
  `_sitio/`, ejecuta `herramientas/generar.py _sitio/datos.json` (escanea
  `fotos/`, aplica `contenido.json`) y despliega.
- Ver estado: pestaña **Actions** del repositorio. Verde = publicado.
- Si algo falla: revisar que la foto esté dentro de una carpeta de categoría
  y que `contenido.json` siga siendo JSON válido (comas, llaves, comillas).
- Se puede forzar una re-publicación manual: **Actions → Publicar portafolio →
  Run workflow**.

## 7. Estética (por si se pide un cambio de diseño)

Paleta y tipografías (desde el rediseño 2026-12-02, sacadas del logo
`logo.jpg`): rosa `#d96a8b`, rosa fuerte `#c24e74`, rosa claro `#f6c9d4`,
rosa suave `#fdeef3`, crema `#fff8f3`, texto `#4a2b33`; tipografías
**Great Vibes** (titulares, como la letra del logo) y **Nunito** (texto).
El logo es `logo.jpg` (circular, fondo rosa) y el favicon `favicon.svg`.
Cualquier cambio de estilo debe respetar esta identidad visual y editarse
solo en `estilos.css`.

## 8. Lo que NO se debe hacer

- ❌ No editar `index.html`, `estilos.css`, `app.js`, `herramientas/generar.py`
  ni `.github/workflows/*` para añadir fotos (no hace falta y rompe el flujo).
- ❌ No editar `datos.json` a mano: se regenera solo.
- ❌ No subir fotos sueltas en la raíz ni dentro de `herramientas/`: solo en
  `fotos/<categoría>/`.
- ❌ No usar acentos/espacios en nombres de archivo.
- ❌ No poner comas finales en `contenido.json` (rompe el JSON).

## 9. Resumen en una línea

**Nueva foto = arrastrar el .jpg a `fotos/<categoría>/` y subir el cambio;
título/descripción bonitos = opcional en `contenido.json`. Nada más.**
