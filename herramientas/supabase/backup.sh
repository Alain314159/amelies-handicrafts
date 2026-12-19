#!/usr/bin/env bash
# Backup privado de Supabase (#11): esquema + datos + Storage, fuera del repo.
#
# Sin secretos en el repo: todo llega por variables de entorno.
#   SUPABASE_DB_URL          cadena de conexión directa (con contraseña).
#                            Panel de Supabase → Settings → Database.
#                            Guardarla en el gestor de secretos / entorno
#                            del programador de tareas, nunca en un archivo
#                            del repo ni como argumento (se vería en ps).
#   BACKUP_DIR               carpeta destino, FUERA del repo (obligatorio).
#   SUPABASE_URL             opcional, para descargar Storage.
#   SUPABASE_SERVICE_ROLE_KEY opcional, solo para descargar Storage.
#   BACKUP_RETENCION_DIAS    opcional, por defecto 30.
#   BACKUP_PG_MAYOR_SERVIDOR opcional, por defecto 17 (el de Supabase).
#   BACKUP_SIN_STORAGE=1     solo si se acepta a propósito un backup sin
#                            Storage; sin esto, faltar las credenciales de
#                            Storage es un error (un backup incompleto no
#                            debe parecer bueno).
#
# Uso:  SUPABASE_DB_URL=... BACKUP_DIR=~/backups/amelies ./backup.sh
#       ./backup.sh --dry-run   (comprueba requisitos sin copiar nada)
#       BACKUP_DIR=~/backups/amelies ./backup.sh --verificar [carpeta]
#                            (sin secretos: comprueba SHA256SUMS y que el
#                            volcado se puede listar; por defecto, el
#                            backup más reciente de BACKUP_DIR)
#
# El backup contiene correos y hashes de auth.users: tratarlo como privado,
# cifrar el disco/carpeta destino y no subirlo a ningún repo público.
set -euo pipefail
umask 077

DRY_RUN=0
VERIFICAR=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1
[ "${1:-}" = "--verificar" ] && VERIFICAR=1

falla() { echo "ERROR: $*" >&2; exit 1; }

[ -n "${BACKUP_DIR:-}" ] || falla "falta BACKUP_DIR en el entorno"
if [ "$VERIFICAR" = 0 ]; then
  [ -n "${SUPABASE_DB_URL:-}" ] || falla "falta SUPABASE_DB_URL en el entorno"
fi

# Los secretos dejan de estar exportados: así ningún proceso hijo los hereda
# en su entorno (visible en /proc/<pid>/environ) y la URL con contraseña
# jamás viaja como argumento (visible en ps). Se pasan solo donde hacen
# falta: la URL al ayudante que la trocea en variables libpq y la clave de
# servicio solo a descargar-storage.py.
DB_URL="${SUPABASE_DB_URL:-}"; unset SUPABASE_DB_URL
URL_STORAGE="${SUPABASE_URL:-}"; unset SUPABASE_URL
CLAVE_STORAGE="${SUPABASE_SERVICE_ROLE_KEY:-}"; unset SUPABASE_SERVICE_ROLE_KEY

# pg_dump sin contraseña en argv: un ayudante python3 (ya se usa para
# Storage) trocea la URL en PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE y
# exec'a pg_dump con esos valores solo en el entorno.
pg_dump_seguro() {
  SUPABASE_DB_URL="$DB_URL" python3 - "$@" <<'PY'
import os, sys
from urllib.parse import urlparse, parse_qsl, unquote

url = os.environ.pop("SUPABASE_DB_URL")
u = urlparse(url)
params = dict(parse_qsl(u.query))
# host en la query = socket local (p. ej. ?host=/tmp/pg); el de Supabase
# en producción es un nombre TCP normal en la propia URL.
host = params.get("host") or u.hostname
if u.scheme not in ("postgres", "postgresql") or not host:
    sys.exit("ERROR: SUPABASE_DB_URL no es una URL postgres:// válida")
entorno = dict(os.environ)
entorno["PGHOST"] = host
entorno["PGPORT"] = params.get("port") or str(u.port or 5432)
entorno["PGUSER"] = unquote(u.username or "postgres")
if u.password:
    entorno["PGPASSWORD"] = unquote(u.password)
entorno["PGDATABASE"] = unquote(u.path.lstrip("/")) or "postgres"
# Parámetros libpq conocidos de la query (sslmode y compañía).
libpq = {"sslmode": "PGSSLMODE", "sslcert": "PGSSLCERT", "sslkey": "PGSSLKEY",
         "sslrootcert": "PGSSLROOTCERT", "connect_timeout": "PGCONNECT_TIMEOUT",
         "application_name": "PGAPPNAME"}
for clave, valor in parse_qsl(u.query):
    if clave in libpq:
        entorno[libpq[clave]] = valor
os.execvpe("pg_dump", ["pg_dump", *sys.argv[1:]], entorno)
PY
}
if [ "$VERIFICAR" = 1 ]; then
  command -v pg_restore >/dev/null \
    || falla "falta pg_restore (paquete postgresql-client) para verificar"
elif ! command -v pg_dump >/dev/null || ! command -v pg_restore >/dev/null; then
  [ "$DRY_RUN" = 1 ] || falla "faltan pg_dump/pg_restore (paquete postgresql-client)"
  echo "AVISO: faltan pg_dump/pg_restore en esta máquina; harían falta para el backup real." >&2
fi

# El destino jamás dentro del repo: un commit descuidado publicaría los datos.
# Rutas FÍSICAS (pwd -P): con la ruta lógica, un BACKUP_DIR que sea un enlace
# simbólico hacia dentro del repo evadía la guardia. Se resuelve SIN crear
# nada: crear primero dejaría una carpeta dentro del repo aunque luego falle.
# Ojo con «..» tras un componente inexistente (/tmp/noexiste/../../repo):
# el sufijo no existente se pegaba tal cual, la comparación con el repo no
# casaba y mkdir -p acababa creando el destino dentro del repo. Por eso el
# sufijo se normaliza léxicamente (. y ..; un componente inexistente no
# puede ser un enlace) y se repite la resolución física sobre el resultado,
# por si al cancelar el «..» se vuelve a territorio existente con enlaces.
normalizar_ruta() {
  local -a partes=() pila=()
  local parte
  IFS='/' read -r -a partes <<< "$1"
  for parte in "${partes[@]}"; do
    case "$parte" in
      ''|'.') ;;
      '..') [ "${#pila[@]}" -gt 0 ] && unset 'pila[${#pila[@]}-1]' ;;
      *) pila+=("$parte") ;;
    esac
  done
  local IFS='/'
  echo "/${pila[*]}"
}
ruta_fisica() {
  local ruta="$1" sufijo="" fisica normalizada
  while [ ! -d "$ruta" ]; do
    sufijo="/$(basename "$ruta")$sufijo"
    ruta="$(dirname "$ruta")"
  done
  fisica="$(cd "$ruta" && pwd -P)"
  [ "$fisica" = "/" ] && fisica=""
  fisica="$fisica$sufijo"
  [ -n "$fisica" ] || fisica="/"
  normalizada="$(normalizar_ruta "$fisica")"
  if [ "$normalizada" != "$fisica" ]; then
    ruta_fisica "$normalizada"
  else
    echo "$fisica"
  fi
}
REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || echo "")"
[ -n "$REPO" ] && REPO="$(ruta_fisica "$REPO")"
DESTINO_ABS="$(ruta_fisica "$BACKUP_DIR")"
if [ -n "$REPO" ]; then
  case "$DESTINO_ABS/" in
    "$REPO"/*) falla "BACKUP_DIR está dentro del repo ($REPO); elige una carpeta privada fuera" ;;
  esac
fi
# pg_dump más viejo que el servidor (PostgreSQL 17 en Supabase) se niega
# a volcar; mejor decirlo aquí claro que con el error críptico de libpq.
if command -v pg_dump >/dev/null; then
  MAYOR_PG_DUMP="$(pg_dump --version | sed -n 's/.*PostgreSQL) \([0-9]*\).*/\1/p')"
  MAYOR_SERVIDOR="${BACKUP_PG_MAYOR_SERVIDOR:-17}"
  if [ -n "$MAYOR_PG_DUMP" ] && [ "$MAYOR_PG_DUMP" -lt "$MAYOR_SERVIDOR" ]; then
    [ "$DRY_RUN" = 1 ] || [ "$VERIFICAR" = 1 ] \
      || falla "pg_dump es de PostgreSQL $MAYOR_PG_DUMP y el servidor es $MAYOR_SERVIDOR: instala postgresql-client-$MAYOR_SERVIDOR"
    echo "AVISO: pg_dump $MAYOR_PG_DUMP < servidor $MAYOR_SERVIDOR; el backup real fallaría." >&2
  fi
fi

# --verificar: integridad del backup ya hecho, sin tocar la red ni secretos.
if [ "$VERIFICAR" = 1 ]; then
  CARPETA="${2:-}"
  if [ -z "$CARPETA" ]; then
    CARPETA="$(find "$DESTINO_ABS" -maxdepth 1 -type d -name 'supabase-*' \
      ! -name '*.parcial' | sort | tail -1)"
  fi
  [ -n "$CARPETA" ] && [ -d "$CARPETA" ] || falla "no hay backup que verificar en $DESTINO_ABS"
  [ -L "$CARPETA" ] && falla "$CARPETA es un enlace simbólico; no se verifica"
  for f in esquema.sql datos.dump datos.listado.txt SHA256SUMS; do
    [ -s "$CARPETA/$f" ] || falla "falta o está vacío: $CARPETA/$f"
  done
  ( cd "$CARPETA" && sha256sum -c SHA256SUMS >/dev/null ) \
    || falla "SHA256SUMS no cuadra en $CARPETA"
  command -v pg_restore >/dev/null \
    || falla "falta pg_restore para listar el volcado"
  pg_restore --list "$CARPETA/datos.dump" >/dev/null \
    || falla "datos.dump no se puede listar con pg_restore"
  echo "Backup verificado: $CARPETA (SHA256SUMS OK, volcado listable)"
  exit 0
fi

# Sin credenciales de Storage el backup quedaría incompleto: error salvo
# que se acepte a propósito con BACKUP_SIN_STORAGE=1.
if [ -z "$URL_STORAGE" ] || [ -z "$CLAVE_STORAGE" ]; then
  if [ "${BACKUP_SIN_STORAGE:-}" != 1 ]; then
    [ "$DRY_RUN" = 1 ] \
      || falla "faltan SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY: sin Storage el backup es incompleto (o BACKUP_SIN_STORAGE=1 a propósito)"
    echo "AVISO: sin credenciales de Storage; el backup real fallaría sin BACKUP_SIN_STORAGE=1." >&2
  fi
fi

[ "$DRY_RUN" = 1 ] || mkdir -p "$DESTINO_ABS"

SELLO="$(date +%Y%m%d-%H%M%S)"
SALIDA="$DESTINO_ABS/supabase-$SELLO"
echo "Destino: $SALIDA"

if [ "$DRY_RUN" = 1 ]; then
  echo "Dry-run: requisitos OK. Se haría pg_dump de public+auth y descarga de Storage si hay SUPABASE_URL y clave de servicio."
  exit 0
fi

# Sin -p y rechazando enlaces: un supabase-<sello> preplantado como symlink
# redirigiría la escritura fuera del destino comprobado. Se escribe en
# .parcial y se renombra al final: un fallo a mitad no deja una carpeta
# que parezca un backup bueno, y el trap la limpia.
[ -L "$SALIDA" ] && falla "$SALIDA es un enlace simbólico; no se escribe ahí"
[ -e "$SALIDA" ] && falla "$SALIDA ya existe; espera un segundo y reintenta"
PARCIAL="$SALIDA.parcial"
[ -L "$PARCIAL" ] && falla "$PARCIAL es un enlace simbólico; no se escribe ahí"
mkdir "$PARCIAL"
trap 'rm -rf "$PARCIAL"' EXIT
SALIDA_FINAL="$SALIDA"
SALIDA="$PARCIAL"

# Esquema legible (para diff) y volcado restaurable con datos.
# auth va incluido porque perfiles.id referencia auth.users: sin esos
# usuarios, la restauración de perfiles falla por la FK.
pg_dump_seguro --schema=public --schema-only \
  --no-owner --no-privileges -f "$SALIDA/esquema.sql"
pg_dump_seguro --schema=public --schema=auth \
  --format=custom --no-owner -f "$SALIDA/datos.dump"

# Verificación mínima: el volcado se puede listar.
pg_restore --list "$SALIDA/datos.dump" > "$SALIDA/datos.listado.txt"

# Storage (buckets catalogo y fotos) si hay credenciales en el entorno.
if [ -n "$URL_STORAGE" ] && [ -n "$CLAVE_STORAGE" ]; then
  SUPABASE_URL="$URL_STORAGE" SUPABASE_SERVICE_ROLE_KEY="$CLAVE_STORAGE" \
    python3 "$(dirname "$0")/descargar-storage.py" "$SALIDA/storage"
else
  echo "AVISO: sin SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY no se descarga Storage." >&2
fi

( cd "$SALIDA" && find . -type f ! -name SHA256SUMS -exec sha256sum {} + > SHA256SUMS )
for f in esquema.sql datos.dump datos.listado.txt SHA256SUMS; do
  [ -s "$SALIDA/$f" ] || falla "quedó vacío: $f; no se da por bueno el backup"
done

# Solo ahora es un backup: renombrado atómico dentro del mismo destino.
mv "$PARCIAL" "$SALIDA_FINAL"
trap - EXIT
SALIDA="$SALIDA_FINAL"

# Retención: borrar solo carpetas supabase-* más viejas que N días
# (las .parcial abandonadas también caducan por la misma regla).
RETENCION="${BACKUP_RETENCION_DIAS:-30}"
find "$DESTINO_ABS" -maxdepth 1 -type d -name 'supabase-*' \
  -mtime "+$RETENCION" -exec rm -rf {} +

echo "Backup listo: $SALIDA"
echo "Recuerda: prueba de restauración mensual en un proyecto desechable (ver README-backup.md)."
