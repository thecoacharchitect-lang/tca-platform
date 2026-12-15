# Parked for Pankaj — to go through together after Sprint 10

Setup (needs you, with step-by-step guidance at the time)
1. ~~Create the private GitHub repo~~ — done 15 Dec (thecoacharchitect-lang/tca-platform). Pushing today evening.
2. Database — DECIDED 15 Dec: no new Supabase project (free limit reached: AyeCircle + Keystone). The platform lives inside Keystone's project in its own `tca` schema. When we go live you will: (a) paste supabase/setup_all.sql into Keystone project → SQL Editor → Run; (b) Project Settings → Data API → Exposed schemas → add `tca` → Save. Both only after you approve go-live.
   - Decide: client users and Keystone share one sign-in list. Keep "Allow new users to sign up" OFF in Authentication → Sign In / Providers (clients are invited only) — check this doesn't affect Keystone.
3. Create the client Telegram bot with BotFather.
4. Paste docs/KEYSTONE_BRIEF.md into the Keystone chat.
5. Keystone repo visibility — DECIDED 15 Dec: Pankaj keeps it public.
6. Approve before any deployment.

Decisions
7. Kemtech scope — assumptions built in Sprints 8–9, to confirm with Ashish:
   - Kemtech sells to companies (B2B), in India and abroad; prospects are found and researched by Keystone (AI) and every first email is approved by Kemtech before it goes.
   - Outreach by email (LinkedIn/WhatsApp only if you open them); follow-up after 4 days; a quiet company is checked in again after 30 days.
   - Sales: RFQ → quotation (follow-up after 3 days) → negotiation → purchase order.
   - Orders: production/sourcing → quality check → dispatch (export documents checklist) → invoice (payment reminder after 30 days) → paid.
   - Export documents: commercial invoice, packing list, certificate of origin, shipping bill, bill of lading / airway bill, insurance certificate.
   - Reorder reminder 60 days after an order is paid.
8. WhatsApp: travel-pack steps that send WhatsApp go through Keystone — confirm that's inside the current scope.
9. Package prices and fair-use run limits (now: Starter 3,000 / Growth 10,000 / Scale 30,000 per month).
10. Name for the client CRM/dashboard.
11. Data kept 30 days after a client leaves — confirm.
12. Hosting region (assumed Mumbai for data, Cloudflare global edge).
13. Client agreement terms (drafts in Sprint 10, for a lawyer to review).
14. When to register The Coach Architect as a business (contracts need the legal name).
15. Sanchit's email for the Traveleo invite.
16. Mindhood high-ticket program details (kept generic as "3-month exclusive support program").
17. Onboarding: if adding funnels fails halfway, the workspace stays half set up — fix now or later?
18. Legal drafts (docs/legal/) — have a lawyer review them; fill in the legal entity name (needs item 14), a contact email for data requests, payment terms (7 days?), notice period (30 days?), support response time, and the courts (Pune?).
19. Sub-processors list in the DPA — confirm the email/messaging/calling/AI providers each client uses.
20. Should the terms gate also block changes on the server (today it blocks the dashboard screen; the records are kept either way)?

