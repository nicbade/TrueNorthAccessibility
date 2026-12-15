-- Project managers: a per-project role with exactly a viewer's abilities (read the project, comment, set issue
-- status) plus adding and removing viewers of that project.
--
-- A project manager is a project_viewers row with role = 'manager', so every existing visibility check
-- (can_view_project, can_view_page, can_view_issue, can_view_object, set_issue_status) treats them as a viewer
-- without being redefined here. Every content-write policy (projects, pages, issues, issue_images, components,
-- component_images, storage, common_issues) still requires public.is_owner(), so managers cannot create, edit or
-- delete content.
--
-- Rules, enforced by the policies and functions below:
--   * Only owners (admins) grant or revoke the manager role, through public.set_viewer_role().
--   * A manager can add viewers (role 'viewer' only) to projects they manage, and remove viewer rows there.
--   * A manager cannot add, remove or change managers, cannot add or remove an owner's address, and cannot touch
--     another project's access list.

alter table public.project_viewers
  add column role text not null default 'viewer' check (role in ('viewer', 'manager'));

-- ─── Access helpers ─────────────────────────────────────────────────────────

create function public.is_project_manager(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_viewers v
    where v.project_id = target and v.role = 'manager' and lower(v.email::text) = public.confirmed_email()
  );
$$;

-- True when the caller manages the project and the target row is a plain viewer whose address is not an owner's.
-- Used by the insert and delete policies; it is false for owners, who have their own policy branch.
create function public.manager_can_change_viewer(target uuid, viewer_email text, viewer_role text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select viewer_role = 'viewer'
    and public.is_project_manager(target)
    and not exists (
      select 1 from auth.users u join public.app_owners o on o.user_id = u.id
      where lower(u.email) = lower(viewer_email)
    );
$$;

revoke all on function public.is_project_manager(uuid) from public, anon;
revoke all on function public.manager_can_change_viewer(uuid, text, text) from public, anon;
grant execute on function public.is_project_manager(uuid), public.manager_can_change_viewer(uuid, text, text)
  to authenticated;

-- ─── project_viewers policies ───────────────────────────────────────────────

drop policy "Owners see all viewers; viewers see their own invitations" on public.project_viewers;
create policy "Owners see all viewers; managers see their projects; viewers see their own" on public.project_viewers
  for select to authenticated using (
    public.is_owner() or lower(email::text) = public.confirmed_email() or public.is_project_manager(project_id)
  );

drop policy "Owners can invite viewers" on public.project_viewers;
create policy "Owners and project managers can invite viewers" on public.project_viewers
  for insert to authenticated with check (
    public.is_owner()
    or (invited_by = auth.uid() and public.manager_can_change_viewer(project_id, email::text, role))
  );

drop policy "Owners can remove viewers" on public.project_viewers;
create policy "Owners and project managers can remove viewers" on public.project_viewers
  for delete to authenticated using (
    public.is_owner() or public.manager_can_change_viewer(project_id, email::text, role)
  );

-- No update policy: rows are never updated from the browser. Roles change only through set_viewer_role().
revoke update on public.project_viewers from anon, authenticated;

-- ─── Granting and revoking the manager role (owners only) ───────────────────

create function public.set_viewer_role(target_project uuid, viewer_email text, new_role text)
returns public.project_viewers
language plpgsql security definer set search_path = '' as $$
declare
  updated public.project_viewers;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Only an owner can change project roles.' using errcode = '42501';
  end if;
  if new_role is null or new_role not in ('viewer', 'manager') then
    raise exception 'Role must be viewer or manager.' using errcode = '22023';
  end if;
  update public.project_viewers set role = new_role
  where project_id = target_project and lower(email::text) = lower(viewer_email)
  returning * into updated;
  if updated.project_id is null then
    raise exception 'That person does not have access to this project.' using errcode = 'P0002';
  end if;
  return updated;
end;
$$;

revoke all on function public.set_viewer_role(uuid, text, text) from public, anon;
grant execute on function public.set_viewer_role(uuid, text, text) to authenticated;
