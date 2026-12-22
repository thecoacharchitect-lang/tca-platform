-- Marketing module access rules. Run on a scratch database:  psql -f test/rls_check_15.sql
\set ON_ERROR_STOP 0
drop database if exists s15; create database s15;
\c s15
\i test/rls_auth_stub.sql
\i supabase/setup_all.sql
\i supabase/setup_all.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001'),('aaaaaaaa-0000-4000-8000-000000000002'),('aaaaaaaa-0000-4000-8000-000000000003'),('aaaaaaaa-0000-4000-8000-000000000004');
insert into tca.workspaces (id, slug, name) values ('11111111-1111-4111-8111-111111111111','one','One'),('22222222-2222-4222-8222-222222222222','two','Two');
-- 1 = owner of One with the task, 2 = owner of One without it, 3 = account manager of One, 4 = owner of Two
insert into tca.workspace_members (workspace_id,user_id,role) values
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','owner'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000002','owner'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000003','account_manager'),
 ('22222222-2222-4222-8222-222222222222','aaaaaaaa-0000-4000-8000-000000000004','owner');
set role authenticated; set search_path = public;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000003',false);
\echo '1 EXPECT ERROR: module off, agency staff cannot write'
insert into tca.marketing_items (workspace_id,kind,title) values ('11111111-1111-4111-8111-111111111111','offer','x');
reset role;
insert into tca.workspace_tasks (workspace_id, task_key) values ('11111111-1111-4111-8111-111111111111','marketing'),('22222222-2222-4222-8222-222222222222','marketing');
insert into tca.member_tasks (workspace_id,user_id,task_key) values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','marketing');
set role authenticated; set search_path = public;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000003',false);
insert into tca.marketing_items (workspace_id,kind,title) values ('11111111-1111-4111-8111-111111111111','offer','By agency');
insert into tca.marketing_settings (workspace_id,data) values ('11111111-1111-4111-8111-111111111111','{}');
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select '2 EXPECT 1 owner sees items=' || count(*) from tca.marketing_items;
\echo '3 EXPECT ERROR: switch off, owner with task cannot add'
insert into tca.marketing_items (workspace_id,kind,title) values ('11111111-1111-4111-8111-111111111111','offer','By owner');
update tca.marketing_settings set data = '{"hacked":true}';
select '4 EXPECT {} settings unchanged=' || data::text from tca.marketing_settings;
reset role; update tca.workspaces set client_can_edit = true where slug = 'one'; set role authenticated; set search_path = public;
insert into tca.marketing_items (workspace_id,kind,title) values ('11111111-1111-4111-8111-111111111111','offer','By owner, switch on');
select '5 EXPECT 2 items=' || count(*) from tca.marketing_items;
update tca.marketing_settings set data = '{"hacked":true}';
select '6 EXPECT {} owner still cannot change settings=' || data::text from tca.marketing_settings;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000002',false);
\echo '7 EXPECT ERROR: owner without the task only views'
insert into tca.marketing_media (workspace_id,kind,title,url) values ('11111111-1111-4111-8111-111111111111','photo','p','https://example.com/p.jpg');
select '8 EXPECT 2 but views=' || count(*) from tca.marketing_items;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000004',false);
select '9 EXPECT 0 other client sees=' || count(*) from tca.marketing_items;
select '10 EXPECT 0 other client settings=' || count(*) from tca.marketing_settings;
\echo '11 EXPECT ERROR: other client cannot add to One'
insert into tca.marketing_items (workspace_id,kind,title) values ('11111111-1111-4111-8111-111111111111','offer','intruder');
reset role;
insert into tca.content_items (workspace_id,channel,title,format) values ('11111111-1111-4111-8111-111111111111','youtube','Short','faceless_reel');
insert into tca.content_items (workspace_id,channel,title) values ('11111111-1111-4111-8111-111111111111','instagram','Old style');
select '12 EXPECT 2 content rows=' || count(*) from tca.content_items;
delete from tca.workspaces where slug = 'one';
select '13 EXPECT 0 after client deleted=' || (select count(*) from tca.marketing_items) + (select count(*) from tca.marketing_settings);
