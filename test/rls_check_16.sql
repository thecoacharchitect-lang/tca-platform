-- Content calendar rules. Scratch database:  psql -f test/rls_check_16.sql
\set ON_ERROR_STOP 0
drop database if exists s16; create database s16;
\c s16
\i test/rls_auth_stub.sql
\i supabase/setup_all.sql
\i supabase/setup_all.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001'),('aaaaaaaa-0000-4000-8000-000000000004');
insert into tca.workspaces (id, slug, name) values ('11111111-1111-4111-8111-111111111111','one','One'),('22222222-2222-4222-8222-222222222222','two','Two');
insert into tca.workspace_members (workspace_id,user_id,role) values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','owner'),('22222222-2222-4222-8222-222222222222','aaaaaaaa-0000-4000-8000-000000000004','owner');
insert into tca.workspace_tasks (workspace_id, task_key) values ('11111111-1111-4111-8111-111111111111','marketing');
insert into tca.marketing_posts (workspace_id,vertical,post_date,format,title) values ('11111111-1111-4111-8111-111111111111','social','2027-01-04','post','A');
set role authenticated; set search_path = public;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select '1 EXPECT 1 owner sees=' || count(*) from tca.marketing_posts;
\echo '2 EXPECT ERROR: nobody writes directly'
update tca.marketing_posts set status = 'approved';
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000004',false);
select '3 EXPECT 0 other client sees=' || count(*) from tca.marketing_posts;
reset role;
\echo '4 EXPECT ERROR: approved without an approver'
update tca.marketing_posts set status = 'approved';
\echo '5 EXPECT ERROR: published without approval'
update tca.marketing_posts set status = 'posted', decided_by = 'aaaaaaaa-0000-4000-8000-000000000001';
update tca.marketing_posts set status = 'approved', decided_by = 'aaaaaaaa-0000-4000-8000-000000000001';
update tca.marketing_posts set status = 'posting';
select '6 EXPECT posting=' || status from tca.marketing_posts;
delete from tca.workspaces where slug = 'one';
select '7 EXPECT 0 after client deleted=' || count(*) from tca.marketing_posts;
