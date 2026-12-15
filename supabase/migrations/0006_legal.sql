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
