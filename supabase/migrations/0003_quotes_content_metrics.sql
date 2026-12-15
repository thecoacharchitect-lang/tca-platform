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
