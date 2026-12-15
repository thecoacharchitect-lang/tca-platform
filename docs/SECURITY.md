# Security — The Coach Architect platform

Phase: Digital security (Sprint 6). Legal security comes last (Sprint 10).

## Who can do what

| Caller | How it proves itself | Can |
|---|---|---|
| Client user (owner / approver / viewer) | Supabase sign-in token; the database checks every row (RLS) | Their own workspace only. Viewers read; owners/approvers act; only owners export |
| Agency (Pankaj) | `ADMIN_TOKEN`, 32+ characters, compared in constant time | Everything, through `/admin` and the console |
| Keystone | HMAC-SHA256 signature + timestamp (5-minute window), shared secret | Leads, contacts, approvals, metrics, payments for one workspace |
| Telegram | `X-Telegram-Bot-Api-Secret-Token` header; chats linked by one-time 15-minute codes | Decide approvals, send change notes |

## Threats and what stops them

| Threat | Protection |
|---|---|
| One client sees another's data | Row-level security on every table; the Worker forwards the user's own token, so the database refuses cross-workspace reads/writes (checked in `test/rls_check*.sql`) |
| Stolen/guessed admin token | 32-character minimum (console locks otherwise), constant-time compare, rate limit on `/admin` per IP |
| Forged Keystone calls / replays | Signature over timestamp + body; old timestamps refused; outbound calls carry an `Idempotency-Key` |
| Flooding | Optional Cloudflare rate-limit binding `RATE_LIMITER` keyed per user, per workspace (Keystone), Telegram, and admin IP |
| Script injection in pages | Strict CSP (`script-src 'self'`, no inline), all data inserted as text, `X-Frame-Options: DENY` |
| Search text turned into a query | Search input reduced to letters, digits and `@ . + -` before it reaches the database |
| Spreadsheet formula injection in exports | Cells starting with `= + - @` are prefixed with `'` |
| Silent changes | `audit_log` (agency-only) records every agency change, deletes, approval decisions, exports and workspace deletion |
| Data kept after a client leaves | Closing a workspace freezes changes; 30 days later the daily 19:00 IST run deletes it and everything under it |

## Legal security (Sprint 10)
- Drafts in `docs/legal/` (served at `/legal/…`): Terms of Use, Privacy Policy, Client Service Agreement, Data Processing Terms. **Drafts for a lawyer to review** — not legal advice.
- Everyone accepts Terms of Use + Privacy Policy; owners also accept the Client Service Agreement + Data Processing Terms for their workspace. Acceptance is stored with version, time, IP and browser (`terms_acceptances`, written by the platform only). Changing a version in `src/legal.ts` asks everyone to accept again.
- Data requests: owners can download everything about one person (JSON) or erase them (details blanked, timeline/tasks/funnel places deleted, marked do-not-contact; payments kept for accounts). Every request is logged in `data_requests` and the audit log.
- Retention (daily 19:00 IST run, no new schedule): outbound call records after 90 days, audit entries after 400 days, closed workspaces 30 days after closing.
- India's DPDP Act 2023 / DPDP Rules 2025: the client is the Data Fiduciary, we are the Data Processor. Breach: tell the client without delay so they can notify the Data Protection Board (detailed report within 72 hours) and the people affected.

## Sharing Keystone's Supabase project
- Platform tables live in schema `tca`; Keystone's tables in `public` are never touched (checked by `test/rls_check_schema.sql`).
- Both share one sign-in list (Supabase Auth) and one service key. Client users can only reach `tca` rows their membership allows; the service key stays in Worker secrets only.
- Keep public sign-ups off; clients join by invite.
- Split into its own project when moving to Supabase Pro.

## Secrets (Worker secrets only — never in code, chat or the repo)

`SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `ADMIN_TOKEN`, `KEYSTONE_SHARED_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`.

Make a strong value: `openssl rand -hex 32`. Set it: `npx wrangler secret put NAME --env production`.

### Rotating a secret
1. Make a new value.
2. `ADMIN_TOKEN`: put the new one; re-enter it in the console. Done.
3. `KEYSTONE_SHARED_SECRET`: put it in Keystone and the platform within the same few minutes (calls between fail in that gap and are retried by the outbox).
4. `TELEGRAM_WEBHOOK_SECRET`: put it, then call `setWebhook` again with the new `secret_token`.
5. `SUPABASE_SERVICE_KEY`: rotate in Supabase → Settings → API, then put it.

## Before launch checklist
- [ ] Both GitHub repos private (Keystone is public today — parked for Pankaj)
- [ ] All secrets set as Worker secrets, admin token 32+ characters
- [ ] `RATE_LIMITER` binding added in `wrangler.toml` (Workers rate limiting)
- [ ] Supabase: email sign-up off (invite only), Google OAuth redirect set to the real domain
- [ ] `rls_check*.sql` run against the real project
- [ ] Telegram webhook set with a secret token
- [ ] Pankaj approves the deploy
