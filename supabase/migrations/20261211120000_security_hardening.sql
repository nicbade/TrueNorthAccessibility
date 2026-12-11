-- Security hardening from the 2026-12-11 review. No change to what owners or viewers can do in the app.

-- ─── Table privileges ───────────────────────────────────────────────────────
-- Supabase's default grants give anon and authenticated TRUNCATE, REFERENCES and TRIGGER on new tables.
-- TRUNCATE skips Row Level Security. The Data API can't issue these statements today, but no client role needs them.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;

-- ─── Storage paths stay inside their project ────────────────────────────────
-- Object names are <project_id>/<pages|issues|components>/<id>/... Viewer access now also requires the page,
-- issue or component in the path to belong to the project in the path, so a mis-filed object can't be read by
-- another project's viewers.
create or replace function public.can_view_object(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_owner() or (
    exists (
      select 1 from public.project_viewers v
      where v.project_id::text = split_part(object_name, '/', 1)
        and lower(v.email::text) = public.confirmed_email()
    )
    and case split_part(object_name, '/', 2)
      when 'pages' then exists (
        select 1 from public.pages p
        where p.id::text = split_part(object_name, '/', 3)
          and p.project_id::text = split_part(object_name, '/', 1)
          and not p.hidden
      )
      when 'issues' then exists (
        select 1 from public.issues i join public.pages p on p.id = i.page_id
        where i.id::text = split_part(object_name, '/', 3)
          and i.project_id::text = split_part(object_name, '/', 1)
          and not p.hidden
      )
      when 'components' then exists (
        select 1 from public.components c
        where c.id::text = split_part(object_name, '/', 3)
          and c.project_id::text = split_part(object_name, '/', 1)
      )
      else false
    end
  );
$$;

-- ─── Bucket settings ────────────────────────────────────────────────────────
-- The first migration only forced public = false when the bucket already existed. Re-assert the limits too.
update storage.buckets
set public = false,
    file_size_limit = 52428800,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/gif', 'image/webp']
where id = 'audit-screenshots';
