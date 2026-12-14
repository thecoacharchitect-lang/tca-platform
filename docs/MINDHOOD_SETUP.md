# Mindhood workspace — setup

Workspace: `mindhood` · plan `internal` (no fair-use cap) · INR · Asia/Kolkata. Built on the coach pack.

## Funnels
| Funnel | Record | Stages | Leaves to |
|---|---|---|---|
| Workshop lead (₹99 Mind Sanitization) | contact | Registered → Paid → Attended | `qualified` → High-ticket sales · `not_ready` / `no_show` → Lead nurture |
| Lead nurture | contact | Cooling (72 h) → Educate (7 days) → Re-engage | `buying_signal` → High-ticket sales |
| High-ticket sales (3-month exclusive support program) | deal | Discovery call → Proposal (48 h follow-up) → Enrolled | `won` → Program delivery · `lost` → nurture |
| Program delivery | order | Onboarding → In program → Completed | `complete` → Renewal |
| Renewal | — | retention stages | — |

Program details are kept generic until Pankaj confirms them (parked item 16).

## Getting existing contacts in
Dashboard → Contacts → **Import CSV**. Columns like Name, Mobile/WhatsApp, Email, Tags are picked up; others are kept as extra details. Known people are matched by phone or email and only gaps are filled. Optionally tag the batch (e.g. `workshop-nov`) and add everyone to a funnel — use **Lead nurture** for past attendees. Note: the funnel's first message goes to each person, so only choose a funnel when that's wanted.

## Keystone scenarios needed
See docs/KEYSTONE_BRIEF.md → coach pack paths. The Meta lead form / registration page sends leads to `/keystone/w/<ws>/leads` (`funnel: "lead"`). Razorpay payment → move to Paid + record payment.

## The Coach Architect's own workspace (client zero)
Workspace `coach-architect`, agency pack: Prospects (Identified → Contacted → Replied) → Agency sales (Discovery call → Proposal sent → Signed) → Client onboarding (Kickoff → Build → Testing with client → Live) → Retainer renewal.
