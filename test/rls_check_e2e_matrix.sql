\set ON_ERROR_STOP 0
\pset format unaligned
\pset tuples_only on
set search_path = tca, public;
-- people
insert into auth.users(id,email) values
 ('a0000000-0000-4000-8000-000000000001','ownerA@x'),('a0000000-0000-4000-8000-000000000002','approverA@x'),
 ('a0000000-0000-4000-8000-000000000003','viewerA@x'),('a0000000-0000-4000-8000-000000000004','amA@x'),
 ('a0000000-0000-4000-8000-000000000005','admin@x'),('a0000000-0000-4000-8000-000000000006','ownerB@x'),
 ('a0000000-0000-4000-8000-000000000007','outsider@x');
insert into workspaces(id,slug,name) values ('aaaaaaaa-1111-4111-8111-111111111111','ws-a','A'),('bbbbbbbb-2222-4222-8222-222222222222','ws-b','B');
insert into workspace_members(workspace_id,user_id,role) values
 ('aaaaaaaa-1111-4111-8111-111111111111','a0000000-0000-4000-8000-000000000001','owner'),
 ('aaaaaaaa-1111-4111-8111-111111111111','a0000000-0000-4000-8000-000000000002','approver'),
 ('aaaaaaaa-1111-4111-8111-111111111111','a0000000-0000-4000-8000-000000000003','viewer'),
 ('aaaaaaaa-1111-4111-8111-111111111111','a0000000-0000-4000-8000-000000000004','account_manager'),
 ('bbbbbbbb-2222-4222-8222-222222222222','a0000000-0000-4000-8000-000000000006','owner');
insert into agency_admins(user_id) values ('a0000000-0000-4000-8000-000000000005');
-- seed both workspaces
do $$ declare w uuid; f uuid; s uuid; begin
 foreach w in array array['aaaaaaaa-1111-4111-8111-111111111111'::uuid,'bbbbbbbb-2222-4222-8222-222222222222'::uuid] loop
  insert into contacts(workspace_id,full_name) values (w,'c');
  insert into companies(workspace_id,name) values (w,'co');
  insert into deals(workspace_id,title) values (w,'d');
  insert into orders(workspace_id) values (w);
  insert into tasks(workspace_id,title) values (w,'t');
  insert into tickets(workspace_id,subject) values (w,'s');
  insert into activities(workspace_id,kind,summary) values (w,'note','x');
  insert into approvals(workspace_id,kind,title) values (w,'post','x');
  insert into change_requests(workspace_id,title) values (w,'x');
  insert into content_items(workspace_id,channel,title) values (w,'instagram','x');
  insert into data_requests(workspace_id,kind,contact_ref) values (w,'access','x');
  insert into quotes(workspace_id,title,currency) values (w,'q','INR');
  insert into payments(workspace_id,amount,currency) values (w,1,'INR');
  insert into metrics_daily(workspace_id,day,source) values (w,current_date,'calls');
  insert into audit_log(workspace_id,actor_kind,action) values (w,'system','x');
  insert into funnels(workspace_id,key,name,record_type) values (w,'leads','F','contact') returning id into f;
  insert into funnel_stages(workspace_id,funnel_id,key,name,position) values (w,f,'new','S',1) returning id into s;
  insert into stage_automations(workspace_id,stage_id,event,keystone_path) values (w,s,'enter','hooks/x');
  insert into dispatches(workspace_id,kind,event,keystone_path,payload,idempotency_key) values (w,'stage','enter','hooks/x','{}',gen_random_uuid()::text);
 end loop; end $$;

create or replace function public.t(q text) returns text language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return case when n=0 then 'none' else 'OK('||n||')' end;
exception when others then return 'DENIED'; end $$;
create or replace function public.cnt(q text) returns text language plpgsql as $$
declare n int; begin execute 'select count(*) from ('||q||') z' into n; return n::text; exception when others then return 'ERR'; end $$;
grant execute on function public.t(text), public.cnt(text) to authenticated, anon;

create or replace function public.persona(who text, uid text) returns setof text language plpgsql as $$
declare tbl text; A text := 'aaaaaaaa-1111-4111-8111-111111111111'; B text := 'bbbbbbbb-2222-4222-8222-222222222222';
begin
 perform set_config('request.uid', uid, true);
 for tbl in select tablename from pg_tables where schemaname='tca' and tablename not in ('agency_admins','funnel_templates','terms_acceptances','telegram_links','workspaces','workspace_members') order by 1 loop
   return next who||'|read '||tbl||'|A='||cnt(format('select 1 from tca.%I where workspace_id=%L',tbl,A))||' B='||cnt(format('select 1 from tca.%I where workspace_id=%L',tbl,B));
 end loop;
 return next who||'|insert contact A|'||t(format('insert into tca.contacts(workspace_id,full_name) values (%L,''n'')',A));
 return next who||'|insert contact B|'||t(format('insert into tca.contacts(workspace_id,full_name) values (%L,''n'')',B));
 return next who||'|update contact A|'||t(format('update tca.contacts set full_name=''u'' where workspace_id=%L',A));
 return next who||'|update contact B|'||t(format('update tca.contacts set full_name=''u'' where workspace_id=%L',B));
 return next who||'|delete deal A|'||t(format('delete from tca.deals where workspace_id=%L',A));
 return next who||'|tick task A|'||t(format('update tca.tasks set status=''done'' where workspace_id=%L',A));
 return next who||'|rename task A|'||t(format('update tca.tasks set title=''hack'' where workspace_id=%L',A));
 return next who||'|change request A|'||t(format('insert into tca.change_requests(workspace_id,title,created_by) values (%L,''r'',%L)',A,uid));
 return next who||'|change request B|'||t(format('insert into tca.change_requests(workspace_id,title,created_by) values (%L,''r'',%L)',B,uid));
 return next who||'|decide approval A|'||t(format('update tca.approvals set status=''approved'' where workspace_id=%L',A));
 return next who||'|flip own switch A|'||t(format('update tca.workspaces set client_can_edit=true where id=%L',A));
 return next who||'|make self owner A|'||t(format('insert into tca.workspace_members(workspace_id,user_id,role) values (%L,%L,''owner'')',A,uid));
 return next who||'|promote self A|'||t(format('update tca.workspace_members set role=''owner'' where workspace_id=%L and user_id=%L',A,uid));
 return next who||'|make self agency admin|'||t(format('insert into tca.agency_admins(user_id) values (%L)',uid));
 return next who||'|read agency_admins|'||cnt('select 1 from tca.agency_admins');
 return next who||'|read members A/B|'||cnt(format('select 1 from tca.workspace_members where workspace_id=%L',A))||'/'||cnt(format('select 1 from tca.workspace_members where workspace_id=%L',B));
 return next who||'|read workspaces|'||cnt('select 1 from tca.workspaces');
 return next who||'|write audit A|'||t(format('insert into tca.audit_log(workspace_id,actor_kind,action) values (%L,''user'',''fake'')',A));
 return next who||'|edit audit A|'||t(format('update tca.audit_log set action=''x'' where workspace_id=%L',A));
 return next who||'|write dispatch A|'||t(format('insert into tca.dispatches(workspace_id,kind,event,keystone_path,payload,idempotency_key) values (%L,''x'',''x'',''/x'',''{}'',gen_random_uuid()::text)',A));
 return next who||'|accept terms as other|'||t('insert into tca.terms_acceptances(user_id,document,version) values (''a0000000-0000-4000-8000-000000000006'',''terms'',''1'')');
 return next who||'|edit funnel A|'||t(format('update tca.funnels set name=''x'' where workspace_id=%L',A));
 return next who||'|write template|'||t('insert into tca.funnel_templates(key,name,record_type,def) values (''zz''||gen_random_uuid(),''x'',''contact'',''{}'')');
 return next who||'|user_id_by_email|'||t('select tca.user_id_by_email(''ownerA@x'')');
end $$;
grant execute on function public.persona(text,text) to authenticated, anon;

set role authenticated;
select persona('ownerA(off)','a0000000-0000-4000-8000-000000000001');
select persona('approverA','a0000000-0000-4000-8000-000000000002');
select persona('viewerA','a0000000-0000-4000-8000-000000000003');
select persona('accmgrA','a0000000-0000-4000-8000-000000000004');
select persona('agencyAdmin','a0000000-0000-4000-8000-000000000005');
select persona('outsider','a0000000-0000-4000-8000-000000000007');
reset role;
update tca.workspaces set client_can_edit = true where slug='ws-a';
set role authenticated;
select persona('ownerA(on)','a0000000-0000-4000-8000-000000000001');
reset role;
set role anon;
select persona('anon','');
reset role;
update tca.workspaces set client_can_edit = false where slug='ws-a';
update tca.approvals set status='pending', decided_by=null where workspace_id='aaaaaaaa-1111-4111-8111-111111111111';
create or replace function public.extra(who text, uid text) returns setof text language plpgsql as $$
declare A text := 'aaaaaaaa-1111-4111-8111-111111111111'; begin
 perform set_config('request.uid', uid, true);
 return next who||'|add note (activity) A|'||t(format('insert into tca.activities(workspace_id,kind,summary) values (%L,''note'',''x'')',A));
 return next who||'|insert quote A|'||t(format('insert into tca.quotes(workspace_id,title,currency) values (%L,''q'',''INR'')',A));
 return next who||'|update quote A|'||t(format('update tca.quotes set title=''x'' where workspace_id=%L',A));
 return next who||'|update content A|'||t(format('update tca.content_items set title=''x'' where workspace_id=%L',A));
 return next who||'|insert membership A|'||t(format('insert into tca.funnel_memberships(workspace_id,funnel_id,record_type,record_id,stage_id) select %L,f.id,''contact'',(select id from tca.contacts where workspace_id=%L limit 1),(select id from tca.funnel_stages where funnel_id=f.id limit 1) from tca.funnels f where f.workspace_id=%L',A,A,A));
 return next who||'|spoof approval decided_by|'||t(format('update tca.approvals set status=''approved'', decided_by=''a0000000-0000-4000-8000-000000000006'' where workspace_id=%L and status=''pending''',A));
end $$;
grant execute on function public.extra(text,text) to authenticated;
set role authenticated;
select extra('agencyAdmin','a0000000-0000-4000-8000-000000000005');
select extra('accmgrA','a0000000-0000-4000-8000-000000000004');
select extra('ownerA(off)','a0000000-0000-4000-8000-000000000001');
