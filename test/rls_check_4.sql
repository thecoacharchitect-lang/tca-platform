drop database if exists s6; create database s6;
\c s6
\i test/rls_auth_stub.sql
\i supabase/migrations/0000_schema.sql
\i supabase/migrations/0001_workspaces_crm.sql
\i supabase/migrations/0002_funnels_approvals.sql
\i supabase/migrations/0003_quotes_content_metrics.sql
\i supabase/migrations/0004_security.sql
\i supabase/migrations/0004_security.sql
insert into workspaces (id, slug, name) values ('11111111-1111-4111-8111-111111111111','traveleo','T');
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001') on conflict do nothing;
insert into workspace_members (workspace_id,user_id,role) values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','owner');
insert into contacts (workspace_id, full_name, email) values ('11111111-1111-4111-8111-111111111111','Rohit Kulkarni','R@x.com');
insert into audit_log (workspace_id, actor_kind, action) values ('11111111-1111-4111-8111-111111111111','agency','x');
select search_text from contacts;
select count(*) as hit from contacts where search_text ilike '%rohit%r@x%';
set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select count(*) as audit_visible_to_owner from audit_log;
select count(*) as own_contacts from contacts;
reset role;
update workspaces set status='gone';
