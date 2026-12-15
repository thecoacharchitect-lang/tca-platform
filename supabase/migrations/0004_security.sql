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
