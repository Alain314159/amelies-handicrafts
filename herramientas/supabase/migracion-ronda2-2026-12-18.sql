-- Migración ronda 2 (Enjambre, 2026-12-18; revisada en ronda 3: RPC
-- solo-admin en vez de grant de email) — LISTA PARA APLICAR, NO APLICADA.
--
-- La aplica el líder tras revisar, como UN SOLO script (va en transacción:
-- si algo falla, no se aplica nada). Antes: backup (herramientas/supabase/
-- backup.sh). Después: re-exportar schema.sql con consultas-esquema.sql y
-- actualizar docs/supabase-esquema.md. El panel con campo Instagram (#67)
-- solo se despliega DESPUÉS de aplicar esto (sin las columnas, guardar una
-- pieza con video falla).
--
-- Qué cierra:
--   #2  CHECK de slug en me_gusta.pieza y comentarios.pieza (+ slug de
--       productos/eventos) y CHECK de formato en perfiles.email.
--   #8  perfiles.email atado al correo del JWT al crear el perfil
--       (la auto-insignia ya era imposible: sin grant de insert en es_taller).
--   #9  respuesta_a validada por trigger: padre raíz, público y de la misma
--       pieza/evento (estado y evento cerrado ya estaban protegidos).
--   #14 Guardia de último admin en BD (trigger; ni service_role puede
--       borrar el último sin desactivar el trigger a propósito).
--   #23 @usuarios reservados + unicidad insensible a mayúsculas.
--   #27 Filtro por palabra completa, comodines escapados, palabra >= 3.
--   #28 Sin DDL: el autor sigue viendo su comentario en revisión y el
--       conteo solo cuenta públicos; estado ya es legible por el autor,
--       así que la salida es etiquetarlo «en revisión» en la tienda (app).
--       Aquí solo queda documentado en el comentario de la columna.
--   #15/#17 RPC perfiles_admin() solo-admin (ronda 3: sustituye al grant
--       select(email) a authenticated de la ronda 2, que con la política
--       perfiles_lectura using(true) habría expuesto TODOS los correos a
--       cualquier cuenta logueada). Sin grant de columna: email sigue
--       ilegible por PostgREST para anon y authenticated; solo un admin
--       (es_admin()) obtiene id/usuario/email/creado_en/es_taller vía
--       POST /rest/v1/rpc/perfiles_admin con cuerpo {}. Cambio de panel
--       necesario (fuera de esta zona, tras aplicar la migración):
--       sustituir la consulta perfiles?select=...,email por esa RPC y
--       conservar el fallback sin email si la RPC falla.
--   #67 Columnas productos.video / video_texto con CHECK de Instagram https.
--   Extra del estado ronda 1: grants de las vistas de conteos a solo select
--       y EXECUTE retirado de las funciones que solo usan triggers.
--
-- Preflight: si los datos actuales violan alguna regla nueva, la migración
-- aborta con el conteo (sin volcar datos) y no aplica nada; se corrigen los
-- datos a mano y se reintenta. Es re-ejecutable: guardas en constraints,
-- columnas, índice, políticas y triggers.

begin;
set local lock_timeout = '10s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------- preflight
do $$
declare
  n bigint;
  reservados constant text[] := array[
    'admin','administrador','administradora','amelie','amelies',
    'amelies-handicrafts','amelies_handicrafts','amelies.handicrafts',
    'taller','soporte','support','sistema','system','moderador','moderadora',
    'oficial','root','null','undefined','anon','anonymous','usuario','user',
    'tienda','catalogo','pedidos','ventas','contacto','info','ayuda','help',
    'staff','equipo','muse'];
begin
  select count(*) into n from public.me_gusta
   where pieza !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(pieza) > 80;
  if n > 0 then raise exception 'preflight #2: % filas en me_gusta con pieza no-slug', n; end if;

  select count(*) into n from public.comentarios
   where pieza is not null
     and (pieza !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(pieza) > 80);
  if n > 0 then raise exception 'preflight #2: % comentarios con pieza no-slug', n; end if;

  select count(*) into n from public.productos
   where slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or categoria_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$';
  if n > 0 then raise exception 'preflight #2: % productos con slug no válido', n; end if;

  select count(*) into n from public.eventos
   where slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$';
  if n > 0 then raise exception 'preflight #2: % eventos con slug no válido', n; end if;

  select count(*) into n from public.perfiles
   where email <> lower(email)
      or email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$';
  if n > 0 then raise exception 'preflight #2/#8: % perfiles con email no válido o con mayúsculas', n; end if;

  select count(*) into n from (
    select lower(usuario) from public.perfiles group by 1 having count(*) > 1
  ) dup;
  if n > 0 then raise exception 'preflight #23: % @usuarios duplicados sin distinguir mayúsculas', n; end if;

  select count(*) into n from public.perfiles
   where lower(usuario) = any (reservados);
  if n > 0 then raise exception 'preflight #23: % perfiles usan un @usuario reservado; decidir a mano', n; end if;

  select count(*) into n from public.palabras_filtro
   where char_length(btrim(palabra)) < 3;
  if n > 0 then raise exception 'preflight #27: % palabras del filtro de menos de 3 letras', n; end if;

  select count(*) into n
    from public.comentarios c
    join public.comentarios p on p.id = c.respuesta_a
   where p.respuesta_a is not null
      or p.pieza is distinct from c.pieza
      or p.evento_id is distinct from c.evento_id;
  if n > 0 then raise exception 'preflight #9: % respuestas cruzadas o anidadas ya existentes', n; end if;
end $$;

-- ------------------------------------------------- #67 columnas de video
alter table public.productos add column if not exists video text;
alter table public.productos add column if not exists video_texto text;

-- ------------------------------------------------------------- constraints
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'me_gusta_pieza_slug_check') then
    alter table public.me_gusta add constraint me_gusta_pieza_slug_check
      check (pieza ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(pieza) <= 80);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'comentarios_pieza_slug_check') then
    alter table public.comentarios add constraint comentarios_pieza_slug_check
      check (pieza is null or (pieza ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(pieza) <= 80));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'productos_slug_check') then
    alter table public.productos add constraint productos_slug_check
      check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
             and categoria_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'eventos_slug_check') then
    alter table public.eventos add constraint eventos_slug_check
      check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'perfiles_email_check') then
    alter table public.perfiles add constraint perfiles_email_check
      check (email = lower(email)
             and email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'perfiles_usuario_reservado_check') then
    alter table public.perfiles add constraint perfiles_usuario_reservado_check
      check (lower(usuario) not in (
        'admin','administrador','administradora','amelie','amelies',
        'amelies-handicrafts','amelies_handicrafts','amelies.handicrafts',
        'taller','soporte','support','sistema','system','moderador','moderadora',
        'oficial','root','null','undefined','anon','anonymous','usuario','user',
        'tienda','catalogo','pedidos','ventas','contacto','info','ayuda','help',
        'staff','equipo','muse'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'palabras_filtro_longitud_check') then
    alter table public.palabras_filtro add constraint palabras_filtro_longitud_check
      check (char_length(btrim(palabra)) >= 3);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'productos_video_check') then
    alter table public.productos add constraint productos_video_check
      check (video is null
             or (char_length(video) <= 300
                 and video ~ '^https://(www\.)?instagram\.com/[^[:space:]]+$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'productos_video_texto_check') then
    alter table public.productos add constraint productos_video_texto_check
      check (video_texto is null or char_length(video_texto) <= 80);
  end if;
end $$;

-- #23 unicidad insensible a mayúsculas (la unique exacta se queda)
create unique index if not exists perfiles_usuario_lower_key
  on public.perfiles (lower(usuario));

-- ------------------------------------------- #8 email atado al JWT al crear
-- crear_perfil() (trigger en auth.users, SECURITY DEFINER) ya guarda
-- lower(new.email); esto cierra la vía manual por PostgREST.
drop policy if exists perfiles_crear on public.perfiles;
create policy perfiles_crear on public.perfiles for insert to authenticated
  with check (
    id = (select auth.uid())
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- --------------------------- #15/#17 correos solo para admin, vía RPC
-- Nada de grant select(email): perfiles_lectura es using(true), así que
-- ese grant expondría el correo de todos los perfiles a cualquier cuenta
-- autenticada. Se revoca por si una versión anterior de esta migración
-- llegó a aplicarse, y el panel lee los correos solo por esta RPC.
revoke select (email) on public.perfiles from public, anon, authenticated;

create or replace function public.perfiles_admin()
 returns table (id uuid, usuario text, email text,
                creado_en timestamptz, es_taller boolean)
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.es_admin() then
    raise exception 'solo un admin puede ver los correos de los perfiles'
      using errcode = 'insufficient_privilege';
  end if;
  return query
    select p.id, p.usuario, p.email, p.creado_en, p.es_taller
      from public.perfiles p
     order by p.creado_en desc;
end $function$;

comment on function public.perfiles_admin() is
  'Perfiles con email, solo si es_admin(). La usa el panel vía '
  'POST /rest/v1/rpc/perfiles_admin; perfiles.email no tiene grant '
  'de select para anon ni authenticated (#15/#17).';

revoke execute on function public.perfiles_admin()
  from public, anon;
grant execute on function public.perfiles_admin()
  to authenticated;

-- ------------------------------------------------- #9 validar respuesta_a
create or replace function public.validar_respuesta_comentario()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  padre public.comentarios%rowtype;
begin
  if new.respuesta_a is null then
    return new;
  end if;
  if new.id is not null and new.respuesta_a = new.id then
    raise exception 'un comentario no puede responderse a sí mismo'
      using errcode = 'check_violation';
  end if;
  select * into padre from public.comentarios where id = new.respuesta_a;
  if not found then
    raise exception 'el comentario padre no existe'
      using errcode = 'foreign_key_violation';
  end if;
  if padre.respuesta_a is not null then
    raise exception 'solo se responde a comentarios raíz'
      using errcode = 'check_violation';
  end if;
  if padre.estado <> 'publico' then
    raise exception 'no se puede responder a un comentario no público'
      using errcode = 'check_violation';
  end if;
  if padre.pieza is distinct from new.pieza
     or padre.evento_id is distinct from new.evento_id then
    raise exception 'la respuesta debe ser de la misma pieza/evento que el padre'
      using errcode = 'check_violation';
  end if;
  return new;
end $function$;

drop trigger if exists validar_respuesta on public.comentarios;
create trigger validar_respuesta
  before insert or update of respuesta_a, pieza, evento_id
  on public.comentarios
  for each row execute function public.validar_respuesta_comentario();

-- ---------------------------------------------- #14 guardia de último admin
create or replace function public.proteger_ultimo_admin()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  -- Serializa borrados concurrentes: dos admins borrándose a la vez no
  -- pueden dejar la tabla a cero viendo ambos «quedan 2».
  perform pg_advisory_xact_lock(hashtext('amelies-admins-ultimo'));
  if (select count(*) from public.admins) <= 1 then
    raise exception 'no se puede borrar el último admin'
      using errcode = 'check_violation';
  end if;
  return old;
end $function$;

drop trigger if exists proteger_ultimo_admin on public.admins;
create trigger proteger_ultimo_admin
  before delete on public.admins
  for each row execute function public.proteger_ultimo_admin();

-- ------------------------------------- #27 filtro por palabra completa
-- Antes: LIKE '%palabra%' («puta» retenía «computadora», % y _ eran
-- comodines). Ahora: límites de palabra sobre el texto normalizado y la
-- palabra escapada para regex. Las frases con espacios siguen valiendo.
create or replace function public.aplicar_filtro()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n text := public.normalizar(new.texto);
begin
  if exists (
    select 1 from public.palabras_filtro pf
    where n ~ ('(^|[^a-z0-9])'
               || regexp_replace(public.normalizar(btrim(pf.palabra)),
                                 '([.^$*+?()\[\]{}|\\])', '\\\1', 'g')
               || '([^a-z0-9]|$)')
  ) then
    new.estado := 'revision';
  else
    new.estado := 'publico';
  end if;
  return new;
end $function$;

-- ------------------------------------------------- #28 documentado, sin DDL
comment on column public.comentarios.estado is
  'publico | revision | oculto. El autor ve su comentario en revision ('
  'etiquetarlo «en revisión» en la tienda); conteos_comentarios solo '
  'cuenta publico. Ver docs/supabase-esquema.md #28.';

-- ------------------------------- endurecer vistas y funciones de trigger
revoke all on public.conteos_comentarios, public.conteos_me_gusta
  from anon, authenticated;
grant select on public.conteos_comentarios, public.conteos_me_gusta
  to anon, authenticated;

-- Solo las invocan triggers; fuera de la API RPC. es_admin(),
-- puede_comentar() y normalizar() conservan EXECUTE: las usan las
-- políticas RLS y las constraints al escribir.
revoke execute on function public.aplicar_filtro(),
  public.crear_perfil(), public.marcar_taller(),
  public.validar_respuesta_comentario(), public.proteger_ultimo_admin()
  from public, anon, authenticated;

-- ------------------------------------------------------------ verificación
select 'migracion-ronda2 aplicada' as resultado,
       (select count(*) from pg_constraint
         where conname like '%_check' and connamespace = 'public'::regnamespace)
         as checks_public,
       (select count(*) from pg_trigger
         where tgrelid in ('public.comentarios'::regclass, 'public.admins'::regclass)
           and not tgisinternal) as triggers_comentarios_admins,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'productos'
                  and column_name = 'video') as productos_video,
       -- Debe salir false/false/true: email ilegible por grant y RPC
       -- ejecutable solo por authenticated (y dentro, solo admin).
       has_column_privilege('authenticated', 'public.perfiles',
                            'email', 'select') as email_para_autenticados,
       has_column_privilege('anon', 'public.perfiles',
                            'email', 'select') as email_para_anon,
       has_function_privilege('authenticated',
                              'public.perfiles_admin()', 'execute')
         as rpc_perfiles_admin;

commit;
