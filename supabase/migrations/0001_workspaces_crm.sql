set search_path = tca, extensions, public;
-- The Coach Architect platform · Sprint 1: workspaces and the CRM core.
-- Every client business is one workspace. Every CRM row carries workspace_id,
-- and row-level security lets a signed-in person see only the workspaces they
-- belong to. Agency admins (Pankaj) see all of them. The Worker forwards the
-- person's own Supabase token, so these policies are what protect the data.

create extension if not exists pgcrypto with schema extensions;

-- ── Workspaces and people ──────────────────────────────────────────────────

create table if not exists workspaces (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name        text not null,
  kind        text not null default 'client' check (kind in ('client', 'agency')),
  plan        text not null default 'starter' check (plan in ('starter', 'growth', 'scale', 'internal')),
  timezone    text not null default 'Asia/Kolkata',
  currency    text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  language    text not null default 'en',
  brand       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Agency staff. Only the service role writes here (no policy allows it).
create table if not exists agency_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

-- Who belongs to which workspace, and as what. Roles reserved for SaaS mode
-- (builder, account_manager) exist now so turning SaaS on is not a rebuild.
create table if not exists workspace_members (
  workspace_id      uuid not null references workspaces (id) on delete cascade,
  user_id           uuid not null references auth.users (id) on delete cascade,
  role              text not null check (role in ('owner', 'approver', 'viewer', 'builder', 'account_manager')),
  telegram_chat_id  text,
  created_at        timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user on workspace_members (user_id);

-- ── Access helpers (security definer so policies don't recurse) ────────────

create or replace function is_agency_admin() returns boolean
language sql stable security definer set search_path = tca, public as $$
  select exists (select 1 from agency_admins where user_id = auth.uid());
$$;

create or replace function member_role(ws uuid) returns text
language sql stable security definer set search_path = tca, public as $$
  select role from workspace_members where workspace_id = ws and user_id = auth.uid();
$$;

create or replace function can_read(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) is not null;
$$;

create or replace function can_write(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) in ('owner', 'approver', 'builder', 'account_manager');
$$;

create or replace function can_delete(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select is_agency_admin() or member_role(ws) = 'owner';
$$;

create or replace function touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

-- ── CRM records ────────────────────────────────────────────────────────────

create table if not exists companies (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  name          text not null,
  website       text,
  industry      text,
  country       text,
  notes         text,
  custom        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists companies_ws on companies (workspace_id, name);

create table if not exists contacts (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces (id) on delete cascade,
  company_id     uuid references companies (id) on delete set null,
  full_name      text not null,
  email          text,
  phone          text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  source         text,
  tags           text[] not null default '{}',
  score          int not null default 0 check (score between 0 and 100),
  status         text not null default 'active' check (status in ('active', 'archived', 'do_not_contact')),
  owner_user_id  uuid references auth.users (id) on delete set null,
  custom         jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- One person per email and per phone inside a workspace (dedupe).
create unique index if not exists contacts_ws_email on contacts (workspace_id, lower(email)) where email is not null;
create unique index if not exists contacts_ws_phone on contacts (workspace_id, phone) where phone is not null;
create index if not exists contacts_ws_created on contacts (workspace_id, created_at desc);

create table if not exists deals (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references workspaces (id) on delete cascade,
  contact_id      uuid references contacts (id) on delete set null,
  company_id      uuid references companies (id) on delete set null,
  title           text not null,
  value           numeric(14, 2),
  currency        text check (currency is null or currency ~ '^[A-Z]{3}$'),
  stage           text not null default 'new',
  status          text not null default 'open' check (status in ('open', 'won', 'lost')),
  expected_close  date,
  custom          jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists deals_ws_stage on deals (workspace_id, status, stage);

create table if not exists orders (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  contact_id    uuid references contacts (id) on delete set null,
  deal_id       uuid references deals (id) on delete set null,
  reference     text,
  amount        numeric(14, 2),
  currency      text check (currency is null or currency ~ '^[A-Z]{3}$'),
  stage         text not null default 'new',
  status        text not null default 'open' check (status in ('open', 'complete', 'cancelled')),
  starts_on     date,
  custom        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists orders_ws_stage on orders (workspace_id, status, stage);

create table if not exists tickets (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  contact_id    uuid references contacts (id) on delete set null,
  order_id      uuid references orders (id) on delete set null,
  subject       text not null,
  priority      text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  status        text not null default 'open' check (status in ('open', 'waiting', 'resolved')),
  custom        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists tickets_ws_status on tickets (workspace_id, status);

create table if not exists tasks (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces (id) on delete cascade,
  title             text not null,
  due_at            timestamptz,
  assignee_user_id  uuid references auth.users (id) on delete set null,
  status            text not null default 'open' check (status in ('open', 'done')),
  related_type      text check (related_type in ('contact', 'company', 'deal', 'order', 'ticket')),
  related_id        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists tasks_ws_due on tasks (workspace_id, status, due_at);

-- One timeline per customer: every message, call, payment, stage change and
-- note lands here, from people or from Keystone automations.
create table if not exists activities (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  contact_id    uuid references contacts (id) on delete cascade,
  company_id    uuid references companies (id) on delete cascade,
  deal_id       uuid references deals (id) on delete cascade,
  order_id      uuid references orders (id) on delete cascade,
  kind          text not null check (kind ~ '^[a-z][a-z0-9_.]{1,40}$'),
  summary       text not null,
  payload       jsonb not null default '{}'::jsonb,
  actor         text not null default 'user' check (actor in ('user', 'automation', 'system')),
  occurred_at   timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index if not exists activities_contact on activities (workspace_id, contact_id, occurred_at desc);
create index if not exists activities_deal on activities (workspace_id, deal_id, occurred_at desc);

-- ── updated_at triggers ────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['workspaces', 'companies', 'contacts', 'deals', 'orders', 'tickets', 'tasks'] loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
  end loop;
end $$;

-- ── Row-level security ─────────────────────────────────────────────────────

alter table workspaces enable row level security;
alter table agency_admins enable row level security;
alter table workspace_members enable row level security;

drop policy if exists ws_read on workspaces;
create policy ws_read on workspaces for select to authenticated using (can_read(id));
-- Creating and editing workspaces is agency-only and goes through the service role.

drop policy if exists admins_self on agency_admins;
create policy admins_self on agency_admins for select to authenticated using (user_id = auth.uid());

drop policy if exists members_read on workspace_members;
create policy members_read on workspace_members for select to authenticated using (can_read(workspace_id));

do $$
declare t text;
begin
  foreach t in array array['companies', 'contacts', 'deals', 'orders', 'tickets', 'tasks', 'activities'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to authenticated using (can_read(workspace_id))', t, t);
    execute format('drop policy if exists %I_insert on %I', t, t);
    execute format('create policy %I_insert on %I for insert to authenticated with check (can_write(workspace_id))', t, t);
    execute format('drop policy if exists %I_update on %I', t, t);
    execute format('create policy %I_update on %I for update to authenticated using (can_write(workspace_id)) with check (can_write(workspace_id))', t, t);
    execute format('drop policy if exists %I_delete on %I', t, t);
    execute format('create policy %I_delete on %I for delete to authenticated using (can_delete(workspace_id))', t, t);
  end loop;
end $$;

-- The timeline is a record of what happened: people can add to it, never edit it.
drop policy if exists activities_update on activities;

grant select on workspaces, agency_admins, workspace_members to authenticated;
grant select, insert, update, delete on companies, contacts, deals, orders, tickets, tasks to authenticated;
grant select, insert, delete on activities to authenticated;
grant execute on function is_agency_admin(), member_role(uuid), can_read(uuid), can_write(uuid), can_delete(uuid) to authenticated;
