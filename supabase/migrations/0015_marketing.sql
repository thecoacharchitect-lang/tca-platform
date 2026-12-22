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
