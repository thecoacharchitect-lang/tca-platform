-- All platform migrations in order, for pasting into the Supabase SQL Editor of Keystone's project.
-- Generated from supabase/migrations/. Safe to run twice.

-- ===== supabase/migrations/0000_schema.sql =====
-- The platform lives in its own schema, `tca`, inside Keystone's Supabase project,
-- so its tables never mix with Keystone's (which stay in `public`).
create schema if not exists tca;
create schema if not exists extensions;
grant usage on schema tca to anon, authenticated, service_role;
-- The platform's server (service key) can use everything it creates here.
alter default privileges in schema tca grant all on tables to service_role;
alter default privileges in schema tca grant all on sequences to service_role;
alter default privileges in schema tca grant execute on functions to service_role;

-- ===== supabase/migrations/0001_workspaces_crm.sql =====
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

-- ===== supabase/migrations/0002_funnels_approvals.sql =====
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

-- ===== supabase/migrations/0003_quotes_content_metrics.sql =====
set search_path = tca, extensions, public;
-- The Coach Architect platform · Sprint 5 (Demo Travel build): quotes, payments,
-- the content calendar and daily ad metrics.

create table if not exists quotes (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces (id) on delete cascade,
  deal_id           uuid references deals (id) on delete set null,
  contact_id        uuid references contacts (id) on delete set null,
  title             text not null,
  items             jsonb not null default '[]'::jsonb,
  total             numeric(14, 2) not null default 0 check (total >= 0),
  currency          text not null check (currency ~ '^[A-Z]{3}$'),
  status            text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'declined', 'expired')),
  valid_until       date,
  document_url      text check (document_url is null or document_url ~ '^https://'),
  payment_link_url  text check (payment_link_url is null or payment_link_url ~ '^https://'),
  custom            jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists quotes_ws on quotes (workspace_id, status, created_at desc);

create table if not exists payments (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  contact_id    uuid references contacts (id) on delete set null,
  deal_id       uuid references deals (id) on delete set null,
  order_id      uuid references orders (id) on delete set null,
  quote_id      uuid references quotes (id) on delete set null,
  amount        numeric(14, 2) not null check (amount >= 0),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  status        text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  provider      text,
  provider_ref  text,
  paid_at       timestamptz,
  custom        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- One row per provider payment (a webhook sent twice can't record it twice).
create unique index if not exists payments_provider_ref on payments (workspace_id, provider, provider_ref) where provider_ref is not null;
create index if not exists payments_ws on payments (workspace_id, status, created_at desc);

create table if not exists content_items (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces (id) on delete cascade,
  channel        text not null check (channel in ('instagram', 'facebook', 'linkedin', 'email', 'whatsapp', 'blog', 'other')),
  title          text not null,
  caption        text,
  media_urls     text[] not null default '{}',
  scheduled_for  timestamptz,
  status         text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'published', 'failed', 'rejected')),
  approval_id    uuid references approvals (id) on delete set null,
  published_url  text check (published_url is null or published_url ~ '^https://'),
  custom         jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists content_ws on content_items (workspace_id, scheduled_for);

-- One row per day and source (meta_ads, google_ads…), written by Keystone.
create table if not exists metrics_daily (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  day           date not null,
  source        text not null check (source ~ '^[a-z][a-z0-9_]{1,40}$'),
  spend         numeric(14, 2) not null default 0,
  currency      text check (currency is null or currency ~ '^[A-Z]{3}$'),
  impressions   bigint not null default 0,
  clicks        bigint not null default 0,
  leads         int not null default 0,
  updated_at    timestamptz not null default now(),
  unique (workspace_id, day, source)
);

do $$
declare t text;
begin
  foreach t in array array['quotes', 'payments', 'content_items'] loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to authenticated using (can_read(workspace_id))', t, t);
    execute format('drop policy if exists %I_insert on %I', t, t);
    execute format('create policy %I_insert on %I for insert to authenticated with check (can_write(workspace_id))', t, t);
    execute format('drop policy if exists %I_update on %I', t, t);
    execute format('create policy %I_update on %I for update to authenticated using (can_write(workspace_id)) with check (can_write(workspace_id))', t, t);
  end loop;
end $$;

-- Payments are recorded by Keystone from the payment provider; clients only read them.
drop policy if exists payments_insert on payments;
drop policy if exists payments_update on payments;

alter table metrics_daily enable row level security;
drop policy if exists metrics_daily_read on metrics_daily;
create policy metrics_daily_read on metrics_daily for select to authenticated using (can_read(workspace_id));

grant select, insert, update on quotes, content_items to authenticated;
grant select on payments, metrics_daily to authenticated;

-- ===== supabase/migrations/0004_security.sql =====
set search_path = tca, extensions, public;
-- The Coach Architect platform · Sprint 6 (fine-tune + security): audit log,
-- workspace closing with a 30-day deletion date, and faster search.

create table if not exists audit_log (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid references workspaces (id) on delete set null,
  actor_kind    text not null check (actor_kind in ('agency', 'user', 'automation', 'telegram', 'system')),
  actor_id      text,
  action        text not null,
  target        text,
  detail        jsonb not null default '{}'::jsonb,
  at            timestamptz not null default now()
);
create index if not exists audit_ws on audit_log (workspace_id, at desc);
alter table audit_log enable row level security; -- service role only: written and read by the platform

alter table workspaces add column if not exists status text not null default 'active';
alter table workspaces add column if not exists delete_after date;
do $$ begin
  alter table workspaces add constraint workspaces_status_check check (status in ('active', 'closing'));
exception when duplicate_object then null; end $$;

-- Search by name, email or phone without reading every row.
create extension if not exists pg_trgm with schema extensions;
alter table contacts add column if not exists search_text text
  generated always as (lower(coalesce(full_name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, ''))) stored;
create index if not exists contacts_search on contacts using gin (search_text gin_trgm_ops);

-- ===== supabase/migrations/0005_b2b.sql =====
set search_path = tca, extensions, public;
-- Sprint 8–9: B2B (Demo Exports) support.
-- Stage checklists: entering a stage can create tasks (meeting prep, export documents).
alter table funnel_stages add column if not exists checklist jsonb not null default '[]'::jsonb;
do $$ begin
  alter table funnel_stages add constraint funnel_stages_checklist_list check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 15);
exception when duplicate_object then null; end $$;

-- A task made by the platform carries where it came from, so a retry never doubles it.
alter table tasks add column if not exists origin text;
create unique index if not exists tasks_origin on tasks (workspace_id, origin) where origin is not null;
create index if not exists tasks_related on tasks (workspace_id, related_type, related_id);

-- Orders belong to the buying company too (B2B).
alter table orders add column if not exists company_id uuid references companies (id) on delete set null;
create index if not exists orders_company on orders (workspace_id, company_id);

-- Finding a company again by name or website.
alter table companies add column if not exists domain text
  generated always as (nullif(lower(regexp_replace(coalesce(website, ''), '^(https?://)?(www\.)?([^/?#]+).*$', '\3')), '')) stored;
create index if not exists companies_name on companies (workspace_id, lower(name));
create index if not exists companies_domain on companies (workspace_id, domain);
create index if not exists contacts_company on contacts (workspace_id, company_id);

-- ===== supabase/migrations/0006_legal.sql =====
set search_path = tca, extensions, public;
-- Sprint 10: legal security — who accepted which terms, and data requests from people in a client's CRM.
create table if not exists terms_acceptances (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid references workspaces (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  document      text not null check (document in ('terms', 'privacy', 'client_agreement', 'dpa')),
  version       text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z]+)?$'),
  accepted_at   timestamptz not null default now(),
  ip            text,
  user_agent    text
);
create unique index if not exists terms_once on terms_acceptances (coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), user_id, document, version);
alter table terms_acceptances enable row level security;
drop policy if exists terms_read_own on terms_acceptances;
create policy terms_read_own on terms_acceptances for select to authenticated using (user_id = auth.uid() or is_agency_admin());
-- Written by the platform only (service key), so the record can't be edited afterwards.

create table if not exists data_requests (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces (id) on delete cascade,
  kind          text not null check (kind in ('access', 'erasure')),
  contact_ref   text not null,           -- the contact id at the time (the contact itself may be erased)
  requested_by  uuid references auth.users (id) on delete set null,
  note          text check (char_length(note) <= 500),
  done_at       timestamptz not null default now()
);
create index if not exists data_requests_ws on data_requests (workspace_id, done_at desc);
alter table data_requests enable row level security;
drop policy if exists data_requests_read on data_requests;
create policy data_requests_read on data_requests for select to authenticated using (member_role(workspace_id) = 'owner' or is_agency_admin());

alter table contacts add column if not exists erased_at timestamptz;
grant select on terms_acceptances, data_requests to authenticated;

-- Everything above, for the platform's server (in case tables existed before 0000 ran).
grant all on all tables in schema tca to service_role;
grant execute on all functions in schema tca to service_role;

-- ===== supabase/migrations/0007_builder.sql =====
set search_path = tca, extensions, public;
-- Funnel builder: draft funnels, the app each step uses, and the agency's own template library.
alter table funnels add column if not exists status text not null default 'live';
do $$ begin
  alter table funnels add constraint funnels_status_check check (status in ('draft', 'live'));
exception when duplicate_object then null; end $$;
alter table stage_automations add column if not exists app text check (app is null or char_length(app) <= 30);
alter table stage_automations add column if not exists position int not null default 0;

create table if not exists funnel_templates (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (key ~ '^[a-z][a-z0-9_]{1,60}$'),
  name        text not null check (char_length(name) <= 120),
  industry    text check (char_length(industry) <= 60),
  record_type text not null check (record_type in ('contact', 'company', 'deal', 'order', 'ticket')),
  def         jsonb not null,
  created_at  timestamptz not null default now()
);
alter table funnel_templates enable row level security;
-- Agency only (service key); clients never see the template library.
grant all on funnel_templates to service_role;

-- ===== supabase/migrations/0008_fix_search_path.sql =====
-- Supabase security advisor: give the updated_at trigger function a fixed search_path.
alter function tca.touch_updated_at() set search_path = tca, public;

-- ===== supabase/migrations/0009_client_can_edit.sql =====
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

-- ===== supabase/migrations/0010_agency_access.sql =====
set search_path = tca, extensions, public;
-- The Coach Architect platform · agency access.
-- Agency admins (agency_admins) work in every client workspace; account managers
-- (workspace_members.role = 'account_manager') work in the clients they are assigned to.
-- The platform finds an existing person by email before inviting, so the same person
-- can be added to many workspaces. Only the service role may call this.

create or replace function user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = tca, auth, public as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function user_id_by_email(text) from public;
do $$ begin
  execute 'revoke all on function tca.user_id_by_email(text) from anon, authenticated';
  execute 'grant execute on function tca.user_id_by_email(text) to service_role';
end $$;

-- ===== supabase/migrations/0011_agency_actor.sql =====
set search_path = tca, extensions, public;
-- Timeline entries made by agency people say so, so a done-for-you client sees "your agency" did it.
alter table activities drop constraint if exists activities_actor_check;
alter table activities add constraint activities_actor_check check (actor in ('user', 'agency', 'automation', 'system'));

-- ===== supabase/migrations/0012_tighten_client_rules.sql =====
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

-- ===== supabase/migrations/0013_advisor_fixes.sql =====
set search_path = tca, extensions, public;
-- Supabase advisor findings from end-to-end testing (16 Dec 2026).

-- Security: the permission helpers only answer questions about the signed-in person, but nobody
-- signed out needs to call them.
do $$ declare f text; begin
  foreach f in array array['is_agency_admin()','member_role(uuid)','can_read(uuid)','can_write(uuid)','can_delete(uuid)','can_approve(uuid)','client_edits(uuid)','can_request(uuid)'] loop
    execute format('revoke execute on function tca.%s from public, anon', f);
    execute format('grant execute on function tca.%s to authenticated, service_role', f);
  end loop;
end $$;

-- Performance: work out the signed-in person once per query, not once per row.
drop policy if exists admins_self on agency_admins;
create policy admins_self on agency_admins for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists terms_read_own on terms_acceptances;
create policy terms_read_own on terms_acceptances for select to authenticated using (user_id = (select auth.uid()) or (select is_agency_admin()));
drop policy if exists change_requests_insert on change_requests;
create policy change_requests_insert on change_requests for insert to authenticated
  with check (can_request(workspace_id) and created_by = (select auth.uid()) and size = 'unsized' and status = 'open');

-- Performance: an index for every link between tables (timelines and record panels look these up).
create index if not exists activities_company_id_fk on activities (company_id);
create index if not exists activities_contact_id_fk on activities (contact_id);
create index if not exists activities_deal_id_fk on activities (deal_id);
create index if not exists activities_order_id_fk on activities (order_id);
create index if not exists approvals_contact_id_fk on approvals (contact_id);
create index if not exists approvals_deal_id_fk on approvals (deal_id);
create index if not exists approvals_decided_by_fk on approvals (decided_by);
create index if not exists approvals_order_id_fk on approvals (order_id);
create index if not exists change_requests_created_by_fk on change_requests (created_by);
create index if not exists contacts_company_id_fk on contacts (company_id);
create index if not exists contacts_owner_user_id_fk on contacts (owner_user_id);
create index if not exists content_items_approval_id_fk on content_items (approval_id);
create index if not exists data_requests_requested_by_fk on data_requests (requested_by);
create index if not exists deals_company_id_fk on deals (company_id);
create index if not exists deals_contact_id_fk on deals (contact_id);
create index if not exists funnel_links_to_funnel_id_fk on funnel_links (to_funnel_id);
create index if not exists funnel_links_workspace_id_fk on funnel_links (workspace_id);
create index if not exists funnel_memberships_stage_id_fk on funnel_memberships (stage_id);
create index if not exists funnel_stages_workspace_id_fk on funnel_stages (workspace_id);
create index if not exists orders_company_id_fk on orders (company_id);
create index if not exists orders_contact_id_fk on orders (contact_id);
create index if not exists orders_deal_id_fk on orders (deal_id);
create index if not exists payments_contact_id_fk on payments (contact_id);
create index if not exists payments_deal_id_fk on payments (deal_id);
create index if not exists payments_order_id_fk on payments (order_id);
create index if not exists payments_quote_id_fk on payments (quote_id);
create index if not exists quotes_contact_id_fk on quotes (contact_id);
create index if not exists quotes_deal_id_fk on quotes (deal_id);
create index if not exists stage_automations_stage_id_fk on stage_automations (stage_id);
create index if not exists stage_automations_workspace_id_fk on stage_automations (workspace_id);
create index if not exists tasks_assignee_user_id_fk on tasks (assignee_user_id);
create index if not exists telegram_links_user_id_fk on telegram_links (user_id);
create index if not exists telegram_links_workspace_id_fk on telegram_links (workspace_id);
create index if not exists terms_acceptances_user_id_fk on terms_acceptances (user_id);
create index if not exists terms_acceptances_workspace_id_fk on terms_acceptances (workspace_id);
create index if not exists tickets_contact_id_fk on tickets (contact_id);
create index if not exists tickets_order_id_fk on tickets (order_id);

-- ===== supabase/migrations/0014_work_access_recon.sql =====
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

-- ===== supabase/migrations/0015_marketing.sql =====
set search_path = tca, extensions, public;
-- Marketing module, step 1: settings, offers and topics, and the media library.
-- It is a task module ("marketing" in workspace_tasks), so it is off for every client until the agency
-- switches it on. Nothing here is specific to one business: everything that differs is data.
--
-- Who may do what (the same rules as the rest of the platform):
--   see      whoever may open the marketing task (agency, owners, people given the task)
--   settings agency only
--   library  agency; a client person only when "Client can edit" is on AND they were given the task

-- 1. Content: one more channel, and what kind of post it is ------------------------------------------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'content_items'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%channel%' loop
    execute format('alter table content_items drop constraint %I', c);
  end loop;
end $$;
alter table content_items add constraint content_items_channel_check
  check (channel in ('instagram', 'facebook', 'linkedin', 'youtube', 'email', 'whatsapp', 'blog', 'other'));
alter table content_items add column if not exists format text;
alter table content_items drop constraint if exists content_items_format_check;
alter table content_items add constraint content_items_format_check
  check (format is null or format in ('post', 'carousel', 'faceless_reel', 'animated_reel', 'clone_reel', 'story'));

-- 2. Tables --------------------------------------------------------------------------------------------
create table if not exists marketing_settings (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  data         jsonb not null default '{}'::jsonb,
  updated_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create table if not exists marketing_items (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  kind         text not null check (kind in ('offer', 'discount', 'event', 'topic', 'reference_reel')),
  title        text not null check (length(title) between 1 and 200),
  details      text,
  price_text   text,
  url          text check (url is null or url ~ '^https://'),
  starts_on    date,
  ends_on      date,
  confirmed    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index if not exists marketing_items_ws on marketing_items (workspace_id, kind, created_at desc);
create table if not exists marketing_media (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  kind         text not null check (kind in ('photo', 'video', 'logo')),
  title        text not null check (length(title) between 1 and 200),
  url          text not null check (url ~ '^https://'),
  rights_ok    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists marketing_media_ws on marketing_media (workspace_id, created_at desc);

-- 3. Access ----------------------------------------------------------------------------------------------
create or replace function marketing_agency(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select task_enabled(ws, 'marketing') and (is_agency_admin() or coalesce(member_role(ws) in ('builder', 'account_manager'), false));
$$;
create or replace function marketing_library_write(ws uuid) returns boolean
language sql stable security definer set search_path = tca, public as $$
  select marketing_agency(ws) or (client_edits(ws) and can_work_task(ws, 'marketing'));
$$;

do $$
declare t text;
begin
  foreach t in array array['marketing_settings', 'marketing_items', 'marketing_media'] loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to authenticated using (can_view_task(workspace_id, ''marketing''))', t, t);
  end loop;
  foreach t in array array['marketing_items', 'marketing_media'] loop
    execute format('drop policy if exists %I_write on %I', t, t);
    execute format('create policy %I_write on %I for all to authenticated using (marketing_library_write(workspace_id)) with check (marketing_library_write(workspace_id))', t, t);
  end loop;
end $$;
drop policy if exists marketing_settings_write on marketing_settings;
create policy marketing_settings_write on marketing_settings for all to authenticated
  using (marketing_agency(workspace_id)) with check (marketing_agency(workspace_id));

grant select, insert, update on marketing_settings to authenticated;
grant select, insert, update, delete on marketing_items, marketing_media to authenticated;
grant all on marketing_settings, marketing_items, marketing_media to service_role;
grant execute on function marketing_agency(uuid), marketing_library_write(uuid) to authenticated;
grant execute on all functions in schema tca to service_role;

set search_path = tca, extensions, public;
-- Marketing module: content calendar, approval and leads.
-- People may only read these tables; every write goes through the platform (service role), which checks
-- who may plan, who may approve (the client only) and what may be published. The triggers below hold the
-- two rules that must never break even if the code is wrong.

create table if not exists marketing_posts (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  vertical     text not null check (vertical in ('social', 'linkedin', 'video')),
  platforms    text[] not null default '{}',
  post_date    date not null,
  post_time    text not null default '',
  location     text not null default '',
  format       text not null,
  title        text not null check (length(title) between 1 and 300),
  caption      text not null default '',
  slides       text[] not null default '{}',
  topic        text not null default '',
  content_type text not null default '',
  season       text not null default '',
  cta          text not null default '',
  needs        text not null default '',
  media_urls   text[] not null default '{}',
  status       text not null default 'planned' check (status in ('planned', 'for_approval', 'changes', 'approved', 'posting', 'posted', 'failed')),
  feedback     text not null default '',
  revisions    int not null default 0,
  decided_by   uuid,
  decided_at   timestamptz,
  retry_at     timestamptz,
  posted       jsonb not null default '{}'::jsonb,
  error        text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, vertical, post_date, title)
);
create index if not exists marketing_posts_due on marketing_posts (workspace_id, status, post_date);

create table if not exists marketing_leads (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  platform     text not null default '',
  source       text not null default 'comments',
  keyword      text not null default '',
  location     text not null default '',
  name         text not null check (length(name) between 1 and 200),
  contact      text not null default '',
  message      text not null default '',
  hot          boolean not null default false,
  status       text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'won', 'lost')),
  external_id  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists marketing_leads_ws on marketing_leads (workspace_id, created_at desc);
create unique index if not exists marketing_leads_external on marketing_leads (workspace_id, external_id);

create or replace function marketing_post_guard() returns trigger language plpgsql as $$
begin
  if new.status in ('approved', 'posting', 'posted') and new.decided_by is null then
    raise exception 'A post needs the client''s approval first';
  end if;
  if new.status in ('posting', 'posted') and (tg_op = 'INSERT' or old.status not in ('approved', 'posting', 'posted', 'failed')) then
    raise exception 'Only an approved post can be published';
  end if;
  return new;
end $$;
drop trigger if exists marketing_posts_guard on marketing_posts;
create trigger marketing_posts_guard before insert or update on marketing_posts for each row execute function marketing_post_guard();

do $$
declare t text;
begin
  foreach t in array array['marketing_posts', 'marketing_leads'] loop
    execute format('drop trigger if exists %I_touch on %I', t, t);
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I_read on %I', t, t);
    execute format('create policy %I_read on %I for select to authenticated using (can_view_task(workspace_id, ''marketing''))', t, t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;
end $$;

-- Finished images are public by link (the social networks fetch them); names are random. Only the platform writes.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('marketing', 'marketing', true) on conflict (id) do nothing;
  end if;
end $$;

-- What content writing has cost each client, per month. Only the platform reads and writes it.
create table if not exists marketing_usage (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  month        text not null,
  spent        numeric not null default 0,
  raised_at    timestamptz,
  primary key (workspace_id, month)
);
alter table marketing_usage enable row level security;
revoke all on marketing_usage from anon, authenticated;
grant all on marketing_usage to service_role;

-- ===== supabase/migrations/0017_recordings.sql =====
set search_path = tca, extensions, public;
-- Clone recordings: a person's consent, face photos and voice video.
-- This is personal data: nobody reads it directly. Only the platform (service role) does, after its own checks.

create table if not exists marketing_recordings (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references workspaces (id) on delete cascade,
  name            text not null check (length(name) between 1 and 120),
  language        text not null default 'English',
  script          text not null check (length(script) between 1 and 3000),
  token_hash      text not null unique,
  status          text not null default 'open' check (status in ('open', 'submitted')),
  consent_name    text,
  consent_at      timestamptz,
  consent_version text,
  consent_text    text,
  files           jsonb not null default '{}'::jsonb,
  expires_at      timestamptz not null,
  submitted_at    timestamptz,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Nothing is ever submitted without consent, whatever the code does.
  check (status <> 'submitted' or consent_at is not null)
);
create index if not exists marketing_recordings_ws on marketing_recordings (workspace_id, created_at desc);
drop trigger if exists marketing_recordings_touch on marketing_recordings;
create trigger marketing_recordings_touch before update on marketing_recordings for each row execute function touch_updated_at();
alter table marketing_recordings enable row level security;
revoke all on marketing_recordings from anon, authenticated;
grant all on marketing_recordings to service_role;

-- A private folder: files are reached only through short-lived signed addresses.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('marketing-private', 'marketing-private', false, 52428800, array['image/jpeg', 'video/webm', 'video/mp4'])
    on conflict (id) do nothing;
  end if;
end $$;
