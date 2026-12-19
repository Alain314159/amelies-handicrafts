# Supabase: esquema real versionado y veredictos de la auditoría

Exportado en **solo lectura** el 2026-12-18 desde el proyecto «General»
(ref `cjquipvwiccvimfyujxw`, us-east-1, PostgreSQL 17) con el conector
`custom.supabase` (`query-read-only`, Management API). Sin mutar producción,
sin datos, sin claves, sin correos. Esto cierra el hallazgo **#7** (RLS,
grants, vistas y triggers no versionados): la foto completa y reconstruible
está en [`herramientas/supabase/schema.sql`](../herramientas/supabase/schema.sql)
y las consultas de catálogo usadas, en
[`herramientas/supabase/consultas-esquema.sql`](../herramientas/supabase/consultas-esquema.sql).

## Qué hay en producción (foto del 2026-12-18)

- **7 tablas** en `public`, todas con RLS activada (no forzada):
  `admins` (1 fila), `perfiles` (1), `palabras_filtro` (20), `eventos` (0),
  `productos` (0), `me_gusta` (10), `comentarios` (1). 1 usuario en `auth.users`.
- **2 vistas**: `conteos_comentarios` (solo `estado='publico'`) y
  `conteos_me_gusta`. Sin `security_invoker`: leen como propietaria y saltan
  la RLS de la tabla base. Grants excesivos en producción (todo para
  `anon`/`authenticated`; ineficaz para escribir por el `GROUP BY`, pero
  debe endurecerse a solo `select` en una migración aprobada).
- **6 funciones**: `es_admin()` y `puede_comentar()` (límite 10/hora,
  30/día) y `aplicar_filtro()`/`crear_perfil()`/`marcar_taller()`, todas
  `SECURITY DEFINER` salvo `normalizar(t)` (minúsculas + `áéíóúüñ`→`aeiouun`).
  `EXECUTE` público por defecto, también para `anon`.
- **Solo 2 triggers propios**: `al_registrarse` (`auth.users` →
  `crear_perfil()`, que solo crea perfil si los metadatos traen `usuario`) y
  `filtro_comentarios` (antes de insertar comentario → `aplicar_filtro()`).
  **`marcar_taller()` existe pero ningún trigger la usa**: la insignia no se
  pone sola, coherente con la decisión de insignia manual.
- **28 políticas RLS**: 20 en `public` + 8 en `storage.objects`
  (lectura pública, escritura solo `es_admin()`).
- **Grants**: `anon` solo lee `comentarios`/`eventos`/`productos` y columnas
  de `perfiles` sin `email`. `perfiles` no tiene grant de tabla: por columna,
  `authenticated` puede insertar `id`/`usuario`/`email`, leer
  `id`/`usuario`/`creado_en`/`es_taller` y actualizar `es_taller`
  (frenado por la política de admin). `admins` y `palabras_filtro`:
  `authenticated` con insert/select/delete, frenados por RLS `es_admin()`;
  `anon` sin acceso.
- **Storage**: bucket público `catalogo` (203 objetos, ~10,7 MB, sin límite
  de tamaño ni de tipos) y bucket público `fotos` (0 objetos, 2 MB,
  jpeg/png/webp). Escritura solo admin.
- **Constraints clave**: `perfiles.usuario` único con
  `CHECK (usuario ~ '^[a-zA-Z0-9_.-]{3,24}$')`; FK de `comentarios.autor_id`
  y `me_gusta.usuario_id` a `perfiles(id)`; FK de `respuesta_a` a
  `comentarios(id)`; comentario con pieza **o** evento (no ambos);
  texto 2–500; estados cerrados por CHECK. **Sin CHECK** en
  `me_gusta.pieza`, `comentarios.pieza`, `perfiles.email`,
  `eventos.titulo` ni longitud mínima en `palabras_filtro.palabra`.

## Veredictos de los inciertos (contra el esquema real)

| # | Veredicto | Evidencia en el esquema |
|---|---|---|
| #2 XSS vía `me_gusta.pieza`/@usuario/evento | **Confirmado en el origen** (media; alta si el panel pinta sin escapar) | `me_gusta.pieza` es texto libre sin CHECK ni FK: cualquier autenticado con perfil inserta una pieza con HTML y la vista `conteos_me_gusta` la expone. `@usuario` está protegido por el regex. `eventos.titulo` solo lo escribe un admin. Extra: `perfiles.email` tampoco tiene CHECK de formato (ver #8). El escapado al pintar (#1) sigue siendo el arreglo que manda. |
| #8 Auto-insignia / email / usuario con HTML | **Confirmado a medias** | Insignia: **no** explotable — sin grant de insert en `es_taller` (nace `false`) y el update exige `es_admin()` por RLS. Usuario: protegido por regex. Email: **sí** — insert libre sin CHECK y sin atarlo al correo del JWT (`perfiles_crear` solo exige `id = auth.uid()`); se puede guardar un email falso o con HTML. No da privilegios (`es_admin()` mira el JWT, no `perfiles.email`), pero engaña en el panel y es vector XSS si se pinta sin escapar. |
| #9 Comentarios: estado, evento cerrado, `respuesta_a` | **Confirmado a medias** | Estado y evento cerrado: **protegidos** — el trigger fuerza `publico`/`revision` al insertar y la política exige evento `abierto`. `respuesta_a`: **hueco confirmado** — solo FK; nada exige misma pieza/evento ni padre público, así que caben respuestas cruzadas u huérfanas invisibles. |
| #14 Guardia de último admin | **Confirmado** (media) | Política `admins_admin` permite a un admin borrar cualquier fila, incluida la última y la suya. No hay trigger ni RPC que lo impida; la única guardia es el cliente. Recuperación solo desde el panel de Supabase/`service_role`. |
| #22 Like/comentar sin @usuario | **Refutado: protegido en servidor** | FK de `me_gusta.usuario_id` y `comentarios.autor_id` a `perfiles(id)`: sin perfil, la inserción falla. Ojo al revés: con Google, `crear_perfil()` solo crea perfil si vienen metadatos `usuario`; sin eso hay que crear el perfil a mano antes de dar me gusta o comentar. |
| #23 @usuarios reservados | **Confirmado** (baja, coste permanente) | Sin lista de reservados ni índice único insensible a mayúsculas: `amelie`, `admin`, `taller` son registrables y `Alain`/`alain` pueden coexistir como cuentas distintas. Reservar antes de difundir las cuentas. |
| #27 Filtro por subcadena | **Confirmado** (baja) | `aplicar_filtro()` usa `LIKE '%palabra%'` sobre texto normalizado (minúsculas y acentos sí se normalizan): «puta» dentro de «computadora» retiene el comentario. Sin límite de palabra, sin escapar `%`/`_` de la palabra (actúan como comodines) y sin longitud mínima: una palabra vacía o de 1 letra retendría casi todo. |
| #28 Comentario retenido visible para su autor | **Confirmado: es el comportamiento de la BD** (baja) | El trigger pone `revision`, la política de lectura deja ver al autor sus comentarios en cualquier estado y `conteos_comentarios` solo cuenta públicos. El autor lo ve como publicado y nadie más lo ve. No «arreglar» ocultándolo sin decidir antes la conducta única (avisarlo como «en revisión» es la salida coherente). |
| #93 Keepalive y los 60 días de GitHub | **Mitigado según la documentación; no verificable en vivo desde esta zona** | `docs/plan-futuro.md` afirma cron diario 11:17 UTC en el Worker de telemetría de Cloudflare que toca Supabase, con GitHub Actions (`supabase-keepalive.yml`, diario 06:17 UTC) de respaldo. Si el cron de Cloudflare dispara, que GitHub desactive el schedule tras 60 días sin actividad no pausa el proyecto. Último commit del repo local: 2026-12-16 → aviso a los 45 días: **2027-01-30**; límite de 60 días: **2027-02-14**. Falta comprobar en Cloudflare que el cron existe y dispara (fuera de esta zona). |

## Reglas a partir de ahora

1. Todo cambio de esquema se escribe primero como migración revisada en el
   repo y se aplica desde ahí; nada de cambios solo en el panel de Supabase.
   Tras aplicarlo, re-exportar `schema.sql` con las consultas de
   `consultas-esquema.sql` y commitear la foto nueva.
2. `schema.sql` refleja producción tal cual, incluidos los grants excesivos
   de las vistas, marcados con comentario. Endurecerlos es una migración
   aparte con su sí, no una edición silenciosa de la foto.
3. Arreglos de BD que estos veredictos piden: migración
   [`herramientas/supabase/migracion-ronda2-2026-12-18.sql`](../herramientas/supabase/migracion-ronda2-2026-12-18.sql)
   **aplicada en producción** (ronda 4: el líder confirma migración
   aplicada, panel usando la RPC `perfiles_admin` y sitio desplegado;
   queda re-exportar `schema.sql`, que aún es la foto anterior). Cubre #2 (CHECK slug en `pieza`/productos/eventos y de
   formato en `perfiles.email`), #8 (email atado al JWT al crear perfil),
   #9 (trigger `respuesta_a`: padre raíz, público, misma pieza/evento),
   #14 (guardia de último admin con advisory lock), #23 (reservados +
   índice único `lower(usuario)`), #27 (filtro por palabra completa,
   comodines escapados, palabra ≥ 3), #28 (sin DDL: etiquetar «en revisión»
   en la tienda; `estado` ya es legible por el autor), #15/#17 (RPC
   `perfiles_admin()` solo-admin, ronda 3: sustituye al grant
   `select (email)` a `authenticated` de la ronda 2, que con
   `perfiles_lectura using(true)` habría expuesto todos los correos a
   cualquier cuenta logueada; la migración revoca ese grant de
   `public`/`anon`/`authenticated` y solo un admin obtiene
   id/usuario/email/creado_en/es_taller por
   `POST /rest/v1/rpc/perfiles_admin`. Falta el cambio de consulta en el
   panel —sustituir `perfiles?select=...,email` por la RPC, conservando el
   fallback sin email— y aplicar la migración),
   #67 (columnas `productos.video`/`video_texto` con CHECK Instagram https)
   y el endurecimiento de grants de las vistas de conteos a solo `select` +
   `EXECUTE` retirado de las funciones que solo usan triggers.
5. Ronda 4 (2026-12-19): migración
   [`herramientas/supabase/migracion-ronda4-2026-12-19.sql`](../herramientas/supabase/migracion-ronda4-2026-12-19.sql)
   **preparada, sin aplicar** (una transacción, re-ejecutable, probada
   contra PostgreSQL local aplicando schema + ronda 2 + ronda 4 dos
   veces con tests funcionales). Cubre #26 (trigger
   `limitar_comentarios`: dedupe mismo autor/pieza-evento/texto
   normalizado en 60 s con `unique_violation`, rate-limit 5/min +
   10/hora + 30/día con advisory lock por autor y `creado_en` forzado
   del servidor), #64 (RPC `borrar_restos_pieza(p_slug)` solo-admin que
   borra `me_gusta`/`comentarios` del slug y devuelve conteos; no borra
   la fila de `productos`), #63 (eventos nacen en `borrador`, columnas
   `cupo`/`cierra_en` con CHECK, lectura pública solo abierto/cerrado,
   comentar exige abierto y `cierra_en` sin pasar; el cupo es de
   gestión visible y no limita comentarios) y #71 (RPC
   `borrar_mi_cuenta()` que borra perfil/comentarios/me_gusta y el
   usuario de `auth.users` de quien llama, con guardia de único admin).
   Uso: `POST /rest/v1/rpc/borrar_restos_pieza` `{"p_slug":"..."}` y
   `POST /rest/v1/rpc/borrar_mi_cuenta` `{}` con sesión; tras aplicar,
   re-exportar `schema.sql`.
6. Backup: ver [`herramientas/supabase/README-backup.md`](../herramientas/supabase/README-backup.md)
   (#11). Sin secretos en el repo: todo por variables de entorno.
   `backup.sh` ya no pasa la URL con contraseña como argumento de `pg_dump`
   (visible en `ps`): la trocea en variables libpq y la contraseña viaja
   solo en el entorno del proceso; la guardia anti-repo resuelve rutas
   físicas (`pwd -P`) sin crear nada, así un `BACKUP_DIR` que sea un enlace
   simbólico hacia el repo ya no la evade, y desde la ronda 3 también
   normaliza `.`/`..` del sufijo inexistente y re-resuelve, así
   `/tmp/noexiste/../../<repo>` tampoco la evade (#11). Ronda 4:
   escritura atómica en `.parcial` con renombrado al final, sin
   credenciales de Storage falla (incompleto) salvo
   `BACKUP_SIN_STORAGE=1`, exige cliente PostgreSQL 17+ y modo
   `--verificar` sin secretos (SHA256SUMS + volcado listable). Flujo
   completo probado contra PostgreSQL local con Storage simulado,
   incluida restauración real con conteos; la primera ejecución
   contra producción sigue pendiente de los secretos en el entorno
   (ninguno en el repo).
