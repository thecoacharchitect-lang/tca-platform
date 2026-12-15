do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then alter role service_role bypassrls; end $$;
create role authenticated nologin; create role anon nologin;
create schema auth; create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true),'')::uuid $$;
grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
