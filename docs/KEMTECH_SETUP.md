# Kemtech Impex workspace — setup

Workspace: `kemtech` · plan `scale` · trading / export pack (B2B). Contact: Ashish Gandhi. Scope assumptions are in docs/PARKED.md item 7 — confirm before go-live.

## Funnels
| Funnel | Record | Stages | Leaves to |
|---|---|---|---|
| Prospecting | company | Target → Researched → Approach drafted → Contacted (4-day follow-up) → Meeting (agenda + price list tasks) | `interested` → B2B sales · `not_now` → Account nurture |
| Account nurture | company | Cooling (30-day check-in) → Re-engage | `buying_signal` → B2B sales |
| B2B sales | deal | RFQ received (spec + cost tasks) → Quotation sent (3-day follow-up) → Negotiation → PO received | `won` → Order fulfilment · `lost` → Account nurture |
| Order fulfilment | order | Production / sourcing → Quality check → Dispatch (6 export document tasks) → Invoiced (30-day payment reminder) → Paid | `complete` → Account care |
| Account care | company | Feedback → Reorder due (60-day reminder) | `repeat` → B2B sales |

## How records move
- A company found by Keystone arrives with its people (`/prospects`); the same company is never added twice (matched by website or name).
- A yes creates a deal for the company, with its first person as the contact. A won deal creates the order for the same company, amount and currency.
- When payments recorded against an order cover its amount, the order moves to **Paid** by itself and the receipt automation runs.
- Reports → **Unpaid invoices** lists orders waiting at Invoiced, what's still owed, and which are past 30 days.
- Dashboard → Contacts → **Companies** and **Tasks** tabs.

## Keystone scenarios needed
See docs/KEYSTONE_BRIEF.md → trading pack paths.
