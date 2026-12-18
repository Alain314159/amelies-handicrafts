# Verificación antes de desplegar (puerta #91)

Una sola orden, sin dependencias (Node ≥ 18 y python3):

```bash
node herramientas/verificar/verificar.mjs
```

Sale con código **1** si algo falla, así que sirve tal cual como paso previo
en CI: si está roja, no se despliega. Opciones: `--lista` y
`--solo buscador,xss` (nombres separados por comas).

## Qué comprueba

| Nombre | Qué hace | Hallazgo |
|---|---|---|
| `sintaxis` | `node --check` de `app.js`, `sw.js` y `herramientas/workers/*.js`, más parseo de cada script en línea único de los HTML (raíz y `pieza/`). | #91 |
| `json` | `datos.json` y `contenido.json` parsean; `total` coincide con las fotos; slugs y archivos sin duplicados; bloques `ld+json` válidos. | #91 |
| `buscador` | Extrae el buscador real de `app.js` (`SINONIMOS` … `fotoVisible`) y lo corre sobre `datos.json` con la lista que daba 0 en la auditoría: champiñón, muñecos, carteras, abeja, tortuga, pez (≥1), gatos y hongos (≥2), más controles (aretes, pollitos ≥1; una palabra inventada = 0). | #53 |
| `xss` | Extrae el escape real de Estadísticas en `panel.html` (`texto()`, o `escapar()` si se renombra) junto a `tabla()`/`barras()` y les pasa un payload `<img onerror>`: debe pintarse literal (`&lt;…`), con comillas y `&` escapados. | #1 |
| `generar` | Corre `herramientas/generar.py` en seco sobre una copia temporal (solo nombres de `fotos/`, no toca el repo) y exige que lo generado coincida con `datos.json` y `pieza/` del repo. Detecta foto o contenido subido sin regenerar. | #91 |
| `enlaces` | Enlaces internos `href`/`src`, anclas `#id`, meta refresh de `pieza/`, rutas de foto y página de cada pieza en `datos.json`, URLs del `sitemap.xml`, y que no reaparezca la frase «pieza única». | #91 |
| `contraste` | Calcula el contraste WCAG desde `estilos.css` (variables de `:root` y reglas reales `.btn-wa`/`.btn-grupo` con su `:hover`, `--rosa-fuerte` sobre `--rosa-suave`, `--texto` sobre `--crema`) y exige ≥ 4,5:1 (AA texto normal). `--muted` solo avisa. | #98 |
| `pieza-panel` | Ejecuta el arranque real de `app.js` (el `fetch(datos.json)`…catch tal cual, con `cargarProductosPanel`/`aplanar`/`resolverPieza` extraídas y Supabase simulado; solo se sustituye el DOM): `?pieza=<slug del panel>` abre esa pieza con su índice ya fusionado y sin duplicados, la local abre sin esperar al panel y no se reabre, un slug desconocido avisa «ya no está» y limpia `?pieza=`, si la dirección cambió en vuelo manda la actual, y un fallo de red del panel no anuncia pieza borrada ni limpia la URL. | P1 ronda 1, #41 |
| `sw-cors` | Ejecuta `sw.js` en un harness y despacha la petición de una foto cross-origin de `amelies-fotos`: debe pedirla en `no-cors` (o con `fetch(ev.request)`) o el Worker de fotos debe mandar `Access-Control-Allow-Origin`. Sin una de las dos vías, la primera carga de cada foto falla por CORS. | P1 ronda 1, #79 |
| `telemetria-lote` | Ejecuta el Worker real `amelies-eventos.js` con D1 respaldado por SQLite: un evento suelto válido entra; el lote `{"eventos":[…20]}` que agrupa `app.js` entra entero sin 400/413; en un lote mixto lo inventado no se guarda (lista blanca). Avisa si un lote de 60 se acepta sin tope. | #77/#85, #6 |
| `resumen-celdas` | Siembra una D1 real (vistas=10, abiertas=1, wa de pieza=2, social con 1 dispositivo…) y exige que `/resumen` no publique ningún número de 1 a 4 —ni celdas ni subceldas de filas grandes, embudo incluido—, ni el término buscado literal ni la resolución exacta. La hora va en tramos de 6 y es la única excepción. | #69 |
| `cabecera-320` | Resuelve el CSS real que aplica a 320px (base + media queries, especificidad y orden) y estima la primera fila de la cabecera con `@usuario` largo: marca + cuenta (tope de ancho) + WhatsApp + lupa + huecos + rellenos debe caber en 320px, y el `scroll-margin-top` debe cubrir el alto estimado con la fila de enlaces. | #102 |

Los avisos (⚠) no hacen fallar la puerta; los fallos (✗) sí.

## Cómo está hecho (y por qué)

- **Se prueba el código real, no una copia.** El buscador, el escape y el
  arranque `?pieza=` (pieza del panel) se extraen del archivo y se ejecutan
  en una `vm` de Node; el Worker de
  eventos se ejecuta entero con su D1 respaldado por SQLite real
  (python3), así que también se prueban sus consultas SQL tal cual, y el
  service worker se despacha en un harness que captura cómo pide las
  fotos. Si otra zona arregla `app.js`, `sw.js` o un Worker, esta puerta
  lo refleja sin tocarla; si alguien rompe el arreglo, vuelve a ponerse
  roja.
- **Generar en seco no muta el repo**: trabaja en un directorio temporal y
  lo borra al terminar. Si `contenido.json` o `fotos/` cambiaron y no se
  regeneró, falla a propósito: hay que correr
  `python3 herramientas/generar.py` y subir el resultado junto al cambio.
- Sin red y sin cuentas: no llama a Supabase ni a los Workers. El smoke
  post-despliegue contra el sitio vivo es otra cosa (ver abajo).

## Enganchada en CI

`publicar.yml` ya la ejecuta como trabajo `verificar` previo al
despliegue (`needs: verificar`): si la puerta está roja, no se publica.
El paso es, tal cual:

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 20
- name: Puerta de verificación
  run: node herramientas/verificar/verificar.mjs
```

Queda fuera de esta puerta, para quien lleve despliegue/Workers (#89/#90/#92):
smoke post-despliegue de `/`, `datos.json`, una `/pieza/<slug>`,
`/robots.txt`, `/sitemap.xml` y el Worker de fotos, y el despliegue
versionado de los Workers.
