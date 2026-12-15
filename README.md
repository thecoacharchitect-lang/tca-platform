# The Coach Architect platform

The agency platform of The Coach Architect: one workspace per client business, a CRM that is the client's dashboard, funnels that run each business process, approvals, change requests, a Telegram bot and the agency console. Automations run on **Keystone**; this platform holds the clients' records and decides when Keystone runs.

Stack, same as Keystone: a Cloudflare Worker (TypeScript), Supabase (Postgres, Mumbai), a Durable Object for exact-time wait timers and a Queue for retries. The database is Keystone's Supabase project: the platform's tables sit in their own `tca` schema (Keystone's stay in `public`); every request sends `Accept-Profile/Content-Profile: tca`. Setup: run `supabase/setup_all.sql`, then add `tca` to Exposed schemas.

## What's built

| Sprint | Delivers |
|---|---|
| 1 · Workspaces + CRM core | Workspaces and roles, contacts/companies/deals/orders/tickets/tasks, one timeline per customer, dedupe, row-level security |
| 2 · Funnel engine | Funnels and stages per record type; on-enter / while-waiting / on-exit Keystone automations; exit events that start other funnels (chain, branch, loop, parallel) with a loop guard; exact-time wait timers; Keystone calls kept, signed, retried and never doubled; travel and coach packs |
| 3 · Client dashboard + Telegram bot | `/app` in the locked theme: journey, contacts with timeline and notes, pipeline boards with drag-and-drop and outcomes, approvals, change requests, Telegram linking. Bot: one-tap approvals, change notes by reply, Keystone alerts, 19:00 IST daily summary |
| 4 · Agency console | `/console`: every workspace with health, fair-use meter, failed Keystone calls with Send again, change requests to size and close, new workspaces, invites, pack install, custom funnels |
| 5 · Quotes, payments, content, reports | Quotes, payments, content calendar, ad metrics, reports, lead intake, one-call onboarding |
| 6 · Fine-tuning + digital security | Audit log, rate limits, 32-char admin token, server search, counts, member emails, CSV export, workspace closing + 30-day deletion, phone layout, docs/SECURITY.md |
| 7 · Contact import + packs | CSV contact import (dedupe, batches, optional funnel), coach pack no-show path, agency/services pack |
| 8 · B2B prospecting | `/prospects` (company + people), company matching, stage checklists → tasks, Companies and Tasks tabs |
| 9 · B2B sales + operations | B2B sales, order fulfilment with export documents, account care, orders move to Paid when paid, unpaid invoices report |
| Funnel builder + template library | Console screens to the approved design: build and edit any funnel visually (stages, several steps per event with their app, waits, tasks, exits), drafts that run nothing until the client approves, a test run that sends nothing, save as template; template library of built-in industry funnels plus saved ones; usage page; Billing and Connections marked "soon" |
| 10 · Legal security | Draft agreement, privacy policy, DPA, terms of use at `/legal/…`; terms acceptance gate and records; person data download and erasure; retention clean-up |

## How funnels work

- A **funnel** runs on one record type (contact, company, deal, order, ticket) and has ordered **stages**.
- Each stage can call Keystone on **enter**, **wait** (once, after `wait_hours`, by an exact-time timer; ignored if the record moved on) and **exit**.
- Leaving a funnel has a named **exit event** (`qualified`, `not_ready`, `won`, `lost`, `complete`…). **Links** say which funnels it starts. Record types carry over: a qualified contact opens a deal; a won deal opens one order shared by Delivery and Operations; an order's contact enters Retention.
- **Loop guard:** a record can enter the same funnel at most twice in 30 days.
- Every Keystone call is stored first with an idempotency key, signed, sent, and retried after 1, 5 and 30 minutes; then it shows in the console as failed.

## API

| Path | Who | Notes |
|---|---|---|
| `GET /api/me/workspaces` | signed-in person | their workspaces |
| `GET/POST /api/w/<ws>/<type>`, `GET/PATCH/DELETE …/<id>` | member | type = contacts, companies, deals, orders, tickets, tasks |
| `GET …/<type>/<id>/timeline`, `…/funnels` | member | the record's timeline and funnel history |
| `POST /api/w/<ws>/contacts/upsert`, `POST …/activities` | member | add or merge; timeline entry |
| `GET /api/w/<ws>/funnels`, `GET …/funnels/<key>` | member | journey overview; board |
| `POST …/funnels/<key>/enter`, `POST …/memberships/<id>/move`, `…/exit` | member | move records |
| `GET …/approvals`, `POST …/approvals/<id>/decide` | member (owner/approver decides) | |
| `GET/POST …/requests`, `POST …/telegram/link` | member | |
| `/admin/overview`, `/admin/packs`, `/admin/dispatches`, `/admin/requests`, `/admin/workspaces/…` | agency (`ADMIN_TOKEN`) | console |
| `/keystone/w/<ws>/…` | Keystone (signed) | same as `/api` plus `POST approvals` and `POST notify`; cannot delete or decide |
| `GET …/export/<type>` | owner, agency | CSV download |
| `POST …/import/contacts` | owner, agency | CSV import, 250 rows per call (`offset`, `next_offset`) |
| `POST /keystone/w/<ws>/prospects` | Keystone, agency | B2B company + people into a company funnel |
| `GET …/companies/<id>/contacts` | member | people at a company |
| `GET …/terms`, `POST …/terms/accept` | signed-in person | terms to accept / record acceptance |
| `GET …/contacts/<id>/data`, `POST …/contacts/<id>/erase`, `GET …/data-requests` | owner, agency | data requests |
| `PATCH /admin/workspaces/<id>` (`status`), `GET …/audit` | agency | closing/reopening; activity log |
| `GET /legal/<doc>` | anyone | legal drafts |
| `/admin/workspaces/<id>/funnel-list`, `…/funnels/drafts`, `…/funnels/<key>/design` (GET/PUT), `…/status`, `…/simulate`, `…/send-for-approval`, `…/save-template`, `…/funnels/from-template` | agency | funnel builder |
| `GET /admin/templates`, `DELETE /admin/templates/<key>` | agency | template library |
| `POST /telegram/webhook` | Telegram (secret header) | bot |

Keystone signs each call to the platform: `X-Keystone-Timestamp` (Unix seconds, within 5 minutes) and `X-Keystone-Signature` = hex HMAC-SHA256 of `<timestamp>.<body>` with `KEYSTONE_SHARED_SECRET`. The platform signs its calls to Keystone's `/hook/<path>` the same way and adds `Idempotency-Key`.

## Run and check

- `npm test`: 98 tests.
- `npm run typecheck`, `npm run build:check`.
- Migrations 0000–0006 + `test/rls_check*.sql` (`rls_check_schema.sql` proves Keystone's own tables are untouched) on a local Postgres (with `test/rls_auth_stub.sql`) check row-level security for real.
- `npx vite-node scripts/local-server.ts`: local preview with sample data at `http://localhost:8788/app` and `/console`.

Nothing is deployed. Deploying needs Pankaj's approval: he clicks **Actions → Deploy → Run workflow** (staging or production, type DEPLOY). Steps and secrets: `docs/GO_LIVE.md`. Every push runs the tests (Checks); nothing deploys on push.
