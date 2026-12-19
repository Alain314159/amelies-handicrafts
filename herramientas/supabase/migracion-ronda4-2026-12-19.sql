-- Migración ronda 4 (Enjambre, 2026-12-19) — LISTA PARA APLICAR, NO APLICADA.
--
-- La aplica el líder tras revisar, como UN SOLO script (va en transacción:
-- si algo falla, no se aplica nada). Antes: backup real con
-- herramientas/supabase/backup.sh (ver README-backup.md). Después:
-- re-exportar schema.sql con consultas-esquema.sql y actualizar
-- docs/supabase-esquema.md. La migración de ronda 2 ya está aplicada en
-- producción; esta parte de ese estado y es re-ejecutable.
--
-- Qué cierra:
--   #26 Dedupe + rate-limit en servidor al insertar comentarios: mismo
--       autor + misma pieza/evento + mismo texto normalizado en 60 s se
--       rechaza (unique_violation), y se refuerza el límite que ya tenía
--       puede_comentar() en RLS (10/hora, 30/día) añadiendo ráfaga de
--       5/minuto, todo en un trigger que serializa por autor con advisory
--       lock (sin carrera entre dos inserciones simultáneas) y fuerza
--       creado_en = clock_timestamp() (el cliente ya no puede mandar una
--       fecha pasada para esquivar los límites).
--   #64 RPC borrar_restos_pieza(p_slug): solo admin; borra me_gusta y
--       comentarios de ese slug y devuelve cuántos borró de cada tabla,
--       para que borrar/recrear una pieza no herede corazones ni
--       comentarios ajenos. NO borra la fila de productos: eso lo sigue
--       haciendo el panel; el orden recomendado es llamar a esta RPC y,
--       con los conteos a la vista, borrar la pieza.
--   #63 Eventos con borrador, cupo y fecha de cierre: estado admite
--       'borrador' y nace en borrador (crear ya no publica), columnas
--       cupo (entero positivo o null = sin cupo) y cierra_en (posterior
--       a creado_en o null = sin fecha), lectura pública solo de
--       abierto/cerrado (el borrador solo lo ve un admin) y comentarios
--       solo si el evento está abierto y cierra_en no ha pasado. El cupo
--       es de gestión/visible (p. ej. 20 cajitas): no limita comentarios,
--       porque los pedidos van por WhatsApp, no por comentario.
--   #71 RPC borrar_mi_cuenta(): la persona autenticada borra su propia
--       cuenta de verdad (perfil, comentarios y me_gusta por cascada, y
--       el usuario de auth.users), sin pedirlo por WhatsApp ni depender
--       de que un admin verifique quién es. Si es admin y es el único,
--       se niega (antes hay que dar acceso a otra cuenta); si hay más
--       admins, también quita su correo de admins para que volver a
--       entrar con el mismo Google no recupere el acceso. El cliente
--       debe cerrar la sesión local tras llamarla: el JWT ya emitido
--       caduca solo, pero sin perfil ni usuario ya no puede comentar
--       ni dar me gusta (FK a perfiles).
--
-- Uso desde la app/panel (PostgREST, con la sesión de la persona):
--   POST /rest/v1/rpc/borrar_restos_pieza   {"p_slug": "<slug>"}
--   POST /rest/v1/rpc/borrar_mi_cuenta      {}
-- Ambas exigen rol authenticated y revocan EXECUTE a public/anon; dentro,
-- borrar_restos_pieza exige es_admin() y borrar_mi_cuenta solo actúa
-- sobre auth.uid(), nunca sobre un id que mande el cliente.

begin;
set local lock_timeout = '10s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------- preflight
do $$
declare n bigint;
begin
  -- #63: si ya hubiera eventos, ninguno puede violar el CHECK nuevo de
  -- estado (abierto/cerrado siguen valiendo; esto solo detecta basura).
  select count(*) into n from public.eventos
   where estado not in ('borrador', 'abierto', 'cerrado');
  if n > 0 then
    raise exception 'preflight #63: % eventos con estado desconocido', n;
  end if;
end $$;

-- ------------------------------------------- #26 dedupe + rate-limit servidor
create or replace function public.limitar_comentarios()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  ahora timestamptz := clock_timestamp();
  -- Sin acentos, mayúsculas ni puntuación: «¡Hermoso!» y «hermoso»
  -- cuentan como el mismo texto a efectos de duplicado.
  texto_norm text := btrim(regexp_replace(
    public.normalizar(new.texto), '[^a-z0-9]+', ' ', 'g'));
begin
  -- La fecha la pone el servidor: con creado_en del cliente se podían
  -- esquivar la ventana de dedupe y los límites por hora/día.
  new.creado_en := ahora;

  -- Serializa las inserciones del mismo autor: dos Enter a la vez (o dos
  -- pestañas) no pueden colarse viendo ambas «no hay duplicado».
  perform pg_advisory_xact_lock(
    hashtextextended('amelies-comentarios-' || new.autor_id::text, 0));

  -- Dedupe: mismo autor, misma pieza/evento, mismo padre y mismo texto
  -- normalizado (sin acentos ni mayúsculas ni espacios de más) en 60 s.
  if texto_norm <> '' and exists (
    select 1 from public.comentarios c
     where c.autor_id = new.autor_id
       and c.pieza is not distinct from new.pieza
       and c.evento_id is not distinct from new.evento_id
       and c.respuesta_a is not distinct from new.respuesta_a
       and c.creado_en > ahora - interval '60 seconds'
       and btrim(regexp_replace(public.normalizar(c.texto),
                                '[^a-z0-9]+', ' ', 'g')) = texto_norm
  ) then
    raise exception 'comentario duplicado: ya publicaste ese texto hace menos de un minuto'
      using errcode = 'unique_violation';
  end if;

  -- Rate-limit en servidor (el admin que modera/responde no queda
  -- frenado; el dedupe de arriba sí le aplica, es el mismo accidente).
  if not public.es_admin() then
    if (select count(*) from public.comentarios
         where autor_id = new.autor_id
           and creado_en > ahora - interval '1 minute') >= 5
       or (select count(*) from public.comentarios
            where autor_id = new.autor_id
              and creado_en > ahora - interval '1 hour') >= 10
       or (select count(*) from public.comentarios
            where autor_id = new.autor_id
              and creado_en > ahora - interval '1 day') >= 30 then
      raise exception 'demasiados comentarios seguidos: espera un poco y vuelve a intentarlo'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end $function$;

comment on function public.limitar_comentarios() is
  'Trigger de comentarios (#26): fuerza creado_en del servidor, rechaza '
  'duplicados del mismo autor/pieza/texto en 60 s y limita a 5/min, '
  '10/hora y 30/día (admin exento del límite, no del dedupe).';

-- El nombre ordena los BEFORE INSERT alfabéticamente: limitar_comentarios
-- va antes que validar_respuesta y después de filtro_comentarios, sin
-- depender de ninguno de los dos.
drop trigger if exists limitar_comentarios on public.comentarios;
create trigger limitar_comentarios
  before insert on public.comentarios
  for each row execute function public.limitar_comentarios();

-- ------------------------------------- #64 borrar restos de una pieza (admin)
create or replace function public.borrar_restos_pieza(p_slug text)
 returns table (me_gusta_borrados integer, comentarios_borrados integer)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n_me_gusta integer;
  n_comentarios integer;
begin
  if not public.es_admin() then
    raise exception 'solo un admin puede borrar los restos de una pieza'
      using errcode = 'insufficient_privilege';
  end if;
  if p_slug is null
     or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(p_slug) > 80 then
    raise exception 'slug no válido: %', coalesce(p_slug, '(null)')
      using errcode = 'check_violation';
  end if;

  delete from public.me_gusta where pieza = p_slug;
  get diagnostics n_me_gusta = row_count;

  -- Las respuestas caen por la FK respuesta_a ON DELETE CASCADE.
  delete from public.comentarios where pieza = p_slug;
  get diagnostics n_comentarios = row_count;

  return query select n_me_gusta, n_comentarios;
end $function$;

comment on function public.borrar_restos_pieza(text) is
  'Solo admin (#64): borra me_gusta y comentarios del slug y devuelve '
  'los conteos. No borra la fila de productos; eso lo hace el panel. '
  'POST /rest/v1/rpc/borrar_restos_pieza {"p_slug": "..."}.';

revoke execute on function public.borrar_restos_pieza(text)
  from public, anon;
grant execute on function public.borrar_restos_pieza(text)
  to authenticated;

-- --------------------------------- #63 eventos: borrador, cupo y cierra_en
alter table public.eventos add column if not exists cupo integer;
alter table public.eventos add column if not exists cierra_en timestamptz;

-- Estado con borrador. Se sustituye el CHECK anterior (abierto/cerrado)
-- por el nuevo; soltar y recrear es re-ejecutable y revalida las filas.
alter table public.eventos drop constraint if exists eventos_estado_check;
alter table public.eventos add constraint eventos_estado_check
  check (estado in ('borrador', 'abierto', 'cerrado'));

-- Crear un evento ya no lo publica: nace en borrador y el panel lo abre
-- cuando esté listo.
alter table public.eventos alter column estado set default 'borrador';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'eventos_cupo_check'
                    and conrelid = 'public.eventos'::regclass) then
    alter table public.eventos add constraint eventos_cupo_check
      check (cupo is null or (cupo >= 1 and cupo <= 100000));
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'eventos_cierra_en_check'
                    and conrelid = 'public.eventos'::regclass) then
    alter table public.eventos add constraint eventos_cierra_en_check
      check (cierra_en is null or cierra_en > creado_en);
  end if;
end $$;

comment on column public.eventos.estado is
  'borrador | abierto | cerrado. Nace en borrador; el borrador solo lo '
  've un admin (RLS), abierto/cerrado son públicos (#63).';
comment on column public.eventos.cupo is
  'Cupo de gestión visible (p. ej. 20 cajitas) o null sin cupo. No '
  'limita comentarios: los pedidos van por WhatsApp (#63).';
comment on column public.eventos.cierra_en is
  'Fecha/hora de cierre programado o null. Pasada esa hora no se puede '
  'comentar aunque el estado siga abierto (#63).';

-- Lectura pública solo de abierto/cerrado; el borrador, solo admin.
drop policy if exists eventos_lectura on public.eventos;
create policy eventos_lectura on public.eventos for select to public
  using (estado in ('abierto', 'cerrado') or public.es_admin());

-- Comentar en un evento exige abierto y que cierra_en no haya pasado
-- (antes solo exigía abierto; el resto de la política no cambia).
drop policy if exists comentarios_publicar on public.comentarios;
create policy comentarios_publicar on public.comentarios for insert to public
  with check (
    autor_id = (select auth.uid())
    and public.puede_comentar()
    and (evento_id is null or exists (
      select 1 from public.eventos e
       where e.id = comentarios.evento_id
         and e.estado = 'abierto'
         and (e.cierra_en is null or e.cierra_en > now())
    ))
  );

-- ------------------------------------------- #71 borrar mi cuenta (la propia)
create or replace function public.borrar_mi_cuenta()
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  yo uuid := auth.uid();
  mi_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if yo is null then
    raise exception 'hay que entrar con tu cuenta para borrarla'
      using errcode = 'insufficient_privilege';
  end if;

  -- Si quien se borra es admin: con más admins, su correo sale también
  -- de admins (volver con el mismo Google no recupera el acceso); si es
  -- el único, no se borra nada hasta dar acceso a otra cuenta. El
  -- advisory lock es el mismo de proteger_ultimo_admin (ronda 2), así
  -- dos admins borrándose a la vez no dejan la tabla a cero.
  if mi_correo <> '' and exists (
       select 1 from public.admins where lower(email) = mi_correo) then
    perform pg_advisory_xact_lock(hashtext('amelies-admins-ultimo'));
    if (select count(*) from public.admins) <= 1 then
      raise exception 'eres el único admin: da acceso a otra cuenta antes de borrar la tuya'
        using errcode = 'check_violation';
    end if;
    delete from public.admins where lower(email) = mi_correo;
  end if;

  -- Perfil primero (comentarios y me_gusta caen por cascada) y después
  -- el usuario de Auth (sesiones e identidades caen por cascada en el
  -- esquema auth de Supabase). Sin perfil, un JWT aún no caducado ya no
  -- puede comentar ni dar me gusta: ambas FK apuntan a perfiles.
  delete from public.perfiles where id = yo;
  delete from auth.users where id = yo;
end $function$;

comment on function public.borrar_mi_cuenta() is
  'Borra la cuenta de quien llama (#71): perfil, comentarios, me_gusta '
  'y usuario de auth.users. Solo actúa sobre auth.uid(). El cliente '
  'debe cerrar la sesión local después. '
  'POST /rest/v1/rpc/borrar_mi_cuenta {}.';

revoke execute on function public.borrar_mi_cuenta()
  from public, anon;
grant execute on function public.borrar_mi_cuenta()
  to authenticated;

-- La función del trigger no es API: fuera de RPC.
revoke execute on function public.limitar_comentarios()
  from public, anon, authenticated;

-- ------------------------------------------------------------ verificación
select 'migracion-ronda4 aplicada' as resultado,
       -- true: el trigger de dedupe/rate-limit existe.
       exists (select 1 from pg_trigger
                where tgrelid = 'public.comentarios'::regclass
                  and tgname = 'limitar_comentarios'
                  and not tgisinternal) as trigger_limitar_comentarios,
       -- true/true: RPC ejecutables por authenticated (dentro mandan
       -- es_admin() y auth.uid()); false/false para anon.
       has_function_privilege('authenticated',
         'public.borrar_restos_pieza(text)', 'execute') as rpc_restos_admin,
       has_function_privilege('anon',
         'public.borrar_restos_pieza(text)', 'execute') as rpc_restos_anon,
       has_function_privilege('authenticated',
         'public.borrar_mi_cuenta()', 'execute') as rpc_borrar_cuenta,
       has_function_privilege('anon',
         'public.borrar_mi_cuenta()', 'execute') as rpc_borrar_cuenta_anon,
       -- 'borrador': los eventos nuevos nacen sin publicar.
       (select column_default from information_schema.columns
         where table_schema = 'public' and table_name = 'eventos'
           and column_name = 'estado') as eventos_estado_default,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'eventos'
                  and column_name = 'cupo') as eventos_cupo,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'eventos'
                  and column_name = 'cierra_en') as eventos_cierra_en,
       -- La política de lectura ya no es using(true): debe mencionar
       -- abierto/cerrado.
       (select qual from pg_policies
         where schemaname = 'public' and tablename = 'eventos'
           and policyname = 'eventos_lectura') as eventos_lectura_qual;

commit;
