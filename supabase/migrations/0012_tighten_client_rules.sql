set search_path = tca, extensions, public;
-- Found in end-to-end testing (16 Dec 2026). The database is the last line of defence: a signed-in
-- person can call Supabase directly with their own session, not only through the platform.

-- 1. Approvals are the client's decision. Agency admins see them but don't decide them
--    (unless they are also an owner or approver of that workspace, e.g. the agency's own).
create or replace function can_approve(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select member_role(ws) in ('owner', 'approver');
$$;

-- 2. Whoever decides an approval is recorded as themselves, never as someone else.
drop policy if exists approvals_decide on approvals;
create policy approvals_decide on approvals for update to authenticated
  using (can_approve(workspace_id) and status = 'pending')
  with check (can_approve(workspace_id) and decided_by = auth.uid());

-- 3. A done-for-you client may tick a task off (or back on), but not rename, re-date or reassign it.
create or replace function tasks_client_tick_only() returns trigger
language plpgsql security definer set search_path = tca, public as $$
begin
  if auth.uid() is not null and not can_write(new.workspace_id) then
    if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'Your agency takes care of this for you. You can only tick tasks off.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists tasks_client_tick_only on tasks;
create trigger tasks_client_tick_only before update on tasks for each row execute function tasks_client_tick_only();
