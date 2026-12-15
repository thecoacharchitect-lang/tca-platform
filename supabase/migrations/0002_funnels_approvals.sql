set search_path = tca, extensions, public;
-- The Coach Architect platform · Sprints 2–4: funnels, Keystone dispatches,
-- approvals, change requests and Telegram linking.

-- ── Funnels ────────────────────────────────────────────────────────────────

create table if not exists funnels (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  key           text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name          text not null,
  record_type   text not null check (record_type in ('contact', 'company', 'deal', 'order', 'ticket')),
  kind          text not null default 'main' check (kind in ('marketing', 'main', 'nurture', 'operations', 'support')),
  position      int not null default 0,
  created_at    timestamptz not null default now(),
  unique (workspace_id, key)
);

create table if not exists funnel_stages (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  funnel_id     uuid not null references funnels (id) on delete cascade,
  key           text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name          text not null,
  position      int not null,
  -- After this many hours in the stage, the "while waiting" automations run once.
  wait_hours    numeric(8, 2) check (wait_hours is null or wait_hours > 0),
  unique (funnel_id, key)
);

-- Which Keystone scenario runs when a record enters, waits in or leaves a stage.
create table if not exists stage_automations (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces (id) on delete cascade,
  stage_id       uuid not null references funnel_stages (id) on delete cascade,
  event          text not null check (event in ('enter', 'wait', 'exit')),
  keystone_path  text not null check (keystone_path ~ '^[a-z0-9][a-z0-9/_-]{1,80}$'),
  label          text,
  active         boolean not null default true
);

-- Couplings: an exit event of one funnel starts another (chain, branch, loop, parallel).
create table if not exists funnel_links (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references workspaces (id) on delete cascade,
  from_funnel_id  uuid not null references funnels (id) on delete cascade,
  exit_event      text not null check (exit_event ~ '^[a-z][a-z0-9_]{1,40}$'),
  to_funnel_id    uuid not null references funnels (id) on delete cascade,
  to_stage_key    text,
  unique (from_funnel_id, exit_event, to_funnel_id)
);

create table if not exists funnel_memberships (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces (id) on delete cascade,
  funnel_id         uuid not null references funnels (id) on delete cascade,
  record_type       text not null,
  record_id         uuid not null,
  stage_id          uuid not null references funnel_stages (id),
  status            text not null default 'active' check (status in ('active', 'exited')),
  entered_at        timestamptz not null default now(),
  stage_entered_at  timestamptz not null default now(),
  wait_due_at       timestamptz,
  wait_fired        boolean not null default false,
  exit_event        text,
  exited_at         timestamptz
);
-- A record is in a funnel at most once at a time (it can be in several funnels).
create unique index if not exists memberships_one_active on funnel_memberships (funnel_id, record_id) where status = 'active';
create index if not exists memberships_board on funnel_memberships (workspace_id, funnel_id, status, stage_id);
create index if not exists memberships_record on funnel_memberships (workspace_id, record_id, entered_at desc);

-- Calls to Keystone, kept so they are never lost and never sent twice.
create table if not exists dispatches (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces (id) on delete cascade,
  kind             text not null check (kind in ('stage', 'approval')),
  event            text not null,
  keystone_path    text not null,
  payload          jsonb not null,
  idempotency_key  text not null unique,
  status           text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts         int not null default 0,
  last_error       text,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz
);
create index if not exists dispatches_ws on dispatches (workspace_id, status, created_at desc);

-- ── Approvals and change requests ──────────────────────────────────────────

create table if not exists approvals (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces (id) on delete cascade,
  kind           text not null,
  title          text not null,
  body           text,
  preview_url    text check (preview_url is null or preview_url ~ '^https://'),
  payload        jsonb not null default '{}'::jsonb,
  contact_id     uuid references contacts (id) on delete set null,
  deal_id        uuid references deals (id) on delete set null,
  order_id       uuid references orders (id) on delete set null,
  callback_path  text check (callback_path is null or callback_path ~ '^[a-z0-9][a-z0-9/_-]{1,80}$'),
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'changes_requested')),
  note           text,
  decided_by     uuid references auth.users (id) on delete set null,
  decided_via    text check (decided_via in ('dashboard', 'telegram')),
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists approvals_ws on approvals (workspace_id, status, created_at desc);

create table if not exists change_requests (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  title         text not null,
  details       text,
  size          text not null default 'unsized' check (size in ('unsized', 'small', 'medium', 'new_flow')),
  status        text not null default 'open' check (status in ('open', 'in_progress', 'done', 'declined')),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists change_requests_ws on change_requests (workspace_id, status, created_at desc);

-- One-time codes that link a person's Telegram chat to their membership.
create table if not exists telegram_links (
  code          text primary key,
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  expires_at    timestamptz not null
);

do $$
declare t text;
begin
  foreach t in array array['approvals', 'change_requests'] loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
  end loop;
end $$;

create or replace function can_approve(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) in ('owner', 'approver');
$$;

-- ── Row-level security ─────────────────────────────────────────────────────
-- Funnel design (funnels, stages, automations, links) is the agency's work:
-- members read it, only the service role changes it.

do $$
declare t text;
begin
  foreach t in array array['funnels', 'funnel_stages', 'stage_automations', 'funnel_links', 'funnel_memberships', 'approvals', 'change_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to authenticated using (can_read(workspace_id))', t, t);
  end loop;
end $$;

-- Members move records through funnels.
drop policy if exists funnel_memberships_insert on funnel_memberships;
create policy funnel_memberships_insert on funnel_memberships for insert to authenticated with check (can_write(workspace_id));
drop policy if exists funnel_memberships_update on funnel_memberships;
create policy funnel_memberships_update on funnel_memberships for update to authenticated using (can_write(workspace_id)) with check (can_write(workspace_id));

-- Owners and approvers decide approvals; Keystone creates them (service role).
drop policy if exists approvals_decide on approvals;
create policy approvals_decide on approvals for update to authenticated using (can_approve(workspace_id) and status = 'pending') with check (can_approve(workspace_id));

-- Members raise change requests; the agency sizes and closes them (service role).
drop policy if exists change_requests_insert on change_requests;
create policy change_requests_insert on change_requests for insert to authenticated
  with check (can_write(workspace_id) and created_by = auth.uid() and size = 'unsized' and status = 'open');

alter table dispatches enable row level security;   -- service role only
alter table telegram_links enable row level security; -- service role only

grant select on funnels, funnel_stages, stage_automations, funnel_links to authenticated;
grant select, insert, update on funnel_memberships to authenticated;
grant select, update (status, note, decided_by, decided_via, decided_at) on approvals to authenticated;
grant select, insert on change_requests to authenticated;
grant execute on function can_approve(uuid) to authenticated;
