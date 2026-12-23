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
