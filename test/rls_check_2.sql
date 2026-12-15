\set ON_ERROR_STOP 0
-- run after 0001, 0002 and rls_check.sql's setup rows
set role postgres;
insert into funnels(id,workspace_id,key,name,record_type) values ('22222222-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','lead','Lead','contact'),('22222222-0000-4000-8000-000000000002','11111111-0000-4000-8000-000000000002','lead','Lead','contact');
insert into funnel_stages(id,workspace_id,funnel_id,key,name,position) values ('33333333-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','22222222-0000-4000-8000-000000000001','captured','Captured',0);
insert into approvals(id,workspace_id,kind,title) values ('44444444-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','post','Bali'),('44444444-0000-4000-8000-000000000002','11111111-0000-4000-8000-000000000002','post','Other ws');
insert into dispatches(workspace_id,kind,event,keystone_path,payload,idempotency_key) values ('11111111-0000-4000-8000-000000000001','stage','enter','x/y','{}','k1');
insert into dispatches(workspace_id,kind,event,keystone_path,payload,idempotency_key) values ('11111111-0000-4000-8000-000000000001','stage','enter','x/y','{}','k1');
set role authenticated;
-- owner of travelco
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner sees funnels' t, count(*) from funnels;
insert into funnels(workspace_id,key,name,record_type) values ('11111111-0000-4000-8000-000000000001','x','X','contact');
select 'owner sees dispatches' t, count(*) from dispatches;
select 'owner sees approvals' t, count(*) from approvals;
insert into funnel_memberships(workspace_id,funnel_id,record_type,record_id,stage_id) select '11111111-0000-4000-8000-000000000001','22222222-0000-4000-8000-000000000001','contact',id,'33333333-0000-4000-8000-000000000001' from contacts where email='r@t.com';
insert into funnel_memberships(workspace_id,funnel_id,record_type,record_id,stage_id) select '11111111-0000-4000-8000-000000000001','22222222-0000-4000-8000-000000000001','contact',id,'33333333-0000-4000-8000-000000000001' from contacts where email='r@t.com';
update approvals set status='approved', decided_at=now() where id='44444444-0000-4000-8000-000000000001';
update approvals set title='hacked' where id='44444444-0000-4000-8000-000000000001';
update approvals set status='rejected' where id='44444444-0000-4000-8000-000000000001';
select 'approval after' t, status, title from approvals;
insert into change_requests(workspace_id,title,created_by) values ('11111111-0000-4000-8000-000000000001','Add Umrah','aaaaaaaa-0000-4000-8000-000000000001');
insert into change_requests(workspace_id,title,created_by,size) values ('11111111-0000-4000-8000-000000000001','Sneaky sizing','aaaaaaaa-0000-4000-8000-000000000001','small');
insert into change_requests(workspace_id,title,created_by) values ('11111111-0000-4000-8000-000000000001','As someone else','aaaaaaaa-0000-4000-8000-000000000003');
select 'requests' t, count(*) from change_requests;
select 'telegram links visible' t, count(*) from telegram_links;
-- viewer
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000002',false);
insert into approvals(workspace_id,kind,title) values ('11111111-0000-4000-8000-000000000001','post','x');
update approvals set status='approved' where id='44444444-0000-4000-8000-000000000001';
update funnel_memberships set stage_id=stage_id;
