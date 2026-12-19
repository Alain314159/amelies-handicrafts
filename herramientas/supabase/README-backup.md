# Backup de Supabase (#11): plan

El plan gratuito de Supabase **no tiene backups automáticos**. Hoy el daño
sería pequeño (1 perfil, 1 comentario, 10 me gusta, 0 productos del panel,
catálogo en git), pero cada foto del panel, comentario y me gusta aumenta
la pérdida. Gatillo duro de la auditoría: **antes de activar la primera
pieza del panel, el backup ya debe existir y estar probado**.

## Qué se respalda y dónde

| Pieza | Cómo | Dónde |
|---|---|---|
| Esquema `public` | `pg_dump --schema-only` | `esquema.sql` en la carpeta del backup; la foto versionada sin datos vive en el repo (`schema.sql`, #7) |
| Datos `public` + `auth` | `pg_dump --format=custom` | `datos.dump`, **privado**: contiene correos y hashes de contraseña de `auth.users` |
| Storage (`catalogo`, `fotos`) | `descargar-storage.py` | `storage/<bucket>/...` |
| Integridad | `sha256sum` de todo | `SHA256SUMS` |

Destino: carpeta **fuera del repo** (el script se niega si cae dentro),
con permisos `0700`/`0600`, idealmente cifrada o en un disco externo.
Nunca en un repo público ni en el mismo Supabase que se respalda.
Retención por defecto: 30 días de carpetas `supabase-AAAAMMDD-HHMMSS`.
Se escribe en `supabase-<sello>.parcial` y solo se renombra a carpeta
definitiva cuando todo salió bien: un fallo a mitad no deja un backup
que parezca bueno. Sin credenciales de Storage el script **falla**
(backup incompleto) salvo `BACKUP_SIN_STORAGE=1` a propósito.
Requiere `pg_dump`/`pg_restore` de PostgreSQL 17 o más nuevo (el
servidor de Supabase es 17; un cliente más viejo se niega a volcar y
el script lo dice antes de empezar).

## Secretos: ninguno en el repo

`backup.sh` lee todo del entorno: `SUPABASE_DB_URL` (cadena directa con
contraseña, desde Supabase → Settings → Database), `BACKUP_DIR` y,
opcionalmente para Storage, `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.
Se guardan en el gestor de secretos o en el entorno del programador de
tareas que lo lance (cron/systemd/GitHub Actions con secrets en un repo
**privado**), nunca en archivos del repo ni como argumentos de línea de
comandos. La clave `service_role` salta toda la RLS: si se filtra, se
rota en el panel de Supabase de inmediato.

## Comprobar un backup ya hecho (sin secretos)

```sh
BACKUP_DIR=~/backups/amelies ./herramientas/supabase/backup.sh --verificar
```

Verifica el más reciente (o la carpeta que se le pase): archivos
presentes y no vacíos, `SHA256SUMS` cuadra y `pg_restore --list`
puede listar el volcado. No necesita ninguna credencial.

## Cadencia

- **Semanal** como mínimo; diario cuando haya piezas del panel o eventos
  abiertos con comentarios.
- Tras cada migración de esquema, re-exportar `schema.sql` (#7) y hacer
  un backup manual antes y después.

## Prueba de restauración (mensual, obligatoria)

Un backup sin restaurar es una esperanza, no un backup:

1. Crear un proyecto Supabase desechable (o Postgres local 17).
2. `pg_restore --no-owner --clean --if-exists -d <url-desechable> datos.dump`
   (`--clean --if-exists` evita el error de «schema public already
   exists» al restaurar sobre una base recién creada)
   (en Postgres local, crear antes los roles `anon`, `authenticated`,
   `service_role` y un esquema `auth` mínimo con `auth.users`/`auth.uid()`,
   o restaurar solo `public` aceptando que la FK a `auth.users` se recrea
   a mano).
3. Comprobar conteos: perfiles, comentarios, me gusta, admins, palabras
   del filtro, eventos, productos; y que las políticas RLS existen
   (`select count(*) from pg_policies where schemaname='public'` → 20).
4. Subir 2–3 fotos de `storage/catalogo` al bucket desechable y abrirlas.
5. Anotar fecha y resultado; borrar el proyecto desechable.

## Límites honestos

- Esto respalda base de datos y Storage; **no** la configuración de Auth
  (proveedor Google, URLs de redirección) ni la de Cloudflare. Anotar esa
  configuración en `docs/` cuando cambie.
- Sin la contraseña de la base de datos (no guardada hoy; restablecible en
  el panel) ni la clave `service_role`, el script no puede correr contra
  producción: son el único dato que falta para la primera ejecución real.
  No inventarlos ni pegarlos en el chat: van directos al gestor de
  secretos. El flujo completo (dry-run, volcado, Storage, `--verificar`,
  detección de corrupción y restauración con conteos) sí está probado
  de punta a punta contra un PostgreSQL local con Storage simulado
  (ronda 4, 2026-12-19); falta solo correrlo contra producción con los
  secretos en el entorno.
- Borrados desde el panel siguen sin papelera: el backup semanal acota la
  pérdida a una semana; no sustituye un «deshacer».
