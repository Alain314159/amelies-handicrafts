#!/usr/bin/env python3
"""Descarga los buckets de Supabase Storage a una carpeta local (#11).

Credenciales solo por entorno, nunca en el repo ni como argumentos:
  SUPABASE_URL               p. ej. https://<ref>.supabase.co
  SUPABASE_SERVICE_ROLE_KEY  clave de servicio (salta RLS: tratarla como
                             secreto máximo; no imprimirla jamás)

Uso: descargar-storage.py <carpeta-destino>
Solo biblioteca estándar. Lista paginada por carpeta y descarga cada objeto
con protección contra rutas que escapen del destino.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

BUCKETS = ("catalogo", "fotos")


def pedir(base, clave, ruta, datos=None):
    req = urllib.request.Request(
        base + ruta,
        data=json.dumps(datos).encode() if datos is not None else None,
        headers={
            "apikey": clave,
            "Authorization": f"Bearer {clave}",
            "Content-Type": "application/json",
        },
        method="POST" if datos is not None else "GET",
    )
    # Reintentos con espera: un corte de red a mitad no debe tumbar todo
    # el backup. 4xx no se reintenta (es un error nuestro, no transitorio).
    for intento in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code < 500 or intento == 2:
                raise
        except urllib.error.URLError:
            if intento == 2:
                raise
        time.sleep(2 ** intento)


def listar(base, clave, bucket, prefijo=""):
    """Nombres de objeto bajo un prefijo, recorriendo subcarpetas."""
    objetos, desplazamiento = [], 0
    while True:
        lote = json.loads(pedir(
            base, clave, f"/storage/v1/object/list/{bucket}",
            {"prefix": prefijo, "limit": 100, "offset": desplazamiento,
             "sortBy": {"column": "name", "order": "asc"}},
        ))
        if not lote:
            return objetos
        for entrada in lote:
            nombre = entrada["name"]
            ruta = f"{prefijo}{nombre}" if not prefijo else f"{prefijo}/{nombre}"
            if entrada.get("id") is None:  # carpeta
                objetos.extend(listar(base, clave, bucket, ruta))
            else:
                objetos.append(ruta)
        desplazamiento += len(lote)
        if len(lote) < 100:
            return objetos


def destino_seguro(raiz, bucket, objeto):
    destino = os.path.realpath(os.path.join(raiz, bucket, objeto))
    if not destino.startswith(os.path.realpath(os.path.join(raiz, bucket)) + os.sep):
        raise ValueError(f"ruta fuera del destino: {objeto!r}")
    return destino


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    base = os.environ.get("SUPABASE_URL", "").rstrip("/")
    clave = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base or not clave:
        print("ERROR: faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno",
              file=sys.stderr)
        return 1
    raiz = sys.argv[1]
    total = 0
    for bucket in BUCKETS:
        for objeto in listar(base, clave, bucket):
            destino = destino_seguro(raiz, bucket, objeto)
            os.makedirs(os.path.dirname(destino), exist_ok=True)
            datos = pedir(base, clave,
                          f"/storage/v1/object/{bucket}/{urllib.request.quote(objeto)}")
            # Escritura atómica: un corte no deja una foto a medias con
            # nombre bueno dentro del backup.
            parcial = destino + ".parcial"
            with open(parcial, "wb") as f:
                f.write(datos)
            os.replace(parcial, destino)
            total += 1
        print(f"{bucket}: descargado")
    print(f"Storage: {total} objetos en {raiz}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
