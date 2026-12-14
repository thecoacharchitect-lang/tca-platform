\set ON_ERROR_STOP 0
set role authenticated;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
insert into quotes(workspace_id,title,currency,total) values ('11111111-0000-4000-8000-000000000001','Dubai 5N','AED',7850);
insert into quotes(workspace_id,title,currency) values ('11111111-0000-4000-8000-000000000002','Other ws','AED');
insert into payments(workspace_id,amount,currency) values ('11111111-0000-4000-8000-000000000001',10,'AED');
insert into content_items(workspace_id,channel,title) values ('11111111-0000-4000-8000-000000000001','instagram','Bali');
insert into metrics_daily(workspace_id,day,source) values ('11111111-0000-4000-8000-000000000001','2026-12-14','meta_ads');
select 'owner quotes' t, count(*) from quotes;
set role postgres;
insert into payments(workspace_id,amount,currency,provider,provider_ref) values ('11111111-0000-4000-8000-000000000001',10,'AED','razorpay','p1');
insert into payments(workspace_id,amount,currency,provider,provider_ref) values ('11111111-0000-4000-8000-000000000001',10,'AED','razorpay','p1');
set role authenticated;
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner payments' t, count(*) from payments;
update payments set status='refunded';
