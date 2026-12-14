# Brief for the Keystone chat: what The Coach Architect platform needs from Keystone

The Coach Architect platform (separate Worker, `tca-platform`) holds each client's CRM, funnels, approvals and Telegram bot. Keystone runs the automations. Four things connect them.

## 1. A workspace on every client scenario

- Each client scenario and run should carry the platform's `workspace_id` (UUID), so the agency console can show runs, usage and errors per client.
- Connections stay per workspace: one client's scenario must never use another client's connection.

## 2. The platform starts Keystone scenarios (funnel stages and approval decisions)

The platform calls `POST {KEYSTONE_URL}/hook/<path>`, where `<path>` is set per stage, e.g. `traveleo/lead-welcome`. Headers:

- `X-Keystone-Timestamp`: Unix seconds.
- `X-Keystone-Signature`: hex HMAC-SHA256 of `<timestamp>.<raw body>` with the shared secret `KEYSTONE_SHARED_SECRET` (same secret both ways; set as a Worker secret on both, never in code).
- `Idempotency-Key`: the same key on every retry of one call. Keystone should treat a repeated key as already done.

Body for a funnel stage:

```json
{
  "workspace_id": "…",
  "funnel": "sales",
  "stage": "quote_sent",
  "event": "enter",
  "membership_id": "…",
  "record_type": "deal",
  "record": { "id": "…", "title": "Mehta family · Sales", "contact_id": "…", "value": 7850, "currency": "AED" },
  "exit_event": "won",
  "to_stage": "booked"
}
```

`event` is `enter`, `wait` or `exit`. `exit_event` is set when a record leaves the funnel; `to_stage` is set when it moves to another stage.

Body for an approval decision (sent to the approval's `callback_path`):

```json
{ "workspace_id": "…", "approval_id": "…", "kind": "quote", "decision": "approved", "note": null, "payload": { } }
```

`decision` is `approved`, `rejected` or `changes_requested`. A later change note arrives with `decision: "changes_requested"` and the note.

Please verify the signature and time on `/hook`, and answer 2xx only when the run is accepted. The platform retries after 1, 5 and 30 minutes, then shows the call as failed.

Paths the travel pack expects (each prefixed with the workspace slug, e.g. `traveleo/`): `lead-welcome`, `ai-call-followup`, `nurture-educate`, `nurture-reengage`, `itinerary-draft`, `quote-send`, `quote-followup`, `payment-link`, `receipt-invoice`, `vendor-request`, `vendor-reminder`, `docs-checklist`, `docs-reminder`, `send-tickets`, `bon-voyage`, `review-request`, `referral-offer`.

Paths the coach pack expects (Mindhood, prefix `mindhood/`): `registration-confirm`, `zoom-link`, `post-workshop`, `nurture-educate`, `nurture-reengage`, `call-booking`, `proposal-followup`, `payment-link`, `program-welcome`, `review-request`, `referral-offer`.

Paths the agency pack expects (The Coach Architect's own workspace, prefix `coach-architect/`): `first-touch`, `first-touch-followup`, `reply-alert`, `nurture-educate`, `nurture-reengage`, `call-booking`, `proposal-followup`, `setup-invoice`, `kickoff-checklist`, `go-live-note`, `review-request`, `referral-offer`.

Paths the trading pack expects (Kemtech, prefix `kemtech/`): prospecting `company-research`, `outreach-draft`, `outreach-followup`, `meeting-booking`, `account-checkin`, `account-reengage`; sales `rfq-received`, `quotation-send`, `quotation-followup`, `po-confirm`; orders `production-start`, `dispatch-notice`, `invoice-send`, `payment-reminder`, `payment-receipt`; account care `order-feedback`, `reorder-reminder`.

Order payments: record them with `POST /keystone/w/<ws>/payments` including `order_id`; once paid payments cover the order amount, the platform moves the order to Paid itself (don't move it from Keystone too).

B2B prospects: `POST /keystone/w/<ws>/prospects` with `{"company":{"name","website","country","industry"},"people":[{"full_name","email","phone","role"}],"funnel":"lead"}`. The company is matched by website domain or name (never doubled); people are matched by email/phone and linked to the company; the company enters Prospecting at Target (or `stage`). `outreach-draft` should create an approval (kind `email`) so Kemtech approves every first message before Keystone sends it; on approval Keystone sends and moves the company to `contacted`.

For the ₹99 workshop: when Razorpay confirms payment, Keystone moves the person from Registered to Paid (`POST /keystone/w/<ws>/memberships/<id>/move` with `{"stage":"paid"}`) and records the payment (`POST /keystone/w/<ws>/payments`). After the session, attendees move to Attended; people who didn't join leave with the `no_show` event, which puts them into nurture.

## 3. Keystone writes into the CRM

Keystone calls the platform's `/keystone/w/<workspace_id>/…` routes, signed the same way:

| Call | Use |
|---|---|
| `POST …/contacts/upsert` | every new lead: adds or merges by email/phone |
| `POST …/activities` | timeline entries (`kind` like `call.completed`, linked to a contact, deal or order) |
| `POST …/funnels/<key>/enter` `{record_id, stage?}` | put a record into a funnel (e.g. a new lead into `lead`) |
| `POST …/memberships/<id>/move` `{stage}` / `…/exit` `{event}` | move it on (e.g. quote sent, payment received → `won`) |
| `POST …/approvals` `{kind, title, body?, preview_url?, contact_id?, deal_id?, callback_path}` | ask the client to approve; they get Telegram buttons |
| `POST …/notify` `{text, link?}` | alert the client on Telegram (hot lead, delay) |

Automations cannot delete records or decide approvals.

## 4. Nothing to schedule

Wait timers and retries live in the platform (exact-time alarms and a queue). Keystone only needs to react to `/hook` calls. The platform's only schedule is the 19:00 IST daily summary.
