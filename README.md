# The Coach Architect platform

The agency platform of The Coach Architect: one workspace per client business, a CRM that is the client's dashboard, funnels, approvals and the agency console. Automations run on **Keystone**; this platform holds the clients' records and what they see.

Stack, same as Keystone: a Cloudflare Worker (TypeScript) and Supabase (Postgres, Mumbai).

## Sprint 1 (15–20 Dec 2026): workspaces and the CRM core

- **Workspaces.** Each client is one workspace (`workspaces`). People belong to workspaces with a role (`workspace_members`): owner, approver or viewer now; builder and account manager reserved for SaaS mode. Agency admins (`agency_admins`) see every workspace.
- **CRM records.** Contacts, companies, deals, orders, tickets and tasks, each with a `custom` field for client-specific data.
- **One timeline per customer** (`activities`): created, stage changed, won or lost, came in again, and anything Keystone adds (messages, calls, payments). Entries can be added, never edited.
- **Dedupe.** One contact per email and per phone in a workspace. `contacts/upsert` merges a returning lead into the existing contact and only fills gaps; it never overwrites what is already known. Phones are stored as `+<country><number>`, using the workspace's country for local numbers.
- **Row-level security.** The Worker forwards the signed-in person's own Supabase token, so the database itself decides what they can see: members read their workspace, viewers cannot change anything, nobody reaches another workspace.

## API

| Path | Who | Notes |
|---|---|---|
| `GET /api/me/workspaces` | signed-in person | their workspaces |
| `GET/POST /api/w/<ws>/<type>` | member | list (`?stage=…&limit=…&offset=…`) or add; type = contacts, companies, deals, orders, tickets, tasks |
| `GET/PATCH/DELETE /api/w/<ws>/<type>/<id>` | member | read, change, delete (owners only) |
| `GET /api/w/<ws>/<type>/<id>/timeline` | member | contacts, companies, deals, orders |
| `POST /api/w/<ws>/contacts/upsert` | member | add or merge |
| `POST /api/w/<ws>/activities` | member | add a timeline entry |
| `/admin/workspaces`, `/admin/workspaces/<ws>/members`, `/admin/workspaces/<ws>/…` | agency (`ADMIN_TOKEN`) | create workspaces, add people, work in any workspace |
| `/keystone/w/<ws>/…` | Keystone (signed) | same routes as `/api`, as an automation; cannot delete |

Keystone signs each call: header `X-Keystone-Timestamp` (Unix seconds, within 5 minutes) and `X-Keystone-Signature` = hex HMAC-SHA256 of `<timestamp>.<body>` with `KEYSTONE_SHARED_SECRET`.

## Checks

- `npm test`: 21 tests (access, validation, dedupe, timeline, the Supabase client).
- `npm run typecheck`, `npm run build:check`.
- `test/rls_auth_stub.sql` + the migration + `test/rls_check.sql` on a local Postgres check the row-level security rules for real.

Nothing is deployed. Deploying needs Pankaj's approval.
