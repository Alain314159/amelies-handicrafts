# Ecosistema Cloudflare, pieza por pieza

Para cada servicio: qué es, qué uso le daríamos en la tienda, si aporta
algo nuevo o mejora lo que ya hay, lo bueno y lo malo. Precios del plan
gratis salvo que se diga otra cosa (revisar antes de activar nada).

## Ya usamos

### Pages
Aloja la web estática. Bueno: gratis, rápido, HTTPS solo. Malo: cada
despliegue sube todo el sitio (11 MB con fotos); por eso R2 ayudaría.

### Workers
Código que corre en los servidores de Cloudflare, cerca de la visita.
Lo usamos para la telemetría. Bueno: 100.000 peticiones/día gratis,
sin servidor que cuidar. Malo: no es un servidor normal, hay que
escribir pensando en peticiones sueltas.

### D1
Base de datos SQLite de Cloudflare. Guarda los eventos. Bueno: gratis
con holgura, SQL de verdad. Malo: no tiene cuentas de usuario ni
reglas por fila como Supabase; no sustituye a Supabase.

### Web Analytics
Visitas sin cookies. Bueno: gratis y privado. Malo: da menos detalle
que nuestra telemetría propia; se complementan.

## Fase 1

### R2 (archivos)
Almacén de archivos tipo S3, sin cobrar por descargar. Uso: las fotos
del catálogo y del panel fuera del despliegue; subir una pieza nueva
sería subir su foto y ya. Mejora lo que hay. Bueno: 10 GB gratis,
descargas gratis siempre. Malo: hay que migrar las fotos y cambiar
las direcciones; trabajo de una tarde, no de un clic.

### Images (transformaciones)
Cloudflare redimensiona y convierte cada foto al servirla: tamaño
exacto del teléfono, AVIF/WebP según el navegador. Mejora lo que hay
(hoy generamos miniaturas a mano). Bueno: menos datos para la
clienta. Malo: las transformaciones gratis tienen límite mensual y
el servicio completo de Images es de pago; hay que vigilar el uso.

### Turnstile
Captcha invisible de Cloudflare. Uso: frenar bots en comentarios o
registro si aparece spam. Aporta algo nuevo, solo si hace falta.
Bueno: gratis, casi nunca molesta a personas. Malo: un script más
que cargar; hoy con Google y el filtro no hace falta.

### Cron Triggers
El Worker se despierta solo a una hora fija. Uso: resumen diario de
telemetría, limpiar datos viejos, avisos programados. Mejora lo que
hay. Bueno: gratis, sin depender de GitHub Actions. Malo: mínimo
1 minuto entre ejecuciones, nada de tiempo real.

### KV
Guardar pares clave-valor en todo el mundo, lectura rapidísima. Uso:
cachear el resumen de estadísticas, textos o precios que cambian
poco. Mejora lo que hay. Bueno: gratis con holgura. Malo: lo que se
escribe tarda unos segundos en verse en todas partes; no sirve para
datos que cambian al momento (corazones, comentarios).

## Fase 2

### Durable Objects
Un objeto con memoria propia que coordina en tiempo real. Uso:
comentarios y corazones que aparecen sin recargar, «3 personas
viendo esta pieza», salas del evento de cajitas en vivo. Aporta algo
nuevo. Bueno: es la pieza que hace la web «viva». Malo: es lo más
complejo de programar de todo Cloudflare y el plan gratis es justo;
solo cuando haya movimiento real.

### Queues
Cola de tareas en segundo plano. Uso: cuando entra un comentario en
revisión, encolar el aviso; procesar fotos subidas sin bloquear.
Aporta algo nuevo. Bueno: nada se pierde si algo falla. Malo: hoy no
tenemos volumen que lo justifique.

### Email Routing / envío
Recibir correo en el dominio y reenviarlo; enviar requiere servicio
aparte. Uso: correo del taller con dominio propio, avisos. Bueno:
recibir es gratis. Malo: enviar correo bien (que no caiga en spam)
es otro servicio y otro coste.

### Access (Zero Trust)
Puerta extra delante de /panel: solo correos autorizados, con código
o Google, antes de ver la página. Mejora lo que hay. Bueno: gratis
hasta 50 usuarios, capa seria. Malo: un paso más para entrar al
panel cada vez; puede cansar en el teléfono.

### WAF y Bot Fight Mode
Cortafuegos y anti-bots delante de la web. Uso: si llegan ataques o
spam masivo. Bueno: se activa y se olvida. Malo: en gratis es básico
y a veces bloquea visitas buenas (VPNs, como la nuestra).

### Zaraz
Carga scripts de terceros (analíticas, píxeles) desde Cloudflare sin
pesar en la web. Uso: si algún día metemos píxel de Facebook para
medir anuncios. Bueno: la web no engorda. Malo: hoy no usamos
ningún script de terceros que lo necesite.

## Fase 3

### Workers AI
Modelos de IA corriendo en Cloudflare. Uso: describir fotos nuevas
(texto alternativo), sugerir etiquetas y categoría al añadir una
pieza, moderar comentarios con más criterio que la lista de
palabras. Aporta algo nuevo. Bueno: gratis con cuota diaria, sin
clave de otro servicio. Malo: los modelos pequeños se equivocan;
siempre con revisión humana antes de publicar.

### Vectorize
Base de datos de significados (embeddings). Uso: buscador por
significado, «algo tierno para un bebé» encuentra piezas aunque no
digan esas palabras; «piezas parecidas a esta». Aporta algo nuevo.
Bueno: búsqueda que hoy no tenemos. Malo: hay que generar y guardar
el significado de cada pieza; con 101 piezas es viable, pero es
trabajo de fondo.

### Browser Rendering
Un navegador de verdad en Cloudflare que hace capturas y PDFs. Uso:
imagen de vista previa bonita por pieza al compartir en WhatsApp o
Facebook, con precio y logo compuestos. Mejora lo que hay. Bueno:
las vistas previas venden. Malo: cuota gratis pequeña; se usa al
crear la pieza, no en cada visita.

### Stream
Video alojado y servido por Cloudflare. Uso: videos cortos de las
piezas estrella. Bueno: se adapta a la conexión. Malo: es de pago
desde el primer minuto; hoy un video en el grupo de WhatsApp sale
gratis.

### Hyperdrive
Acelera la conexión de Workers a bases de datos externas. Uso:
ninguno claro, porque la web habla directo con Supabase desde el
teléfono. Bueno: existe. Malo: no nos aporta; no tocar.

### Tunnel
Exponer algo de una red privada sin abrir puertos. Uso: ninguno,
no tenemos servidor en casa. No tocar.

## SQLite en WebAssembly, explicado

SQLite es la base de datos que llevan dentro casi todos los
teléfonos. WebAssembly (WASM) permite correr programas de verdad
dentro del navegador, casi a velocidad nativa. Juntando las dos
cosas, la web puede llevar una base de datos SQLite completa dentro
de la pestaña, guardada en el teléfono de la clienta.

Para nosotros serviría si el catálogo crece a miles de piezas:
descargar el catálogo una vez como base de datos y luego buscar,
filtrar y ordenar al instante, sin conexión y sin pedir nada al
servidor. También guardaría favoritos, historial y borradores de
comentario en el propio teléfono.

Lo malo hoy: con 101 piezas, el JSON que ya usamos hace lo mismo
pesando menos. SQLite WASM añade ~1 MB de programa a la primera
carga, justo lo que no queremos con ETECSA. Es una herramienta para
cuando el catálogo sea grande o queramos modo sin conexión serio,
no para ahora.
