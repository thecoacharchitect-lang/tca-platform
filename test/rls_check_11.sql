-- Sprint 11: task access, limits, runs and history. Run: psql -f test/rls_check_11.sql (local Postgres 16).
drop database if exists s11; create database s11;
\c s11
\i test/rls_auth_stub.sql
\i supabase/setup_all.sql
\i supabase/setup_all.sql
create function public.t_rows(q text, want int, label text) returns void language plpgsql as $$
declare n int; begin execute 'select count(*) from (' || q || ') x' into n;
  raise notice '% %  (got %, want %)', case when n = want then 'PASS' else 'FAIL' end, label, n, want; end $$;
create function public.t_fail(q text, label text) returns void language plpgsql as $$
begin begin execute q; raise notice 'FAIL %  (was allowed)', label; exception when others then raise notice 'PASS %  (%)', label, left(sqlerrm, 60); end; end $$;
create function public.t_ok(q text, label text) returns void language plpgsql as $$
begin begin execute q; raise notice 'PASS %', label; exception when others then raise notice 'FAIL %  (%)', label, left(sqlerrm, 80); end; end $$;
create function public.t_changed(q text, want int, label text) returns void language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count;
  raise notice '% %  (changed %, want %)', case when n = want then 'PASS' else 'FAIL' end, label, n, want; end $$;
grant execute on all functions in schema public to authenticated;
grant usage on schema public to authenticated;

insert into auth.users (id) select ('aaaaaaaa-0000-4000-8000-0000000000' || n)::uuid from unnest(array['01','02','03','11','12','13','21','31']) n;
-- 01 owner A, 02 owner B, 03 would-be third owner, 11/12/13 task users, 21 outsider (other client), 31 agency admin
insert into tca.agency_admins values ('aaaaaaaa-0000-4000-8000-000000000031');
insert into tca.workspaces (id, slug, name) values ('11111111-1111-4111-8111-111111111111','kem','Kemtech'), ('22222222-2222-4222-8222-222222222222','oth','Other');
insert into tca.workspace_members (workspace_id,user_id,role) values
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','owner'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000002','owner'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000011','user'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000012','user'),
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000013','user'),
 ('22222222-2222-4222-8222-222222222222','aaaaaaaa-0000-4000-8000-000000000021','owner');
insert into tca.workspace_tasks (workspace_id, task_key) values ('11111111-1111-4111-8111-111111111111','gst_recon'), ('22222222-2222-4222-8222-222222222222','gst_recon');
insert into tca.contacts (workspace_id, full_name) values ('11111111-1111-4111-8111-111111111111','A customer');

select '-- limits (service role)';
select public.t_fail($$insert into tca.workspace_members values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000003','owner')$$, 'third owner refused');
insert into tca.member_tasks (workspace_id,user_id,task_key) values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000011','gst_recon'),('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000012','gst_recon');
select public.t_fail($$insert into tca.member_tasks values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000013','gst_recon')$$, 'third task user refused');
update tca.workspace_tasks set extra_users = 1 where workspace_id = '11111111-1111-4111-8111-111111111111';
select public.t_ok($$insert into tca.member_tasks values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000013','gst_recon')$$, 'extra user allowed after the agency adds one');
delete from tca.member_tasks where user_id = 'aaaaaaaa-0000-4000-8000-000000000013';
select public.t_ok($$insert into tca.member_tasks values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','gst_recon')$$, 'owner may hold a task and does not use a user seat');
select public.t_ok($$insert into tca.member_tasks values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000013','gst_recon')$$, 'seat count ignores the owner');
delete from tca.member_tasks where user_id in ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000013');
update tca.workspace_tasks set extra_users = 0;

select '-- task user 11 (has the task)';
set role authenticated; set search_path = public; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000011',false);
select public.t_rows('select 1 from tca.workspaces', 1, 'sees their own workspace');
select public.t_rows('select 1 from tca.contacts', 0, 'does NOT see the CRM');
select public.t_rows('select 1 from tca.workspace_members', 1, 'sees only their own membership row');
select public.t_rows('select 1 from tca.member_tasks', 1, 'sees only their own task rows');
select public.t_ok($$insert into tca.recon_runs (id, workspace_id, title, created_by) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','Oct 2026','aaaaaaaa-0000-4000-8000-000000000011')$$, 'creates a run');
select public.t_fail($$insert into tca.recon_runs (workspace_id, title, created_by) values ('11111111-1111-4111-8111-111111111111','Spoof','aaaaaaaa-0000-4000-8000-000000000012')$$, 'cannot create a run as someone else');
select public.t_fail($$insert into tca.recon_runs (workspace_id, title, created_by) values ('22222222-2222-4222-8222-222222222222','Wrong client','aaaaaaaa-0000-4000-8000-000000000011')$$, 'cannot create a run in another client');
select public.t_ok($$insert into tca.recon_inputs values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','{"T":1}')$$, 'stores the input');
select public.t_ok($$insert into tca.recon_items (run_id, workspace_id, item_key, value, changed_by) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','s:missing|1|','accepted','aaaaaaaa-0000-4000-8000-000000000011')$$, 'records a decision');
select public.t_fail($$insert into tca.recon_items (run_id, workspace_id, item_key, value, changed_by) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','s:x','accepted','aaaaaaaa-0000-4000-8000-000000000012')$$, 'cannot record a decision as someone else');
select public.t_fail($$insert into tca.member_tasks values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000011','other')$$, 'cannot give themselves tasks');
select public.t_fail($$update tca.workspace_members set role = 'owner' where user_id = 'aaaaaaaa-0000-4000-8000-000000000011'$$, 'cannot make themselves owner');

select '-- another task user 12';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000012',false);
select public.t_rows('select 1 from tca.recon_runs', 1, 'sees the shared run');
select public.t_changed($$update tca.recon_items set value = 'rejected', changed_by = 'aaaaaaaa-0000-4000-8000-000000000012' where item_key = 's:missing|1|'$$, 1, 'changes a colleague''s decision, recorded as themselves');
select public.t_fail($$update tca.recon_items set changed_by = 'aaaaaaaa-0000-4000-8000-000000000011' where item_key = 's:missing|1|'$$, 'cannot blame the change on someone else');

select '-- task user 13 (no task)';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000013',false);
select public.t_rows('select 1 from tca.recon_runs', 0, 'sees no runs');
select public.t_rows('select 1 from tca.recon_items', 0, 'sees no decisions');
select public.t_rows('select 1 from tca.workspace_tasks', 1, 'can see which tasks exist');

select '-- owner A (view only, no task)';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select public.t_rows('select 1 from tca.recon_runs', 1, 'sees the run and its history');
select public.t_rows('select 1 from tca.recon_items', 1, 'sees who decided what');
select public.t_rows('select 1 from tca.member_tasks', 2, 'sees the team''s task access');
select public.t_rows('select 1 from tca.contacts', 1, 'still sees the CRM');
select public.t_changed($$update tca.recon_items set value = 'accepted', changed_by = 'aaaaaaaa-0000-4000-8000-000000000001'$$, 0, 'cannot change a user''s decision');
select public.t_fail($$insert into tca.recon_items (run_id, workspace_id, item_key, value, changed_by) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','s:y','accepted','aaaaaaaa-0000-4000-8000-000000000001')$$, 'cannot add decisions');
select public.t_fail($$insert into tca.recon_runs (workspace_id, title, created_by) values ('11111111-1111-4111-8111-111111111111','Owner run','aaaaaaaa-0000-4000-8000-000000000001')$$, 'cannot start a run unless given the task');
select public.t_fail($$delete from tca.workspace_members where user_id = 'aaaaaaaa-0000-4000-8000-000000000002'$$ , 'owner cannot write the member list directly (platform does it)');

select '-- outsider (other client)';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000021',false);
select public.t_rows('select 1 from tca.recon_runs', 0, 'sees nothing of the other client');
select public.t_rows('select 1 from tca.recon_files', 0, 'no files either');

select '-- finish the run (user 11 with the task, as service adds a file first)';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000011',false);
select public.t_ok($$insert into tca.recon_files (run_id, workspace_id, kind, filename) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','xlsx','final.xlsx')$$, 'stores the final Excel');
select public.t_ok($$update tca.recon_runs set status = 'final', finished_by = 'aaaaaaaa-0000-4000-8000-000000000011', finished_at = now() where id = 'cccccccc-0000-4000-8000-000000000001'$$, 'finishes the run');
select public.t_changed($$update tca.recon_items set value = 'accepted', changed_by = 'aaaaaaaa-0000-4000-8000-000000000011'$$, 0, 'a final run is locked');
select public.t_changed($$update tca.recon_runs set title = 'Renamed' where id = 'cccccccc-0000-4000-8000-000000000001'$$, 0, 'a final run cannot be edited');
select public.t_fail($$insert into tca.recon_files (run_id, workspace_id, kind, filename) values ('cccccccc-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','pdf','x.pdf')$$, 'no new files on a final run');
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select public.t_rows('select 1 from tca.recon_files', 1, 'owner can download the final file');

select '-- agency admin 31';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000031',false);
select public.t_rows('select 1 from tca.recon_runs', 2 - 1, 'agency sees runs of every client (only the one that exists)');
select public.t_ok($$insert into tca.recon_runs (workspace_id, title, created_by) values ('11111111-1111-4111-8111-111111111111','Agency run','aaaaaaaa-0000-4000-8000-000000000031')$$, 'agency can work in a client task');

select '-- last owner';
reset role; set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000021',false);
reset role;

select '-- last owner trigger (as a superuser acting for a signed-in person, since people have no write grant)';
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000021',false);
select public.t_fail($$update tca.workspace_members set role = 'viewer' where user_id = 'aaaaaaaa-0000-4000-8000-000000000021'$$, 'last owner cannot be demoted');
select public.t_fail($$delete from tca.workspace_members where user_id = 'aaaaaaaa-0000-4000-8000-000000000021'$$, 'last owner cannot be removed');
select public.t_ok($$update tca.workspace_members set role = 'viewer' where user_id = 'aaaaaaaa-0000-4000-8000-000000000002'$$, 'one of two owners can be demoted');
select public.t_fail($$update tca.workspace_members set role = 'viewer' where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'$$, 'then the remaining one is protected');
select set_config('request.uid','',false);
select public.t_ok($$delete from tca.workspaces where id = '11111111-1111-4111-8111-111111111111'$$, 'deleting a whole client still works');
