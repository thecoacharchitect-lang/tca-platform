set search_path = tca, extensions, public;
-- Supabase advisor findings from end-to-end testing (16 Dec 2026).

-- Security: the permission helpers only answer questions about the signed-in person, but nobody
-- signed out needs to call them.
do $$ declare f text; begin
  foreach f in array array['is_agency_admin()','member_role(uuid)','can_read(uuid)','can_write(uuid)','can_delete(uuid)','can_approve(uuid)','client_edits(uuid)','can_request(uuid)'] loop
    execute format('revoke execute on function tca.%s from public, anon', f);
    execute format('grant execute on function tca.%s to authenticated, service_role', f);
  end loop;
end $$;

-- Performance: work out the signed-in person once per query, not once per row.
drop policy if exists admins_self on agency_admins;
create policy admins_self on agency_admins for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists terms_read_own on terms_acceptances;
create policy terms_read_own on terms_acceptances for select to authenticated using (user_id = (select auth.uid()) or (select is_agency_admin()));
drop policy if exists change_requests_insert on change_requests;
create policy change_requests_insert on change_requests for insert to authenticated
  with check (can_request(workspace_id) and created_by = (select auth.uid()) and size = 'unsized' and status = 'open');

-- Performance: an index for every link between tables (timelines and record panels look these up).
create index if not exists activities_company_id_fk on activities (company_id);
create index if not exists activities_contact_id_fk on activities (contact_id);
create index if not exists activities_deal_id_fk on activities (deal_id);
create index if not exists activities_order_id_fk on activities (order_id);
create index if not exists approvals_contact_id_fk on approvals (contact_id);
create index if not exists approvals_deal_id_fk on approvals (deal_id);
create index if not exists approvals_decided_by_fk on approvals (decided_by);
create index if not exists approvals_order_id_fk on approvals (order_id);
create index if not exists change_requests_created_by_fk on change_requests (created_by);
create index if not exists contacts_company_id_fk on contacts (company_id);
create index if not exists contacts_owner_user_id_fk on contacts (owner_user_id);
create index if not exists content_items_approval_id_fk on content_items (approval_id);
create index if not exists data_requests_requested_by_fk on data_requests (requested_by);
create index if not exists deals_company_id_fk on deals (company_id);
create index if not exists deals_contact_id_fk on deals (contact_id);
create index if not exists funnel_links_to_funnel_id_fk on funnel_links (to_funnel_id);
create index if not exists funnel_links_workspace_id_fk on funnel_links (workspace_id);
create index if not exists funnel_memberships_stage_id_fk on funnel_memberships (stage_id);
create index if not exists funnel_stages_workspace_id_fk on funnel_stages (workspace_id);
create index if not exists orders_company_id_fk on orders (company_id);
create index if not exists orders_contact_id_fk on orders (contact_id);
create index if not exists orders_deal_id_fk on orders (deal_id);
create index if not exists payments_contact_id_fk on payments (contact_id);
create index if not exists payments_deal_id_fk on payments (deal_id);
create index if not exists payments_order_id_fk on payments (order_id);
create index if not exists payments_quote_id_fk on payments (quote_id);
create index if not exists quotes_contact_id_fk on quotes (contact_id);
create index if not exists quotes_deal_id_fk on quotes (deal_id);
create index if not exists stage_automations_stage_id_fk on stage_automations (stage_id);
create index if not exists stage_automations_workspace_id_fk on stage_automations (workspace_id);
create index if not exists tasks_assignee_user_id_fk on tasks (assignee_user_id);
create index if not exists telegram_links_user_id_fk on telegram_links (user_id);
create index if not exists telegram_links_workspace_id_fk on telegram_links (workspace_id);
create index if not exists terms_acceptances_user_id_fk on terms_acceptances (user_id);
create index if not exists terms_acceptances_workspace_id_fk on terms_acceptances (workspace_id);
create index if not exists tickets_contact_id_fk on tickets (contact_id);
create index if not exists tickets_order_id_fk on tickets (order_id);
