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
