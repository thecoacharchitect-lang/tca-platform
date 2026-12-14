# Brief for the Keystone chat: what The Coach Architect platform needs from Keystone

The Coach Architect platform (separate Worker, `tca-platform`) now holds each client's CRM in its own workspace. Keystone keeps running the automations. To work together, Keystone needs three things. Nothing here is urgent before Sprint 2 (18–24 Dec).

## 1. A workspace on every client scenario

- Each client scenario and run should carry the platform's `workspace_id` (a UUID), so runs, usage and errors can be shown per client in the agency console.
- Connections stay per workspace: a scenario for one client must never use another client's connection.

## 2. Writing into the CRM

Keystone calls the platform's `/keystone/w/<workspace_id>/…` routes, signed:

- Header `X-Keystone-Timestamp`: Unix seconds.
- Header `X-Keystone-Signature`: hex HMAC-SHA256 of `<timestamp>.<raw body>`, using the shared secret `KEYSTONE_SHARED_SECRET` (set on both Workers, never in code).
- Calls older than 5 minutes are refused.

Routes Keystone will use most:

| Call | Use |
|---|---|
| `POST /keystone/w/<ws>/contacts/upsert` | every new lead (Meta lead form, website, DM, missed call): adds or merges by email/phone |
| `POST /keystone/w/<ws>/activities` | timeline entries: message sent, call completed, payment received (`kind` like `call.completed`, linked to a contact, deal or order) |
| `PATCH /keystone/w/<ws>/deals/<id>` | move a deal's stage or mark it won/lost |
| `POST /keystone/w/<ws>/orders` | create an order after payment |

Automations cannot delete records.

## 3. Being started by the platform (needed in Sprint 2)

When a contact enters, waits in or leaves a funnel stage, the platform will call the Keystone scenario attached to that stage with the record and workspace. Proposed: `POST /hook/<path>` on Keystone, with the same signing in the other direction, and a body like `{ "workspace_id", "funnel", "stage", "event": "enter" | "wait" | "exit", "record": {…} }`. Please confirm or suggest the shape Keystone prefers.
