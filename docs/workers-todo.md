# Todo lo que hay en Workers, sin dejar ninguno

## Formas de ejecutar código

- **Worker normal (fetch)**: responde peticiones web. Es el nuestro
  de telemetría. Para APIs, redirecciones, lógica al borde.
- **Pages Functions**: Workers pegados a un sitio Pages, en rutas
  concretas (/api/...). Sería la forma de dar backend a la tienda sin
  Worker separado.
- **Cron Triggers**: el Worker se despierta a hora fija. Resúmenes,
  limpiezas, keepalive.
- **Queue consumers**: el Worker procesa tareas de una cola en
  segundo plano. Avisos, procesar fotos.
- **Email Workers**: reciben correo y deciden qué hacer con él
  (guardar, reenviar, responder). Correo del taller con dominio.
- **Tail Workers**: reciben los registros de otros Workers. Solo
  para depurar sistemas grandes; no nos hace falta.
- **Durable Objects**: objetos con memoria y coordinación en tiempo
  real (WebSockets). Comentarios en vivo, presencia.
- **Workflows**: procesos largos por pasos que sobreviven fallos
  (esperar días entre paso y paso). Ej.: seguimiento de un encargo
  con recordatorios. Potente, hoy excesivo.
- **Containers / Sandbox**: contenedores de verdad junto a Workers,
  para código que no cabe en un Worker. De pago, no nos hace falta.
- **Workers for Platforms**: dar Workers a tus propios clientes.
  No es nuestro caso.
- **Snippets**: mini-reglas en el borde sin Worker completo
  (redirecciones, cabeceras). Útil con dominio propio.
- **Python Workers**: Workers escritos en Python en vez de
  JavaScript. Misma idea, otro idioma.
- **WASM en Workers**: correr código compilado (Rust, C) dentro del
  Worker. Para cálculo pesado; hoy no tenemos.

## Servicios que un Worker puede usar (bindings)

- **D1**: base de datos SQLite. Ya la usamos (eventos).
- **KV**: clave-valor mundial, lectura rápida, escritura lenta en
  propagarse. Cachés y ajustes.
- **R2**: archivos sin coste de descarga. Fotos.
- **Durable Objects**: ver arriba.
- **Queues**: colas de tareas.
- **Workers AI**: modelos de IA (texto, imagen, embeddings).
- **Vectorize**: búsqueda por significado.
- **AI Gateway**: puerta única para llamar IAs externas con caché y
  límites. Solo si usamos IAs de fuera.
- **Browser Rendering**: navegador real para capturas y PDFs.
- **Hyperdrive**: acelerar conexión a bases de datos externas.
- **Analytics Engine**: guardar millones de eventos y consultarlos;
  sería la telemetría «de verdad» si crecemos mucho.
- **Rate Limiting**: limitar peticiones por IP o usuario. Anti-spam
  en comentarios si hiciera falta.
- **Service bindings**: un Worker llama a otro directamente, sin
  pasar por internet. Para partir el sistema en piezas.
- **Secrets y variables**: claves guardadas fuera del código.
- **Static Assets**: servir archivos estáticos desde el propio
  Worker (alternativa a Pages).

## Capacidades del runtime

- **WebSockets**: conexiones abiertas en tiempo real (con Durable
  Objects es donde brilla).
- **Sockets TCP salientes**: conectar a servicios que no son web
  (bases de datos, correo). Raro de necesitar.
- **RPC**: llamar funciones de otro Worker como si fueran locales.
- **Smart Placement**: Cloudflare mueve el Worker cerca de donde
  están los datos para ir más rápido. Automático.
- **Caché del borde**: guardar respuestas cerca de la visita.
- **Logs y Logpush**: ver qué hizo el Worker y enviar registros a
  otro sitio. Para depurar.
- **Versiones y despliegue gradual**: publicar a un % de visitas y
  volver atrás si algo sale mal.
- **Preview URLs**: dirección temporal para probar antes de
  publicar. Ya las usamos en Pages sin saberlo.
- **Workers Builds**: compilar y desplegar desde GitHub solo.

## Qué nos sirve a nosotros, en orden

1. Pages Functions o seguir con Worker suelto: ya lo tenemos.
2. Cron: resúmenes y keepalive sin GitHub.
3. R2 + Images: fotos ligeras.
4. Rate Limiting + Turnstile: solo si llega spam.
5. Durable Objects: tiempo real cuando haya gente.
6. Queues + Email Workers: avisos al taller.
7. Workers AI + Vectorize: etiquetas y buscador por significado.
8. Analytics Engine: si la telemetría crece mucho.
9. Workflows: seguimiento de encargos, algún día.
El resto existe pero no es para una tienda de este tamaño.
