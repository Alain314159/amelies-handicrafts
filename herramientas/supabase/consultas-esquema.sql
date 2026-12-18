-- Consultas de catálogo (solo lectura) con las que se exportó schema.sql
-- el 2026-12-18. Repetir tras cada migración y actualizar la foto.
-- Nunca seleccionar datos de usuarios ni claves: solo metadatos del esquema.

select table_name, table_type from information_schema.tables
 where table_schema = 'public' order by 1;

select table_name, column_name, data_type, is_nullable, column_default,
       is_identity, identity_generation
  from information_schema.columns
 where table_schema = 'public' order by table_name, ordinal_position;

select conrelid::regclass::text as tabla, conname, contype,
       pg_get_constraintdef(oid) as def
  from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2;

select tablename, indexname, indexdef from pg_indexes
 where schemaname = 'public' order by 1, 2;

select relname, relrowsecurity, relforcerowsecurity, relacl::text as acl
  from pg_class
 where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')
 order by 1;

-- Grants por columna (perfiles vive de esto; information_schema no los
-- muestra si quien consulta no es el dueño: usar attacl).
select c.relname as tabla, a.attname as columna, a.attacl::text as acl
  from pg_attribute a join pg_class c on c.oid = a.attrelid
 where c.relnamespace = 'public'::regnamespace
   and a.attacl is not null and a.attnum > 0 order by 1, 2;

select schemaname, tablename, policyname, permissive, roles::text, cmd,
       qual, with_check
  from pg_policies where schemaname in ('public', 'storage') order by 1, 2, 3;

select c.relname as vista, pg_get_viewdef(c.oid, true) as def,
       c.reloptions::text as opciones
  from pg_class c
 where c.relnamespace = 'public'::regnamespace and c.relkind = 'v';

-- information_schema.triggers oculta triggers ajenos: usar pg_trigger.
select n.nspname as esquema, c.relname as tabla, t.tgname,
       pg_get_triggerdef(t.oid) as def
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname in ('public', 'auth')
 order by 1, 2, 3;

select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer, p.proacl::text as acl,
       pg_get_functiondef(p.oid) as def
  from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1;

select id, name, public, file_size_limit, allowed_mime_types::text
  from storage.buckets order by 1;

select bucket_id, count(*) as objetos,
       coalesce(sum((metadata ->> 'size')::bigint), 0) as bytes
  from storage.objects group by 1 order by 1;
