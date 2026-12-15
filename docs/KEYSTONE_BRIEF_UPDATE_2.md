# Keystone brief — update 2 (replaces Stage 2 and 3 of the earlier plan)

**From:** The Coach Architect platform · **Date:** 15 Dec 2026

## What changed, in one line

Pankaj's decision: **finish the platform first, then add clients one at a time.** So no client-specific work goes into Keystone for the platform right now.

## 1. Keep Stage 1 exactly as it is

Your Stage 1 work stays: signed calls both ways, the `Idempotency-Key` check, and the platform client covering every call in section 3 of the first brief. **Nothing in Stage 1 changes.**

## 2. Undo only the Traveleo / Kemtech platform work, if any was started

The earlier plan's Stage 2 (the 17 `traveleo/` flows, Traveleo Meta leads → `/leads`, ad numbers → `/metrics`, payments → `/payments`) is **cancelled for now**. Nothing was asked for Kemtech; if anything Kemtech-related was built for the platform, it's cancelled too.

Please, in this order:
1. **List** every scenario, flow, connection or hook path you created **for the platform** since the first brief that is specific to Traveleo or Kemtech (e.g. anything under `traveleo/…` or `kemtech/…`).
2. **Show that list to Pankaj** and wait for his yes.
3. Then remove **only those items**.

Do **not** touch anything else:
- Scenarios, connections and data that existed in Keystone **before** the first platform brief stay exactly as they are, including any older Traveleo or Kemtech work. That isn't part of this change.
- No other client's or Pankaj's own scenarios are affected.
- If you're unsure whether something belongs to the platform work, leave it and ask Pankaj.

## 3. New Stage 2: generic, client-free

Goal: any client's flows can be plugged in later **without changing Keystone's code**.

| Step | What | Done when |
|---|---|---|
| 2a | **Hook router.** `POST /hook/<workspace-slug>/<step>` looks up which scenario to run from a table (slug + step → scenario). Unknown paths answer **404** (the platform then shows them as failed in its console) and never crash. | A path can be pointed at a scenario by adding a row, no deploy |
| 2b | **A test path.** `/hook/<any-slug>/ping` runs a tiny built-in scenario that calls back the platform's `POST /keystone/w/<workspace_id>/activities` with `{"kind":"keystone.ping","summary":"Keystone reached"}`. | The ping shows on the record's timeline in the platform |
| 2c | **End-to-end test on staging** with a **demo workspace** (made-up business, no real client data), once the platform's staging is up (~17 Dec): ping both ways, a repeated `Idempotency-Key` ignored, a bad signature refused, a slow answer retried. | All four pass; Pankaj sees the result |

Everything stays on staging. Nothing goes live without Pankaj's yes.

## 4. Later: clients, one at a time

When Pankaj onboards a client on the platform, you'll get a **separate handover for that client only**: its `workspace_id`, slug, the list of steps (each with a plain-words description), the channel per step, and the message wording to draft for his approval. With 2a in place, that's adding rows and building the scenarios, nothing else.

## Settled from your checks (no action)

- Old secrets in the repo: none found. Thanks.
- Supabase: Keystone doesn't use Supabase sign-in, so public sign-up will be switched off. The platform's tables live in the `tca` schema; Keystone never touches it.
- Shared secret: Pankaj puts the same value in Keystone's secrets and the platform's.

## Questions you asked earlier

- **Traveleo channel and message wording:** on hold until Traveleo is onboarded (section 4).
- **Meeting alarms (Pushover or Telegram):** Keystone's own matter, Pankaj decides separately.
