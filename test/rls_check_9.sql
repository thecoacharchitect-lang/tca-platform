drop database if exists s9; create database s9;
\c s9
\i test/rls_auth_stub.sql
\i supabase/setup_all.sql
\i supabase/setup_all.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001');
insert into tca.workspaces (id, slug, name) values ('99999999-9999-4999-8999-999999999999','coach-architect','TCA');
insert into tca.workspace_members (workspace_id,user_id,role) values ('99999999-9999-4999-8999-999999999999','aaaaaaaa-0000-4000-8000-000000000001','owner');
insert into tca.tasks (id, workspace_id, title) values ('11111111-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999','Issue tickets');
insert into tca.contacts (workspace_id, full_name) values ('99999999-9999-4999-8999-999999999999','Existing');
select 'default switch=' || client_can_edit from tca.workspaces;
set role authenticated; set search_path = public; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
insert into tca.contacts (workspace_id, full_name) values ('99999999-9999-4999-8999-999999999999','Owner insert while off');
select 'owner sees contacts=' || count(*) from tca.contacts;
update tca.tasks set status = 'done' where title = 'Issue tickets';
select 'task ticked=' || status from tca.tasks;
insert into tca.change_requests (workspace_id, title, created_by) values ('99999999-9999-4999-8999-999999999999','Change X','aaaaaaaa-0000-4000-8000-000000000001');
select 'requests=' || count(*) from tca.change_requests;
delete from tca.contacts;
select 'contacts after delete attempt=' || count(*) from tca.contacts;
reset role; update tca.workspaces set client_can_edit = true;
set role authenticated; set search_path = public;
insert into tca.contacts (workspace_id, full_name) values ('99999999-9999-4999-8999-999999999999','Owner insert while on');
select 'contacts with switch on=' || count(*) from tca.contacts;
