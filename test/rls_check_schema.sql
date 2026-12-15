-- The platform inside Keystone's project: Keystone's own tables stay untouched in public.
drop database if exists shared; create database shared;
\c shared
\i test/rls_auth_stub.sql
create table public.workspaces (id int primary key, keystone_note text);
insert into public.workspaces values (1, 'keystone row');
create table public.contacts (id int primary key);
\i supabase/migrations/0000_schema.sql
\i supabase/migrations/0001_workspaces_crm.sql
\i supabase/migrations/0002_funnels_approvals.sql
\i supabase/migrations/0003_quotes_content_metrics.sql
\i supabase/migrations/0004_security.sql
\i supabase/migrations/0005_b2b.sql
\i supabase/migrations/0006_legal.sql
\i supabase/migrations/0000_schema.sql
\i supabase/migrations/0001_workspaces_crm.sql
\i supabase/migrations/0002_funnels_approvals.sql
\i supabase/migrations/0003_quotes_content_metrics.sql
\i supabase/migrations/0004_security.sql
\i supabase/migrations/0005_b2b.sql
\i supabase/migrations/0006_legal.sql
reset search_path;
select 'keystone table intact=' || keystone_note from public.workspaces;
select 'platform tables in tca=' || count(*) from information_schema.tables where table_schema = 'tca';
select 'platform tables leaked into public=' || count(*) from information_schema.tables where table_schema = 'public' and table_name in ('deals','funnels','approvals','audit_log','terms_acceptances');
-- access rules still work with the platform's schema
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001'),('aaaaaaaa-0000-4000-8000-000000000002');
insert into tca.workspaces (id, slug, name) values ('55555555-5555-4555-8555-555555555555','travelco','T'),('66666666-6666-4666-8666-666666666666','exportco','K');
insert into tca.workspace_members (workspace_id,user_id,role) values ('55555555-5555-4555-8555-555555555555','aaaaaaaa-0000-4000-8000-000000000001','owner'),('66666666-6666-4666-8666-666666666666','aaaaaaaa-0000-4000-8000-000000000002','owner');
insert into tca.contacts (workspace_id, full_name, email) values ('55555555-5555-4555-8555-555555555555','Rohit','r@x.com'),('66666666-6666-4666-8666-666666666666','Omar','o@x.com');
set role authenticated; set search_path = public; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner 1 sees contacts=' || string_agg(full_name, ',') from tca.contacts;
select 'search works=' || count(*) from tca.contacts where search_text like '%rohit%';
reset role;
set role service_role;
select 'service role sees all contacts=' || count(*) from tca.contacts;
