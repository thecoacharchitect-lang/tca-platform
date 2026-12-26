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
