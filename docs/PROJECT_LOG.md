# The Coach Architect platform — project log

Decisions and progress, newest first.

## 2026-12-15 · Sprint 1 built: workspaces and the CRM core (local only)

**Done**
- Supabase migration `0001_workspaces_crm.sql`: workspaces, members and roles, agency admins, contacts, companies, deals, orders, tickets, tasks, the activities timeline, row-level security on every table.
- Worker API for the client dashboard (`/api`), the agency console (`/admin`) and Keystone automations (`/keystone`, signed).
- Contact dedupe by email and phone, merging only into empty fields; phone numbers normalised by the workspace's country.
- Stage and status changes on deals and orders are written to the timeline of the record and its contact.
- Checks: 21 tests pass, typecheck clean, Worker bundles (dry run). The migration ran on a local Postgres 16, twice, and the access rules were tested with simulated users:
  - a member sees only their workspace; adding a record to another workspace is refused;
  - a viewer can read but not add or delete;
  - a second contact with the same email (any letter case) is refused;
  - timeline entries cannot be edited;
  - an agency admin sees every workspace; creating workspaces is only possible with the service key.

**Decisions**
- Built on Keystone's stack (Cloudflare Workers + Supabase), as a separate Worker. Keystone keeps running the automations; this platform keeps the client records.
- Automations write as `actor = automation` and cannot delete records.

**Waiting on Pankaj**
- A private GitHub repo for this project (suggested name `tca-platform` under thecoacharchitect-lang), to push this code.
- A Supabase project for the platform, or approval to add these tables to an existing one.
- Approval before anything is deployed.

**Next: Sprint 2 (18–24 Dec), the funnel engine**
- Funnels, stages and record types; on-enter, while-waiting and on-exit automations that call Keystone; exit events that start the next funnel.
