# Brief for the Keystone developer — connecting Keystone to The Coach Architect platform

**From:** The Coach Architect platform (separate Cloudflare Worker, repo `thecoacharchitect-lang/tca-platform`)
**Date:** 15 Dec 2026 · **Scope now:** the generic Keystone ↔ platform connection only (target ~17 Dec)

The platform holds each client's CRM, funnels, approvals and Telegram bot, and decides *when* something should happen. Keystone *does* it (messages, calls, AI, app connections). The two talk over signed HTTPS calls in both directions.

---

## 0. Before anything: three checks on Keystone's side

1. **Old secrets in the repo.** The Keystone repo is public (Pankaj's decision). Please check the full git history for any committed keys, tokens or passwords. Replace any you find; deleting them from the code isn't enough.
2. **Shared Supabase project.** The platform's tables will live inside **Keystone's Supabase project**, in their own schema **`tca`**. Keystone's tables in `public` are not touched. Please:
   - never create or change anything in the `tca` schema;
   - tell Pankaj whether Keystone needs **"Allow new users to sign up"** (Authentication → Sign In / Providers) switched on. The platform wants it **off**, because clients join by invite only. Both share one sign-in list.
3. **Shared secret.** Pankaj will create one random secret, `KEYSTONE_SHARED_SECRET`. Store it as a Keystone Worker secret (never in code or chat). The platform uses the same value.

---

## 1. Signing (both directions)

- `X-Keystone-Timestamp`: Unix seconds. Refuse anything older than 5 minutes.
- `X-Keystone-Signature`: hex HMAC-SHA256 of `<timestamp>.<raw body>` using `KEYSTONE_SHARED_SECRET`.
- Platform → Keystone calls also carry `Idempotency-Key`. The same key is sent on every retry of one call, so treat a repeated key as already done.

## 2. Platform → Keystone: `POST {KEYSTONE_URL}/hook/<path>`

The platform calls this when a record enters, waits in or leaves a funnel stage, and when a client decides an approval. Answer **2xx only when the run is accepted**. The platform retries after 1, 5 and 30 minutes, then shows the call as failed in the agency console.

**Stage body:**
```json
{
  "workspace_id": "…", "funnel": "sales", "stage": "quote_sent", "event": "enter",
  "membership_id": "…", "record_type": "deal",
  "record": { "id": "…", "title": "Mehta family · Sales", "contact_id": "…", "value": 7850, "currency": "AED" },
  "exit_event": "won", "to_stage": "booked"
}
```
`event` is `enter`, `wait` or `exit`. `exit_event` is set when a record leaves the funnel; `to_stage` is set when it moves to another stage.

**Approval decision body** (sent to the approval's `callback_path`):
```json
{ "workspace_id": "…", "approval_id": "…", "kind": "quote", "decision": "approved", "note": null, "payload": {} }
```
`decision` is `approved`, `rejected` or `changes_requested`. A later change note arrives as `changes_requested` with the note.

## 3. Keystone → Platform: `{PLATFORM_URL}/keystone/w/<workspace_id>/…` (signed)

| Call | Use |
|---|---|
| `POST …/leads` `{full_name, email?, phone?, source, tags?, funnel?}` | every new lead: adds or merges the contact by email/phone and puts it into the lead funnel (default `lead`) |
| `POST …/contacts/upsert` | add or merge a contact without a funnel |
| `POST …/activities` `{kind, summary, contact_id?/deal_id?/order_id?}` | timeline entries, e.g. `call.completed`, `message.sent` |
| `POST …/memberships/<id>/move` `{stage}`, `…/exit` `{event}` | move a record on (e.g. quote sent; paid → `won`) |
| `POST …/approvals` `{kind, title, body?, preview_url?, contact_id?, deal_id?, callback_path}` | ask the client to approve; they get Telegram buttons |
| `POST …/payments` `{amount, currency, status, provider, provider_ref, contact_id?/deal_id?/quote_id?}` | record a payment; the same `provider_ref` twice is ignored; a paid payment marks its quote accepted |
| `POST …/metrics` `[{day, source, spend, currency, impressions, clicks, leads}]` | daily ad numbers for the client's reports (same day + source is replaced) |
| `POST …/notify` `{text, link?}` | alert the client on Telegram (hot lead, delay) |

Automations cannot delete records or decide approvals.

## 4. What to build now: the generic connection only

Signing both ways, the `Idempotency-Key` check, and a platform client covering every call in section 3. **No client flows yet.** Each client's flows are handed over separately, one client at a time, once the platform is live and that client is onboarded.

## 5. Path names

Each funnel stage names a hook path `<workspace-slug>/<step>` (e.g. `<slug>/lead-welcome`). The platform's industry templates (travel agency, coach/trainer, agency/services, trading/export) list the steps they use. The exact list for a client comes with that client's handover.

## 6. Nothing to schedule

Wait timers and retries live in the platform. Keystone only reacts to `/hook` calls and sends the calls above when something happens. The platform's only schedule is its 19:00 IST daily run.

## What Keystone will receive from Pankaj

- The platform's web address (after the staging deploy, about 17 Dec).
- The shared secret, entered by Pankaj straight into Keystone's secrets.
- Each client's `workspace_id` and flow list, one client at a time.
