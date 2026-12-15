set search_path = tca, extensions, public;
-- The Coach Architect platform · agency access.
-- Agency admins (agency_admins) work in every client workspace; account managers
-- (workspace_members.role = 'account_manager') work in the clients they are assigned to.
-- The platform finds an existing person by email before inviting, so the same person
-- can be added to many workspaces. Only the service role may call this.

create or replace function user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = tca, auth, public as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function user_id_by_email(text) from public;
do $$ begin
  execute 'revoke all on function tca.user_id_by_email(text) from anon, authenticated';
  execute 'grant execute on function tca.user_id_by_email(text) to service_role';
end $$;
