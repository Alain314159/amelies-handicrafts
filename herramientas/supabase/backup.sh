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
#
# Uso:  SUPABASE_DB_URL=... BACKUP_DIR=~/backups/amelies ./backup.sh
#       ./backup.sh --dry-run   (comprueba requisitos sin copiar nada)
#
# El backup contiene correos y hashes de auth.users: tratarlo como privado,
# cifrar el disco/carpeta destino y no subirlo a ningún repo público.
set -euo pipefail
umask 077

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

falla() { echo "ERROR: $*" >&2; exit 1; }

[ -n "${SUPABASE_DB_URL:-}" ] || falla "falta SUPABASE_DB_URL en el entorno"
[ -n "${BACKUP_DIR:-}" ] || falla "falta BACKUP_DIR en el entorno"

# Los secretos dejan de estar exportados: así ningún proceso hijo los hereda
# en su entorno (visible en /proc/<pid>/environ) y la URL con contraseña
# jamás viaja como argumento (visible en ps). Se pasan solo donde hacen
# falta: la URL al ayudante que la trocea en variables libpq y la clave de
# servicio solo a descargar-storage.py.
DB_URL="$SUPABASE_DB_URL"; unset SUPABASE_DB_URL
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
if u.scheme not in ("postgres", "postgresql") or not u.hostname:
    sys.exit("ERROR: SUPABASE_DB_URL no es una URL postgres:// válida")
entorno = dict(os.environ)
entorno["PGHOST"] = u.hostname
entorno["PGPORT"] = str(u.port or 5432)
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
if ! command -v pg_dump >/dev/null || ! command -v pg_restore >/dev/null; then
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
[ "$DRY_RUN" = 1 ] || mkdir -p "$DESTINO_ABS"

SELLO="$(date +%Y%m%d-%H%M%S)"
SALIDA="$DESTINO_ABS/supabase-$SELLO"
echo "Destino: $SALIDA"

if [ "$DRY_RUN" = 1 ]; then
  echo "Dry-run: requisitos OK. Se haría pg_dump de public+auth y descarga de Storage si hay SUPABASE_URL y clave de servicio."
  exit 0
fi

# Sin -p y rechazando enlaces: un supabase-<sello> preplantado como symlink
# redirigiría la escritura fuera del destino comprobado.
[ -L "$SALIDA" ] && falla "$SALIDA es un enlace simbólico; no se escribe ahí"
mkdir "$SALIDA"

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

# Retención: borrar solo carpetas supabase-* más viejas que N días.
RETENCION="${BACKUP_RETENCION_DIAS:-30}"
find "$DESTINO_ABS" -maxdepth 1 -type d -name 'supabase-*' \
  -mtime "+$RETENCION" -exec rm -rf {} +

echo "Backup listo: $SALIDA"
echo "Recuerda: prueba de restauración mensual en un proyecto desechable (ver README-backup.md)."
