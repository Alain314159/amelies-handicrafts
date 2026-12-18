-- Esquema real de Supabase (proyecto «General», ref cjquipvwiccvimfyujxw)
-- Exportado en SOLO LECTURA el 2026-12-18 vía Management API (query/read-only).
-- Sanitizado: sin datos, sin claves, sin correos. No ejecutar contra producción
-- sin revisión: es la foto versionada del esquema (#7), no una migración.
-- Re-exportar: ver docs/supabase-esquema.md y consultas-esquema.sql.
-- Nota: en un proyecto Supabase nuevo, los privilegios por defecto conceden
-- todo a anon/authenticated al crear tablas en public; por eso cada tabla
-- revoca primero y concede después solo lo que producción tiene hoy.

begin;

create table if not exists public.admins (
  email text not null,
  constraint admins_pkey PRIMARY KEY (email)
);

create table if not exists public.perfiles (
  id uuid not null,
  usuario text not null,
  email text not null,
  creado_en timestamptz default now() not null,
  es_taller boolean default false not null,
  constraint perfiles_pkey PRIMARY KEY (id),
  constraint perfiles_usuario_check CHECK ((usuario ~ '^[a-zA-Z0-9_.-]{3,24}$'::text)),
  constraint perfiles_usuario_key UNIQUE (usuario)
);
alter table public.perfiles add constraint perfiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

create table if not exists public.palabras_filtro (
  palabra text not null,
  constraint palabras_filtro_pkey PRIMARY KEY (palabra)
);

create table if not exists public.eventos (
  id bigint generated always as identity not null,
  slug text not null,
  titulo text not null,
  descripcion text default ''::text not null,
  imagen text,
  cta_texto text default 'Pedir por WhatsApp'::text not null,
  cta_mensaje text default ''::text not null,
  estado text default 'abierto'::text not null,
  creado_en timestamptz default now() not null,
  cerrado_en timestamptz,
  constraint eventos_estado_check CHECK ((estado = ANY (ARRAY['abierto'::text, 'cerrado'::text]))),
  constraint eventos_pkey PRIMARY KEY (id),
  constraint eventos_slug_key UNIQUE (slug)
);

create table if not exists public.productos (
  id bigint generated always as identity not null,
  slug text not null,
  titulo text not null,
  categoria_slug text not null,
  categoria_nombre text not null,
  descripcion text default ''::text not null,
  tamano text,
  foto_url text not null,
  activo boolean default true not null,
  creado_en timestamptz default now() not null,
  constraint productos_pkey PRIMARY KEY (id),
  constraint productos_slug_key UNIQUE (slug)
);

create table if not exists public.me_gusta (
  pieza text not null,
  usuario_id uuid not null,
  creado_en timestamptz default now() not null,
  constraint me_gusta_pkey PRIMARY KEY (pieza, usuario_id)
);
alter table public.me_gusta add constraint me_gusta_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES perfiles(id) ON DELETE CASCADE;

create table if not exists public.comentarios (
  id bigint generated always as identity not null,
  pieza text,
  evento_id bigint,
  autor_id uuid not null,
  texto text not null,
  estado text default 'publico'::text not null,
  creado_en timestamptz default now() not null,
  respuesta_a bigint,
  constraint comentarios_check CHECK (((pieza IS NOT NULL) <> (evento_id IS NOT NULL))),
  constraint comentarios_estado_check CHECK ((estado = ANY (ARRAY['publico'::text, 'oculto'::text, 'revision'::text]))),
  constraint comentarios_pkey PRIMARY KEY (id),
  constraint comentarios_texto_check CHECK (((char_length(texto) >= 2) AND (char_length(texto) <= 500)))
);
alter table public.comentarios add constraint comentarios_autor_id_fkey FOREIGN KEY (autor_id) REFERENCES perfiles(id) ON DELETE CASCADE;
alter table public.comentarios add constraint comentarios_evento_id_fkey FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE;
alter table public.comentarios add constraint comentarios_respuesta_a_fkey FOREIGN KEY (respuesta_a) REFERENCES comentarios(id) ON DELETE CASCADE;

-- Índices (los de PK/unique ya nacen con la constraint)
CREATE INDEX comentarios_autor_idx ON public.comentarios USING btree (autor_id, creado_en DESC);
CREATE INDEX comentarios_evento_idx ON public.comentarios USING btree (evento_id, estado, creado_en);
CREATE INDEX comentarios_pieza_idx ON public.comentarios USING btree (pieza, estado, creado_en);
CREATE INDEX comentarios_respuesta_idx ON public.comentarios USING btree (respuesta_a);

-- Funciones (tal cual producción; EXECUTE público por defecto de Postgres)
CREATE OR REPLACE FUNCTION public.aplicar_filtro()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := public.normalizar(new.texto);
begin
  if exists (
    select 1 from public.palabras_filtro pf
    where n like '%' || public.normalizar(pf.palabra) || '%'
  ) then
    new.estado := 'revision';
  else
    new.estado := 'publico';
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION public.crear_perfil()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ begin if coalesce(new.raw_user_meta_data ->> 'usuario','') <> '' then insert into public.perfiles (id, usuario, email) values (new.id, new.raw_user_meta_data ->> 'usuario', lower(new.email)); end if; return new; end $function$;
CREATE OR REPLACE FUNCTION public.es_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$function$;
CREATE OR REPLACE FUNCTION public.marcar_taller()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ begin if exists (select 1 from public.admins a where lower(a.email)=lower(new.email)) then new.es_taller := true; end if; return new; end; $function$;
CREATE OR REPLACE FUNCTION public.normalizar(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select translate(lower(coalesce(t, '')), 'áéíóúüñ', 'aeiouun')
$function$;
CREATE OR REPLACE FUNCTION public.puede_comentar()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    (select count(*) from public.comentarios
      where autor_id = auth.uid() and creado_en > now() - interval '1 hour') < 10
    and
    (select count(*) from public.comentarios
      where autor_id = auth.uid() and creado_en > now() - interval '1 day') < 30
$function$;

-- Triggers propios (solo 2; marcar_taller existe SIN trigger que la use)
CREATE TRIGGER al_registrarse AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION crear_perfil();
CREATE TRIGGER filtro_comentarios BEFORE INSERT ON public.comentarios FOR EACH ROW EXECUTE FUNCTION aplicar_filtro();

-- Vistas (sin security_invoker: leen como propietaria y saltan la RLS de la tabla base)
create or replace view public.conteos_comentarios as
SELECT pieza,
    evento_id,
    count(*)::integer AS n
   FROM comentarios
  WHERE estado = 'publico'::text
  GROUP BY pieza, evento_id;
create or replace view public.conteos_me_gusta as
SELECT pieza,
    count(*)::integer AS n
   FROM me_gusta
  GROUP BY pieza;

-- RLS activada en las 7 tablas (no forzada: la propietaria la salta)
alter table public.admins enable row level security;
alter table public.perfiles enable row level security;
alter table public.palabras_filtro enable row level security;
alter table public.eventos enable row level security;
alter table public.productos enable row level security;
alter table public.me_gusta enable row level security;
alter table public.comentarios enable row level security;

-- Políticas RLS (20 en public + 8 en storage.objects)
create policy admins_admin on public.admins for all to authenticated
  using (es_admin())
  with check (es_admin());
create policy comentarios_borrar on public.comentarios for delete to public
  using (((autor_id = auth.uid()) OR es_admin()));
create policy comentarios_lectura on public.comentarios for select to public
  using (((estado = 'publico'::text) OR (autor_id = auth.uid()) OR es_admin()));
create policy comentarios_moderar on public.comentarios for update to public
  using (es_admin())
  with check (es_admin());
create policy comentarios_publicar on public.comentarios for insert to public
  with check (((autor_id = auth.uid()) AND puede_comentar() AND ((evento_id IS NULL) OR (EXISTS ( SELECT 1
   FROM eventos e
  WHERE ((e.id = comentarios.evento_id) AND (e.estado = 'abierto'::text)))))));
create policy eventos_admin on public.eventos for insert to public
  with check (es_admin());
create policy eventos_admin_borrar on public.eventos for delete to public
  using (es_admin());
create policy eventos_admin_editar on public.eventos for update to public
  using (es_admin())
  with check (es_admin());
create policy eventos_lectura on public.eventos for select to public
  using (true);
create policy megusta_dar on public.me_gusta for insert to public
  with check ((usuario_id = auth.uid()));
create policy megusta_mios on public.me_gusta for select to public
  using ((usuario_id = auth.uid()));
create policy megusta_quitar on public.me_gusta for delete to public
  using ((usuario_id = auth.uid()));
create policy filtro_admin on public.palabras_filtro for all to public
  using (es_admin())
  with check (es_admin());
create policy perfiles_admin_taller on public.perfiles for update to authenticated
  using (es_admin())
  with check (es_admin());
create policy perfiles_crear on public.perfiles for insert to authenticated
  with check ((id = ( SELECT auth.uid() AS uid)));
create policy perfiles_lectura on public.perfiles for select to public
  using (true);
create policy productos_admin_borrar on public.productos for delete to public
  using (es_admin());
create policy productos_admin_crear on public.productos for insert to public
  with check (es_admin());
create policy productos_admin_editar on public.productos for update to public
  using (es_admin())
  with check (es_admin());
create policy productos_lectura on public.productos for select to public
  using ((activo OR es_admin()));
create policy catalogo_admin_borrar on storage.objects for delete to public
  using (((bucket_id = 'catalogo'::text) AND es_admin()));
create policy catalogo_admin_editar on storage.objects for update to public
  using (((bucket_id = 'catalogo'::text) AND es_admin()))
  with check (((bucket_id = 'catalogo'::text) AND es_admin()));
create policy catalogo_admin_subir on storage.objects for insert to public
  with check (((bucket_id = 'catalogo'::text) AND es_admin()));
create policy catalogo_lectura on storage.objects for select to public
  using ((bucket_id = 'catalogo'::text));
create policy fotos_admin_borrar on storage.objects for delete to public
  using (((bucket_id = 'fotos'::text) AND es_admin()));
create policy fotos_admin_editar on storage.objects for update to public
  using (((bucket_id = 'fotos'::text) AND es_admin()))
  with check (((bucket_id = 'fotos'::text) AND es_admin()));
create policy fotos_admin_subir on storage.objects for insert to public
  with check (((bucket_id = 'fotos'::text) AND es_admin()));
create policy fotos_lectura on storage.objects for select to public
  using ((bucket_id = 'fotos'::text));

-- Grants reales (relacl/attacl). a=insert r=select w=update d=delete.
revoke all on public.admins, public.comentarios, public.eventos, public.me_gusta,
  public.palabras_filtro, public.perfiles, public.productos,
  public.conteos_comentarios, public.conteos_me_gusta from anon, authenticated;
grant select, insert, delete on public.admins to authenticated;
grant select on public.comentarios, public.eventos, public.productos to anon;
grant select, insert, update, delete on public.comentarios, public.eventos, public.productos to authenticated;
grant select, insert, delete on public.me_gusta, public.palabras_filtro to authenticated;
-- perfiles: sin grant de tabla; solo por columna. anon no ve email.
-- authenticated: insert+select en id/usuario, insert (sin select) en email,
-- select en creado_en, select+update en es_taller (update frenado por RLS admin).
grant select (id, usuario, creado_en, es_taller) on public.perfiles to anon;
grant select (id, usuario, creado_en, es_taller) on public.perfiles to authenticated;
grant insert (id, usuario, email) on public.perfiles to authenticated;
grant update (es_taller) on public.perfiles to authenticated;
-- Vistas: producción concede todo a anon/authenticated (ineficaz para
-- insert/update/delete por el GROUP BY, pero excesivo: endurecer a select
-- en una migración aprobada, no a mano en producción).
grant select, insert, update, delete, truncate, references, trigger
  on public.conteos_comentarios, public.conteos_me_gusta to anon, authenticated;

-- Storage: buckets públicos; escritura solo admin vía políticas de arriba.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('catalogo', 'catalogo', true, null, null),
  ('fotos', 'fotos', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

commit;
