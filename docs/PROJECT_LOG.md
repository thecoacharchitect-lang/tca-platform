# The Coach Architect platform — project log

Decisions and progress, newest first.

## 2026-12-16 — Console can edit everything (not yet deployed)

- Pankaj: "I should be able to edit anything and everything from console."
- Client panel: **Open their dashboard ↗** opens that client's full dashboard with agency rights using the console's access (no signing in as anyone); "Back to console" returns. Workspace switcher lists every client.
- **Edit details**: name, address (slug), plan, currency, time zone. **Role** dropdown per person. **Remove** per person.
- Already in the console: funnel builder, templates, packs, change requests, usage, alerts/resend, agency team, client-can-edit switch, close/reopen.
- Approvals stay the client's decision, from the console too (server refuses).
- 111 tests; checked in a browser end to end.

## 2026-12-16 — Remove a person from a client (not yet deployed)

- Console → client → People → **Remove** (click twice to confirm). Access ends at once, their Telegram link codes for that client are cleared, the removal is in the audit log. Their sign-in account stays (they may belong elsewhere).
- Needed because Traveleo's owner email was entered wrongly (askme@traveleogroup.com, already signed in once).

## 2026-12-16 — End-to-end test (not yet deployed)

- Full test of database rules, API security, every screen (desktop + phone), and live staging read-only. Report: docs/E2E_TEST_2026-12-16.md.
- Fixed 10 findings incl. 3 database-rule gaps (migrations 0011–0013), add-to-funnel, timeline labels, team-ready wording, phone tables.
- Migrations 0011–0013 not yet applied to Supabase; code not yet deployed (waiting for approval).

## 2026-12-15 — Deployed to staging: done-for-you + agency access

- Pankaj approved: deploy everything to staging to test the done-for-you model.
- Migrations 0009 and 0010 applied to Supabase (checked: the email lookup is callable only by the server). Pankaj added to the Agency team.
- "Continue with Google" is hidden until Google sign-in is switched on (wrangler var GOOGLE_SIGNIN = "on").
- Sign-in page says "Ask your agency for an invite" (not a person's name).
- Sign-in links return to /app (fix from earlier today now live).

## 2026-12-15 — Agency access

- Pankaj asked: with "Client can edit" off, who does the work? Built it the way it will be used with a team:
  - **Agency team** (console → Clients → Agency team): agency admins sign in at the client dashboard and work in every client's workspace, even with the switch off. For staff who handle only some clients: invite them to that client as "Account manager (agency)".
  - The dashboard shows "managing as agency" and "(managing)" in the workspace switcher; edit buttons show for agency people.
  - Approvals stay the client's decision: agency people see them but can't decide (server refuses too).
  - Every change made from the dashboard is now in the activity log with who made it (agency or client).
  - Inviting a person who already has an account now adds them instead of failing (migration 0010, a lookup only the server may call). Re-inviting changes the role.
- Your own client role wins: as owner of The Coach Architect workspace you're a client there, so flip its switch if you want to edit it yourself.
- Before the next staging deploy: apply migrations 0009 and 0010 to Supabase, then add yourself to the Agency team.
- 107 tests; migration 0010 checked on local Postgres (only the server role can call the lookup); console and dashboard checked in a browser.

## 2026-12-15 — Staging live; done-for-you switch (not yet deployed)
- Staging deployed on Pankaj's go: database in Keystone's Supabase (`tca`), Wrangler 4, bot @tca_client_bot, side panel fixed to the locked shape. Live address: tca-platform-staging.thecoacharchitect.workers.dev.
- Test client: The Coach Architect (agency pack), owner invite, terms accepted, Telegram linked.
- Fixed (not deployed): sign-in links returned to localhost — the return address is now sent as `?redirect_to=…/app`.
- "Client can edit" switch (migration 0009, not yet applied to Supabase, not deployed): off by default = done-for-you. Client people see everything, approve, tick off tasks, raise change requests, accept terms, link Telegram and handle data requests; adding/importing contacts, moving records, notes and other edits are refused by the server and by the database rules. The agency turns it on per client in the console. 103 tests; local Postgres check of the rules.
- Before the next deploy: apply migration 0009 to Supabase, then deploy.

## 2026-12-15 — Onboarding safety + deploy button
- Onboarding checks every funnel link before creating anything and removes the new workspace if installing still fails (parked item closed).
- `.github/workflows/deploy.yml`: runs only on Pankaj's click (staging/production, type DEPLOY): tests → checks all secrets exist → queue → deploy → secrets to Cloudflare in one bulk call (never printed) → Telegram webhook → health check → links in the summary. `checks.yml` runs tests on every push. `docs/GO_LIVE.md` lists every step and secret.
- 101 tests.

## 2026-12-15 — Platform-first: cleanup + funnel builder + template library
- Pankaj: build the platform first, then add clients one by one. Client setup notes, client names and client-specific Keystone flows moved out of the platform; demo data uses made-up businesses; packs are generic industry templates. Keystone brief now covers the generic connection only.
- The approved console design had a Custom funnel builder and Template library that hadn't been built (a JSON box stood in). Built both:
  - Migration 0007: funnel `status` (draft/live), step `app` + order, `funnel_templates` (agency only).
  - Builder: stages (add, rename, reorder, remove — refused while records are inside), On enter / While waiting / On exit steps with their app and Keystone path, wait hours, tasks on entry, entry list, exits to other funnels; Save changes; Test run (sends nothing); Save as template; new funnels start as drafts, take no records, are hidden from the client, and go live when the client approves "New process: …" in the dashboard or Telegram.
  - Template library: built-in industry funnels + saved templates; "Add and open in builder" installs as a draft with the workspace's own paths.
  - Console menu as designed: Clients, Funnel builder, Template library, Change requests, Usage & fair-use, Alerts, Billing (soon), Connections (soon).
- Dashboard brought in line with the approved design: menu Journey, Contacts (People/Companies), Pipelines, Inbox (soon — needs messaging), Tasks, Quotes & payments, Content, Approvals, Automations, Reports, Change requests, Settings; Journey now has the key-number tiles, "Waiting for your approval" (approve in place) and "Hot leads now"; Automations shows what runs, stage by stage, in plain words (no Keystone paths, no drafts).
- 99 tests; all migrations twice on Postgres; clients can't see templates or publish funnels themselves.

## 2026-12-15 — Database moved into Keystone's Supabase project
- Decision (Pankaj): Supabase free limit reached (AyeCircle + Keystone are both live), so no new project. The platform uses Keystone's project with its own `tca` schema.
- Migration 0000 creates the schema and grants; all migrations set `search_path = tca`; extensions go to `extensions`. The database client sends the schema with every request (`SUPABASE_SCHEMA`, default `tca`).
- `supabase/setup_all.sql` (all migrations in one paste). `test/rls_check_schema.sql`: Keystone-style `public` tables stay intact, nothing leaks into `public`, access rules hold.

## 2026-12-15 — Sprint 10: legal security
- Migration 0006: `terms_acceptances` (platform-written, one per version), `data_requests`, `contacts.erased_at`.
- Drafts for lawyer review: Terms of Use, Privacy Policy, Client Service Agreement, Data Processing Terms (DPDP roles, 72-hour breach help, sub-processors, 30-day deletion), served at `/legal/…`.
- Dashboard: "Before you continue" acceptance gate (owners 4 documents, others 2), agreement links in settings, per-person "Download their data" / "Erase this person".
- Retention in the existing daily run: dispatch records 90 days, audit 400 days.
- 88 tests; 0001–0006 run twice on Postgres; members read only their own acceptances, only owners see data requests.

## 2026-12-15 — Sprint 9: Kemtech sales + order operations
- Trading pack complete: B2B sales (RFQ → Quotation → Negotiation → PO), Order fulfilment (Production → QC → Dispatch → Invoiced → Paid), Account care (feedback, 60-day reorder reminder); prospecting `interested` and nurture `buying_signal` lead into sales.
- Export documents checklist at Dispatch (6 tasks); RFQ checklist; QC and production tasks.
- Won deal → order carries the company; payments covering an order move it to Paid automatically.
- Reports: unpaid invoices (owed, days waiting, overdue after 30 days). Fixed a stray "null" on the Reports page.
- docs/KEMTECH_SETUP.md; Keystone brief lists all trading paths.
- 83 tests.

## 2026-12-15 — Sprint 8: Kemtech prospecting (B2B)
- Migration 0005: stage checklists, task origin (no doubles on retry), orders linked to companies, company domain + name lookups.
- Stage checklists: entering a stage creates tasks linked to the record, with due times ({name} filled in). Meeting stage: agenda + price list prep.
- `POST /keystone/w/:ws/prospects`: company + people in one call, company matched by website domain or name, people linked with their role, company enters Prospecting.
- Company → deal carry-over (first person at the company becomes the deal contact).
- Trading pack, part 1: Prospecting (Target → Researched → Approach drafted → Contacted → Meeting) and Account nurture (30-day check-in).
- Dashboard: Contacts now has People / Companies / Tasks tabs (side panel stays one screen); company drawer with people, funnels, open tasks, timeline; tasks can be ticked off.
- 76 tests; 0001–0005 run twice on Postgres.

## 2026-12-15 — Sprint 7: Mindhood workspace + client zero
- Contact import from CSV (owners and the agency): reads quotes/commas/line breaks, common headers (Name, Mobile, WhatsApp, Email, Tags), keeps other columns as extra details, matches known people by email/phone and fills gaps only, optional tag and funnel, 250 rows per call with the page looping, row-numbered problems, audited.
- Coach pack: workshop no-show now goes to nurture.
- Agency pack for The Coach Architect's own workspace (client zero): prospects → agency sales → client onboarding → retainer renewal.
- Mindhood and client-zero workspaces seeded in the local preview; docs/MINDHOOD_SETUP.md; Keystone brief lists coach and agency paths and the ₹99 payment step.
- 70 tests.

## 2026-12-15 — Sprint 6: fine-tuning + digital security
- Migration 0004: `audit_log` (agency only), workspace `status`/`delete_after`, contact search column with a trigram index.
- Audit log for agency changes, deletes, approval decisions, exports, workspace deletion; `GET /admin/workspaces/:id/audit` and an activity log in the console.
- Rate limits (optional Workers binding `RATE_LIMITER`): per user, per workspace for Keystone, Telegram, admin per IP. Console locks if `ADMIN_TOKEN` is shorter than 32 characters.
- Server-side contact search (`?q=`), counts instead of reading rows in the overview, member emails in the console.
- CSV export for owners (formula-safe), "Download your data" in settings.
- Closing a workspace: changes stop, reading/export continue, deleted 30 days later by the existing 19:00 IST daily run (no new schedule).
- Phone layout: side panel becomes a compact top bar.
- docs/SECURITY.md: threat model, secrets, rotation, pre-launch checklist.
- 62 tests; migrations 0001–0004 run twice on Postgres 16; audit log hidden from clients.

## 2026-12-15 · Sprint 5 built: Traveleo — quotes, payments, content calendar, ad metrics, reports, lead intake, onboarding (local only)
- Migration 0003; Keystone lead intake enters the lead funnel; payment marks quotes accepted; reports view; one-call onboarding.

## 2026-12-15 · Sprints 2, 3 and 4 built: funnel engine, client dashboard + Telegram bot, agency console (local only)

**Done**
- **Sprint 2, funnel engine.** Migration `0002_funnels_approvals.sql` (funnels, stages, stage automations, links, memberships, dispatches). Engine: enter, move and exit; on-enter / while-waiting / on-exit Keystone calls; exit events start linked funnels, carrying records over (contact → deal → one shared order → contact); loop guard (2 entries in 30 days); exact-time wait timers (one Durable Object alarm per waiting record, ignored if the record moved on). Keystone calls are stored with an idempotency key, signed, retried after 1, 5 and 30 minutes, then shown as failed. Travel and coach packs.
- **Sprint 3, client dashboard + Telegram bot.** `/app` in the locked theme: glass curved side panel, journey cards with live counts, contacts with search, contact drawer with funnels, timeline and notes, pipeline boards with drag-and-drop and outcomes, approvals (approve / request changes / reject), change requests, Telegram linking. Sign-in by email link or Google through Supabase. Bot: one-time link codes, approvals with buttons, change notes by reply, Keystone alerts, daily summary at 19:00 IST (the only schedule).
- **Sprint 4, agency console.** `/console`: workspaces with health, contacts, records in funnels, approvals, requests, failed calls and a fair-use meter (starter 3,000 / growth 10,000 / scale 30,000 Keystone calls a month; internal uncapped); failed calls with Send again; change requests to size and close; new workspace; invites by email; install pack; custom funnel by JSON.
- **Checks:**
  - 46 tests pass; typecheck clean; Worker bundles (137 KB) with the timer and queue bindings.
  - Both migrations ran twice on Postgres 16. Access rules tested with simulated users: owners see only their funnels and can't change them; clients never see Keystone calls or Telegram codes; one active funnel entry per record; approvals decided once and their content locked; clients can't size their own requests or file them as someone else; viewers can't decide or move.
  - Both pages opened in headless Chromium on a local preview with sample data, with no errors: journey, pipeline drag-and-drop, contact drawer, approve, console overview, workspace drawer, failed calls.
- Fixed on the way: the strict content security policy blocked inline style attributes (bar widths were ignored), so styles are now applied through the DOM; "companys"; funnel card layout; a missing bracket in the console script.

**Decisions**
- Wait timers and retries live in the platform, event-driven (Durable Object alarms, Queue delays). No polling schedule.
- Funnel design (funnels, stages, automations, links) is agency-only; clients move records and decide approvals.
- Pages are served by the Worker with a strict content security policy; all server data is inserted as text, never as HTML.

**Known limits**
- The console shows members by user id, not name or email (Supabase doesn't expose emails to the platform's tables yet).
- The agency overview counts by reading rows; fine for a few clients, to be replaced with database counts before many workspaces.
- The dashboard's search filters the latest 200 contacts in the browser.

**Waiting on Pankaj**
- Private GitHub repo `tca-platform` (to push), a Supabase project, a Telegram bot for clients (BotFather), and approval before anything is deployed.

## 2026-12-15 · Sprint 1 built: workspaces and the CRM core (local only)

**Done**
- Supabase migration `0001_workspaces_crm.sql`: workspaces, members and roles, agency admins, contacts, companies, deals, orders, tickets, tasks, the activities timeline, row-level security on every table.
- Worker API for the client dashboard (`/api`), the agency console (`/admin`) and Keystone automations (`/keystone`, signed).
- Contact dedupe by email and phone, merging only into empty fields; phone numbers normalised by the workspace's country.
- Stage and status changes on deals and orders are written to the timeline of the record and its contact.
- 21 tests; migration and access rules checked on a local Postgres 16.

**Decisions**
- Built on Keystone's stack (Cloudflare Workers + Supabase), as a separate Worker. Keystone runs the automations; this platform keeps the client records.
- Automations write as `actor = automation` and cannot delete records.

## 2026-12-22 · Sprint 11 built: task modules, team access, GST reconciliation with history (local only)

**Done**
- Migration `0014_work_access_recon.sql` (not applied): role `user`, per-task access, seat limits, GST runs, per-decision rows with "changed by", final Excel and PDF stored per client. Checked on local Postgres: 46 pass, 0 fail.
- Worker API: `/work`, `/team`, `/recon/runs` (autosave, finish, files) and admin `/admin/workspaces/:id/modules`. 9 new tests, 120 passing in total.
- Dashboard: My work, GST reconciliation (upload, decisions, emails, Tally fixes, 3B working, History) and Team (owners, people, tasks, seat use). Help balloons, Done/Pending lists.
- Checked in a browser with the real Kemtech Oct-26 files as task user, owner and owner without the task. Totals match the standalone page (IGST claim 1,01,631.69).

**Decisions**
- Owners (max 2, equal rights) see everything and only view user decisions. Task users see only their tasks and that task's History. Each module includes owners + 2 users; extra seats are an upgrade.
- Last owner cannot be removed; every decision and Done mark records who and when; access is enforced in the database.

**Known limits**
- Console: Task modules section in the client drawer switches a task on or off and sets extra users.
- Spreadsheet libraries are bundled with the Worker (about 1.5 MB of assets).

**Waiting on Pankaj**
- Approval to apply migration 0014 to staging and for a staging release. Nothing has been applied or released.

## Marketing module, step 1 (local branch `marketing-module`; not committed, not deployed)

- Task module `marketing`, off per client until switched on in the console. `src/marketing.ts`, `web/marketing.js`.
- Setup (platforms, lead sources, steps, quantities, schedule, mix, brand, people) is agency only. Offers/topics and photo/video links: agency, or a client with the task when "Client can edit" is on.
- `supabase/migrations/0015_marketing.sql` (also in `setup_all.sql`). Apply after 0014. It adds `youtube` and `format` to content. Access checks: `test/rls_check_15.sql`.
- Not built: file upload (links only), planning, creation, approval flow, scheduling, posting, leads, limits, reports.

## Marketing module, step 2: connected accounts

My work > Marketing > Connections. Keystone connects and keeps every credential (see its
docs/CLIENT_CONNECTIONS.md); the platform asks it with a signed call and stores nothing
(src/connections.ts). Client sees status and instructions; only the agency changes them.
Needs KEYSTONE_URL and KEYSTONE_SHARED_SECRET, and Keystone's migration 0003. No TCA migration.

## 2026-12-23 · Marketing: calendar, approval, posting, image maker, leads, reports (local only, not live)
- Approved by the owner: (1) with "Client can edit" off, the client may still approve marketing posts or ask for changes;
  (2) a second schedule, every 15 minutes, publishes due approved posts and reads keyword comments.
- Needs migration `0016_marketing_calendar.sql` and the matching Keystone publish/comments actions before it can go live.
- Not tested against real Meta, LinkedIn, Supabase storage or Telegram. Not built: video making, AI text, comment auto-reply,
  AI caller, YouTube posting, LinkedIn comments.
- Later the same day, at the owner's request ("everything autonomous"): content engine (`src/generate.ts`, `src/render.ts`):
  daily planning and writing, rewrites on change requests, images via Cloudflare Browser Rendering, auto-send for
  approval. Needs secret `ANTHROPIC_API_KEY` and the `BROWSER` binding. Tested with a stand-in writer and drawer only.
- Writing budget (owner's decision): $5 per client per month, $7 with agency approval for that month (`src/budget.ts`,
  table `marketing_usage`, Report tab). A failed rewrite or slide draft is tried once only.
- Client Connect buttons (Meta, LinkedIn, Drive sign-in): built and tested with stand-ins; not live. See Keystone docs/CLIENT_CONNECTIONS.md.

## 2026-12-26 — YouTube posting
- YouTube Shorts can now be published automatically (formats: short and the four reel formats), through Keystone's new `youtube` connection. Connections page shows a YouTube card with a Connect button (sign-in only; no channel ID typing). Branch `youtube` (from `mm`), not merged, nothing deployed.
- Needs the Keystone `youtube-connection` branch released first, plus the Google Cloud side (YouTube Data API v3, redirect URI, test user).
