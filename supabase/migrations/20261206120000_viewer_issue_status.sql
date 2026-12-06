-- Viewers (clients) can change the status of issues they can see. They still cannot write to issues directly:
-- the "Owners can update issues" policy is unchanged, so this function is the only way a viewer changes an
-- issue, and it only ever sets the status column. can_view_issue() is true for owners, and for viewers of the
-- project when the issue's page is not hidden. The issues_touch trigger keeps updated_at current.

create function public.set_issue_status(issue_id uuid, new_status text) returns public.issues
language plpgsql security definer set search_path = '' as $$
declare
  updated public.issues;
begin
  if auth.uid() is null or not public.can_view_issue(issue_id) then
    raise exception 'Issue not found or you do not have access to it.' using errcode = '42501';
  end if;
  update public.issues set status = new_status where id = issue_id returning * into updated;
  if updated.id is null then
    raise exception 'Issue not found or you do not have access to it.' using errcode = '42501';
  end if;
  return updated;
end;
$$;

revoke all on function public.set_issue_status(uuid, text) from public, anon;
grant execute on function public.set_issue_status(uuid, text) to authenticated;
