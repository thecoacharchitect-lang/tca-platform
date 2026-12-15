drop database if exists s7b; create database s7b;
\c s7b
\i test/rls_auth_stub.sql
\i supabase/setup_all.sql
\i supabase/setup_all.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001');
insert into tca.workspaces (id, slug, name) values ('77777777-7777-4777-8777-777777777777','travelco','T');
insert into tca.workspace_members (workspace_id,user_id,role) values ('77777777-7777-4777-8777-777777777777','aaaaaaaa-0000-4000-8000-000000000001','owner');
insert into tca.funnels (workspace_id, key, name, record_type, status) values ('77777777-7777-4777-8777-777777777777','visa_help','Visa help','contact','draft');
insert into tca.funnels (workspace_id, key, name, record_type, status) values ('77777777-7777-4777-8777-777777777777','bad','Bad','contact','paused');
insert into tca.funnel_templates (key, name, record_type, def) values ('booking_v2','Booking v2','order','{"key":"x"}');
insert into tca.funnel_templates (key, name, record_type, def) values ('booking_v2','Again','order','{}');
set role authenticated; set search_path = public; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner sees draft funnel=' || count(*) from tca.funnels where status = 'draft';
select 'owner sees templates=' || count(*) from tca.funnel_templates;
update tca.funnels set status = 'live' where key = 'visa_help';
select 'still draft=' || status from tca.funnels where key = 'visa_help';
reset role; set role service_role;
select 'service sees templates=' || count(*) from tca.funnel_templates;
