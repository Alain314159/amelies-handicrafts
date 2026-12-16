# Plan a futuro de la web de Amélie's Handicrafts

Rama `futuro`: ir haciendo poco a poco, sin tocar lo que ya funciona en `main`.
Cada fase se prueba aquí y solo pasa a producción cuando esté verificada.

## Lo que usamos hoy

- **Sitio**: HTML, CSS y JavaScript sin frameworks, en Cloudflare Pages.
  Catálogo en `contenido.json`/`datos.json`, fotos WebP con miniaturas,
  service worker para funcionar sin conexión.
- **Cuentas y datos**: Supabase (Postgres con RLS, Auth solo con Google,
  Storage para fotos del panel). Proyecto «General», plan gratis con
  keepalive diario en GitHub Actions.
- **Telemetría**: Worker de Cloudflare + D1 (eventos propios) y
  Cloudflare Web Analytics.
- **Publicación**: GitHub Actions (verificación) y despliegue directo a
  Cloudflare Pages.

## Fase 1 — ahora, barato y con ganancia clara

1. **R2 para las fotos** (en vez de llevarlas dentro del despliegue):
   el sitio pesaría casi nada, subir una foto no obliga a redesplegar
   todo, y R2 no cobra por descargar. Las fotos del panel ya van a
   Supabase Storage; unificar en R2 cuando convenga.
2. **Cloudflare Images / transformaciones**: cada foto servida en el
   tamaño exacto del teléfono y en AVIF/WebP según el navegador.
   Menos datos para las clientas, carga más rápida con ETECSA.
3. **Turnstile** en los formularios públicos si aparece spam de bots
   (gratis, invisible casi siempre). Hoy el filtro de palabras y la
   cuenta de Google ya frenan casi todo.
4. **Cron Triggers del Worker** para resúmenes automáticos de
   telemetría (sustituiría parte del keepalive y daría avisos).
5. **KV** para cachear el resumen de estadísticas y respuestas
   frecuentes del Worker.

## Fase 2 — cuando haya movimiento real

6. **Durable Objects**: comentarios y corazones en tiempo real, sin
   recargar, y contador de «personas viendo esta pieza ahora».
7. **Queues + Email**: aviso al taller cuando entra un comentario en
   revisión o una pregunta, sin estar mirando el panel.
8. **Access** para proteger `/panel` con una capa extra además de la
   cuenta de Google (solo correos autorizados).
9. **WAF / Bot Fight Mode**: si algún día llegan bots o ataques.

## Fase 3 — inteligencia y búsqueda

10. **Workers AI**: texto alternativo automático para fotos nuevas,
    etiquetas sugeridas al añadir una pieza desde el panel.
11. **Vectorize + embeddings**: buscador por significado («algo
    tierno para un bebé») además del buscador por palabras.
12. **Browser Rendering**: generar la imagen de vista previa de cada
    pieza al compartirla, en vez de usar la foto tal cual.

## WebAssembly: dónde sí y dónde no

WASM no hace falta para el catálogo: el cuello de botella es la red,
no el cálculo. Donde sí aporta, poco a poco:

- **Comprimir fotos en el teléfono** antes de subirlas desde el panel
  (mozjpeg/AVIF en WASM): subidas más ligeras con mala conexión.
- **SQLite en WASM** si el catálogo crece mucho y queremos búsqueda y
  filtros instantáneos sin conexión.
- **Calculadora de precios** si se retoma: cálculo local, sin servidor.
- Reescribir la web en Rust/WASM (Leptos, Yew) **no compensa**: más
  peso, más complejidad, y el sitio actual ya es rápido y simple.

## Lo que no tocar

- Supabase se queda para cuentas y datos: cambiarlo por D1 perdería
  Auth con Google y RLS, que ya funcionan.
- Nada de frameworks pesados: la gracia de esta web es que pesa poco
  y se entiende entera.

## Decisión de Alain (2026-12-16)

WebAssembly queda para el futuro, ahora no. Ni SQLite WASM ni
compresión de fotos en el panel por el momento.
