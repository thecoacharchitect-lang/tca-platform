drop database if exists s10; create database s10;
\c s10
\i test/rls_auth_stub.sql
\i supabase/migrations/0000_schema.sql
\i supabase/migrations/0001_workspaces_crm.sql
\i supabase/migrations/0002_funnels_approvals.sql
\i supabase/migrations/0003_quotes_content_metrics.sql
\i supabase/migrations/0004_security.sql
\i supabase/migrations/0005_b2b.sql
\i supabase/migrations/0006_legal.sql
\i supabase/migrations/0006_legal.sql
insert into auth.users (id) values ('aaaaaaaa-0000-4000-8000-000000000001'),('aaaaaaaa-0000-4000-8000-000000000002');
insert into workspaces (id, slug, name) values ('44444444-4444-4444-8444-444444444444','mindhood','M');
insert into workspace_members (workspace_id,user_id,role) values ('44444444-4444-4444-8444-444444444444','aaaaaaaa-0000-4000-8000-000000000001','owner'),('44444444-4444-4444-8444-444444444444','aaaaaaaa-0000-4000-8000-000000000002','viewer');
insert into terms_acceptances (workspace_id,user_id,document,version) values (null,'aaaaaaaa-0000-4000-8000-000000000001','terms','2026-12-15-draft'),(null,'aaaaaaaa-0000-4000-8000-000000000002','terms','2026-12-15-draft');
insert into terms_acceptances (workspace_id,user_id,document,version) values (null,'aaaaaaaa-0000-4000-8000-000000000001','terms','2026-12-15-draft');
insert into terms_acceptances (workspace_id,user_id,document,version) values (null,'aaaaaaaa-0000-4000-8000-000000000001','terms','v2');
insert into data_requests (workspace_id, kind, contact_ref) values ('44444444-4444-4444-8444-444444444444','erasure','x');
set role authenticated; select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000001',false);
select 'owner sees own acceptances=' || count(*) from terms_acceptances;
select 'owner sees data requests=' || count(*) from data_requests;
insert into terms_acceptances (user_id,document,version) values ('aaaaaaaa-0000-4000-8000-000000000001','privacy','2026-12-15-draft');
select set_config('request.uid','aaaaaaaa-0000-4000-8000-000000000002',false);
select 'viewer sees data requests=' || count(*) from data_requests;
select 'viewer sees acceptances=' || count(*) from terms_acceptances;
