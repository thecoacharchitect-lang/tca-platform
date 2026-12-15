drop database if exists s8; create database s8;
\c s8
\i test/rls_auth_stub.sql
\i supabase/migrations/0000_schema.sql
\i supabase/migrations/0001_workspaces_crm.sql
\i supabase/migrations/0002_funnels_approvals.sql
\i supabase/migrations/0003_quotes_content_metrics.sql
\i supabase/migrations/0004_security.sql
\i supabase/migrations/0005_b2b.sql
\i supabase/migrations/0005_b2b.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001');
insert into workspaces (id, slug, name) values ('22222222-2222-4222-8222-222222222222','exportco','Demo Exports');
insert into workspace_members (workspace_id,user_id,role) values ('22222222-2222-4222-8222-222222222222','aaaaaaaa-0000-4000-8000-000000000001','owner');
insert into companies (workspace_id, name, website) values ('22222222-2222-4222-8222-222222222222','Gulf Polymers','https://www.GulfPolymers.ae/about?x=1');
select 'domain=' || domain from companies;
insert into tasks (workspace_id, title, origin) values ('22222222-2222-4222-8222-222222222222','a','checklist:1');
insert into tasks (workspace_id, title, origin) values ('22222222-2222-4222-8222-222222222222','a','checklist:1');
insert into funnels (id, workspace_id, key, name, record_type) values ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','ops','Ops','order');
insert into funnel_stages (workspace_id, funnel_id, key, name, position, checklist) values ('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','dispatch','Dispatch',0,'{"a":1}');
insert into funnel_stages (workspace_id, funnel_id, key, name, position, checklist) values ('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','dispatch','Dispatch',0,'[{"title":"Packing list"}]');
set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner tasks=' || count(*) from tasks;
update tasks set status='done' where origin='checklist:1';
select 'done=' || count(*) from tasks where status='done';
select 'owner sees stage checklist=' || checklist::text from funnel_stages;
