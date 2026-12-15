set search_path = tca, extensions, public;
-- Done-for-you by default: client people see, approve and request; the agency does the work.
-- "Client can edit" (per workspace, off by default) lets a hands-on client use the CRM themselves.
alter table workspaces add column if not exists client_can_edit boolean not null default false;

create or replace function client_edits(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select coalesce((select client_can_edit from workspaces where id = ws), false);
$$;

-- Agency staff roles (builder, account_manager) always write; owners/approvers only when the switch is on.
create or replace function can_write(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin()
      or member_role(ws) in ('builder', 'account_manager')
      or (member_role(ws) in ('owner', 'approver') and client_edits(ws));
$$;

create or replace function can_delete(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or (member_role(ws) = 'owner' and client_edits(ws));
$$;

-- Raising a change request is always allowed for owners and approvers (it's how a done-for-you client asks).
create or replace function can_request(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) in ('owner', 'approver', 'builder', 'account_manager');
$$;
drop policy if exists change_requests_insert on change_requests;
create policy change_requests_insert on change_requests for insert to authenticated
  with check (can_request(workspace_id) and created_by = auth.uid() and size = 'unsized' and status = 'open');

-- Ticking off a task (real-world jobs only the client can do) stays allowed.
drop policy if exists tasks_tick on tasks;
create policy tasks_tick on tasks for update to authenticated
  using (can_request(workspace_id)) with check (can_request(workspace_id));

grant execute on function client_edits(uuid), can_request(uuid) to authenticated;
grant execute on all functions in schema tca to service_role;
