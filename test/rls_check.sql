\set ON_ERROR_STOP 0
insert into auth.users values ('aaaaaaaa-0000-4000-8000-000000000001'),('aaaaaaaa-0000-4000-8000-000000000002'),('aaaaaaaa-0000-4000-8000-000000000003');
insert into workspaces(id,slug,name) values ('11111111-0000-4000-8000-000000000001','travelco','Demo Travel'),('11111111-0000-4000-8000-000000000002','exportco','Demo Exports');
insert into workspace_members values ('11111111-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','owner'),('11111111-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000002','viewer');
insert into agency_admins values ('aaaaaaaa-0000-4000-8000-000000000003');
insert into contacts(workspace_id,full_name,email) values ('11111111-0000-4000-8000-000000000002','Arun','a@k.com');
set role authenticated;
-- owner of travelco
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner sees workspaces' t, count(*) from workspaces;
select 'owner sees exportco contacts' t, count(*) from contacts;
insert into contacts(workspace_id,full_name,email) values ('11111111-0000-4000-8000-000000000001','Rohit','r@t.com');
insert into contacts(workspace_id,full_name) values ('11111111-0000-4000-8000-000000000002','Sneaky');
insert into contacts(workspace_id,full_name,email) values ('11111111-0000-4000-8000-000000000001','Dup','R@T.com');
insert into activities(workspace_id,contact_id,kind,summary) select workspace_id,id,'note.added','hi' from contacts where email='r@t.com';
update activities set summary='edited';
select 'activities after edit attempt' t, summary from activities;
-- viewer
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000002',false);
select 'viewer sees contacts' t, count(*) from contacts;
insert into contacts(workspace_id,full_name) values ('11111111-0000-4000-8000-000000000001','Viewer add');
delete from contacts;
select 'after viewer delete' t, count(*) from contacts;
-- admin
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000003',false);
select 'admin sees contacts' t, count(*) from contacts;
insert into workspaces(slug,name) values ('hack','x');
