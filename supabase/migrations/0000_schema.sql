-- The platform lives in its own schema, `tca`, inside Keystone's Supabase project,
-- so its tables never mix with Keystone's (which stay in `public`).
create schema if not exists tca;
create schema if not exists extensions;
grant usage on schema tca to anon, authenticated, service_role;
-- The platform's server (service key) can use everything it creates here.
alter default privileges in schema tca grant all on tables to service_role;
alter default privileges in schema tca grant all on sequences to service_role;
alter default privileges in schema tca grant execute on functions to service_role;
