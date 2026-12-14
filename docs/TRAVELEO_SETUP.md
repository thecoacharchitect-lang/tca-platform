# Traveleo FZ LLC: setup on The Coach Architect platform

Go-live target: 19 Jan 2027. Everything Traveleo needs is built and tested; this is the order to switch it on once staging exists.

## 1. Create the workspace (one call)

`POST /admin/onboard` with:

```json
{
  "workspace": { "slug": "traveleo", "name": "Traveleo FZ LLC", "plan": "scale", "currency": "AED", "timezone": "Asia/Dubai" },
  "pack": "travel",
  "invites": [{ "email": "<Sanchit's email>", "role": "owner" }]
}
```

This creates six funnels and their links:

| Funnel | Runs on | Stages | Leads to |
|---|---|---|---|
| Lead | contact | Captured → Engaged (48 h wait) → Qualified | qualified → Sales; not ready → Lead nurture |
| Lead nurture | contact | Cooling (72 h) → Educate (7 days) → Re-engage | buying signal → Sales |
| Sales | deal | Enquiry → Quote sent (24 h) → Booked | won → Delivery + Booking fulfilment; lost → Lead nurture |
| Delivery | order | Paid → Docs ready → Trip done | complete → Retention |
| Booking fulfilment (operations) | order | Booked → Vendor confirmations (24 h) → Visa / docs (48 h) → Tickets issued → Travelling → Closed | |
| Retention | contact | Review → Referral → Repeat | repeat → Sales |

## 2. Keystone scenarios to build (Keystone chat)

Each is called by the platform at `/hook/traveleo/<name>`, signed, with the record in the body:

`lead-welcome`, `ai-call-followup`, `nurture-educate`, `nurture-reengage`, `itinerary-draft`, `quote-send`, `quote-followup`, `payment-link`, `receipt-invoice`, `vendor-request`, `vendor-reminder`, `docs-checklist`, `docs-reminder`, `send-tickets`, `bon-voyage`, `review-request`, `referral-offer`.

And Keystone calls the platform:

| When | Call |
|---|---|
| A lead arrives (Meta lead form, website, Instagram DM, missed call) | `POST /keystone/w/<ws>/leads` (adds or merges the contact and puts it in Lead) |
| An itinerary or quote is drafted | `POST …/quotes`, then `POST …/approvals` with `callback_path: traveleo/quote-decision` |
| A social post is drafted | `POST …/approvals` (`callback_path: traveleo/post-decision`), then `POST …/content` with that `approval_id` |
| A payment arrives (Razorpay / Stripe webhook) | `POST …/payments` with `provider` and `provider_ref` (a repeated webhook is ignored), then `POST …/memberships/<id>/exit {event: "won"}` |
| An AI call ends | `POST …/activities {kind: "call.completed", payload: {outcome, minutes}}` |
| Hot lead or delay | `POST …/notify` (Telegram) |
| Every night | `POST …/metrics` with yesterday's spend, clicks and leads per ad source |

## 3. Traveleo's people

1. Sanchit gets the invite email, signs in at `/app`.
2. In **Telegram & settings**, he taps **Connect Telegram**, then Start in the bot. Approvals, alerts and the 19:00 summary arrive there (Traveleo is in Dubai: 19:00 IST is 17:30 there).

## 4. Before go-live (Sprint 6 checks)

- Shadow week: Keystone sends real leads to staging; no messages leave until each scenario is switched live in Keystone.
- Sanchit approves one quote and one post end to end.
- Agency console shows Traveleo healthy, no failed calls.
