set search_path = tca, extensions, public;
-- Sprint 11: task modules (starting with GST reconciliation), who may open them,
-- and every month's run kept as history.
--
-- Agreed access model:
--   owner  up to 2 per client, equal rights. Sees every module and its history. Can only VIEW what
--          task users decided. Works on a task only when also given that task.
--   user   a person who sees only the tasks they were given (and that task's history).
--          Each module includes the owners plus 2 users; the agency can raise that per client.
--   agency admins (and the client's agency staff) can work in any task, as with the rest of the console.
-- The database is the last line of defence, so all of this is checked here, not only in the screens.

-- 1. The new role ---------------------------------------------------------------------------------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'workspace_members'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%role%' loop
    execute format('alter table workspace_members drop constraint %I', c);
  end loop;
end $$;
alter table workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'approver', 'viewer', 'builder', 'account_manager', 'user'));

-- A task user must not read the CRM: can_read now excludes them (every CRM policy uses it).
create or replace function can_read(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) in ('owner', 'approver', 'viewer', 'builder', 'account_manager');
$$;
-- They can still see their own workspace and their own membership row.
drop policy if exists ws_read on workspaces;
create policy ws_read on workspaces for select to authenticated using (can_read(id) or member_role(id) is not null);
drop policy if exists members_read on workspace_members;
create policy members_read on workspace_members for select to authenticated
  using (can_read(workspace_id) or user_id = (select auth.uid()));

-- 2. Which tasks a client has, and who may open them -------------------------------------------------
create table if not exists workspace_tasks (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  task_key     text not null check (task_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  extra_users  int not null default 0 check (extra_users between 0 and 50),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, task_key)
);
create table if not exists member_tasks (
  workspace_id uuid not null,
  user_id      uuid not null,
  task_key     text not null,
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id, task_key),
  foreign key (workspace_id, user_id) references workspace_members (workspace_id, user_id) on delete cascade,
  foreign key (workspace_id, task_key) references workspace_tasks (workspace_id, task_key) on delete cascade
);
create index if not exists member_tasks_user on member_tasks (user_id);

create or replace function task_enabled(ws uuid, tk text) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select exists (select 1 from workspace_tasks where workspace_id = ws and task_key = tk);
$$;
-- May open the task and see its runs and history: agency admins, owners, and people given the task.
create or replace function can_view_task(ws uuid, tk text) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select task_enabled(ws, tk) and (
    is_agency_admin()
    or member_role(ws) in ('owner', 'builder', 'account_manager')
    or exists (select 1 from member_tasks where workspace_id = ws and task_key = tk and user_id = auth.uid())
  );
$$;
-- May change things in it: agency admins and people given the task. An owner without the task only views.
create or replace function can_work_task(ws uuid, tk text) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select task_enabled(ws, tk) and (
    is_agency_admin()
    or exists (select 1 from member_tasks where workspace_id = ws and task_key = tk and user_id = auth.uid())
  );
$$;

alter table workspace_tasks enable row level security;
alter table member_tasks enable row level security;
drop policy if exists wtasks_read on workspace_tasks;
create policy wtasks_read on workspace_tasks for select to authenticated using (can_read(workspace_id) or member_role(workspace_id) is not null);
drop policy if exists mtasks_read on member_tasks;
create policy mtasks_read on member_tasks for select to authenticated
  using (user_id = (select auth.uid()) or member_role(workspace_id) = 'owner' or is_agency_admin());
-- No write policies: the platform changes these with the service key after checking the caller is an owner or agency.
grant select on workspace_tasks, member_tasks to authenticated;
grant all on workspace_tasks, member_tasks to service_role;

-- 3. Limits ---------------------------------------------------------------------------------------------
-- At most 2 owners per client.
create or replace function limit_owners() returns trigger
language plpgsql security definer set search_path = tca, public as $$
begin
  if new.role = 'owner' and (tg_op = 'INSERT' or old.role is distinct from 'owner') then
    if (select count(*) from workspace_members where workspace_id = new.workspace_id and role = 'owner' and user_id <> new.user_id) >= 2 then
      raise exception 'A client can have at most 2 owners.' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists limit_owners on workspace_members;
create trigger limit_owners before insert or update of role on workspace_members for each row execute function limit_owners();

-- The last owner can't be removed or demoted by a signed-in person (the platform repeats this check for service writes).
create or replace function keep_one_owner() returns trigger
language plpgsql security definer set search_path = tca, public as $$
begin
  if auth.uid() is not null and old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from workspaces where id = old.workspace_id)
     and not exists (select 1 from workspace_members where workspace_id = old.workspace_id and role = 'owner' and user_id <> old.user_id) then
    raise exception 'A client needs at least one owner.' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists keep_one_owner on workspace_members;
create trigger keep_one_owner before delete or update of role on workspace_members for each row execute function keep_one_owner();

-- Each task includes 2 task users (owners holding the task don't count) plus whatever extra the agency adds.
create or replace function limit_task_users() returns trigger
language plpgsql security definer set search_path = tca, public as $$
declare cap int; used int;
begin
  if (select role from workspace_members where workspace_id = new.workspace_id and user_id = new.user_id) = 'owner' then return new; end if;
  select 2 + extra_users into cap from workspace_tasks where workspace_id = new.workspace_id and task_key = new.task_key;
  select count(*) into used from member_tasks t join workspace_members m using (workspace_id, user_id)
    where t.workspace_id = new.workspace_id and t.task_key = new.task_key and m.role <> 'owner' and t.user_id <> new.user_id;
  if used >= coalesce(cap, 2) then
    raise exception 'This task includes % users. Ask your agency to add more.', coalesce(cap, 2) using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists limit_task_users on member_tasks;
create trigger limit_task_users before insert on member_tasks for each row execute function limit_task_users();

-- 4. GST reconciliation: one run per month, the uploaded data, decisions with who/when, final files ----------
create table if not exists recon_runs (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  task_key     text not null default 'gst_recon',
  title        text not null check (char_length(title) between 1 and 200),
  period_label text not null default '' check (char_length(period_label) <= 40),
  status       text not null default 'draft' check (status in ('draft', 'final')),
  summary      jsonb not null default '{}'::jsonb,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_by  uuid references auth.users (id) on delete set null,
  finished_at  timestamptz,
  foreign key (workspace_id, task_key) references workspace_tasks (workspace_id, task_key) on delete cascade
);
create index if not exists recon_runs_ws on recon_runs (workspace_id, task_key, created_at desc);
drop trigger if exists recon_runs_touch on recon_runs;
create trigger recon_runs_touch before update on recon_runs for each row execute function touch_updated_at();

-- The parsed Tally and 2B data, kept apart so the history list stays light.
create table if not exists recon_inputs (
  run_id       uuid primary key references recon_runs (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  data         jsonb not null
);
-- One row per decision or Done mark. Rows (not one blob) so two people never overwrite each other.
create table if not exists recon_items (
  run_id       uuid not null references recon_runs (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  item_key     text not null check (char_length(item_key) between 1 and 200),
  value        text not null check (char_length(value) <= 40),
  changed_by   uuid references auth.users (id) on delete set null,
  changed_at   timestamptz not null default now(),
  primary key (run_id, item_key)
);
-- The final Excel and PDF of a finished run. The file list is light; the bytes (base64) sit in recon_blobs.
create table if not exists recon_files (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references recon_runs (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  kind         text not null check (kind in ('xlsx', 'pdf')),
  filename     text not null check (char_length(filename) between 1 and 200),
  bytes        int not null default 0,
  created_at   timestamptz not null default now(),
  unique (run_id, kind)
);
create table if not exists recon_blobs (
  file_id      uuid primary key references recon_files (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  data         text not null
);
create index if not exists recon_inputs_ws on recon_inputs (workspace_id);
create index if not exists recon_items_ws on recon_items (workspace_id);
create index if not exists recon_files_ws on recon_files (workspace_id);
create index if not exists recon_blobs_ws on recon_blobs (workspace_id);
create index if not exists recon_runs_created_by on recon_runs (created_by);

create or replace function run_open(rid uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select exists (select 1 from recon_runs where id = rid and status = 'draft');
$$;

alter table recon_runs enable row level security;
alter table recon_inputs enable row level security;
alter table recon_items enable row level security;
alter table recon_files enable row level security;
alter table recon_blobs enable row level security;

drop policy if exists runs_read on recon_runs;
create policy runs_read on recon_runs for select to authenticated using (can_view_task(workspace_id, task_key));
drop policy if exists runs_insert on recon_runs;
create policy runs_insert on recon_runs for insert to authenticated
  with check (can_work_task(workspace_id, task_key) and created_by = (select auth.uid()) and status = 'draft');
-- Only an open run can change; finishing records who finished it.
drop policy if exists runs_update on recon_runs;
create policy runs_update on recon_runs for update to authenticated
  using (can_work_task(workspace_id, task_key) and status = 'draft')
  with check (can_work_task(workspace_id, task_key) and (status = 'draft' or finished_by = (select auth.uid())));

drop policy if exists inputs_read on recon_inputs;
create policy inputs_read on recon_inputs for select to authenticated using (can_view_task(workspace_id, 'gst_recon'));
drop policy if exists inputs_insert on recon_inputs;
create policy inputs_insert on recon_inputs for insert to authenticated with check (can_work_task(workspace_id, 'gst_recon') and run_open(run_id));
drop policy if exists items_read on recon_items;
create policy items_read on recon_items for select to authenticated using (can_view_task(workspace_id, 'gst_recon'));
drop policy if exists items_insert on recon_items;
create policy items_insert on recon_items for insert to authenticated
  with check (can_work_task(workspace_id, 'gst_recon') and run_open(run_id) and changed_by = (select auth.uid()));
drop policy if exists items_update on recon_items;
create policy items_update on recon_items for update to authenticated
  using (can_work_task(workspace_id, 'gst_recon') and run_open(run_id))
  with check (can_work_task(workspace_id, 'gst_recon') and changed_by = (select auth.uid()));
drop policy if exists files_read on recon_files;
create policy files_read on recon_files for select to authenticated using (can_view_task(workspace_id, 'gst_recon'));
drop policy if exists files_insert on recon_files;
create policy files_insert on recon_files for insert to authenticated with check (can_work_task(workspace_id, 'gst_recon') and run_open(run_id));
drop policy if exists blobs_read on recon_blobs;
create policy blobs_read on recon_blobs for select to authenticated using (can_view_task(workspace_id, 'gst_recon'));
drop policy if exists blobs_insert on recon_blobs;
create policy blobs_insert on recon_blobs for insert to authenticated with check (can_work_task(workspace_id, 'gst_recon'));

grant select, insert, update on recon_runs, recon_items to authenticated;
grant select, insert on recon_inputs, recon_files, recon_blobs to authenticated;
grant all on recon_runs, recon_inputs, recon_items, recon_files, recon_blobs to service_role;
grant execute on function task_enabled(uuid, text), can_view_task(uuid, text), can_work_task(uuid, text), run_open(uuid) to authenticated;
grant execute on all functions in schema tca to service_role;
