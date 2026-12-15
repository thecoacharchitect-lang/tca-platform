# Parked for Pankaj — platform items

Setup (needs you, with step-by-step guidance at the time)
1. ~~Create the private GitHub repo~~ — done 15 Dec (thecoacharchitect-lang/tca-platform). Pushing today evening.
2. Database — DECIDED 15 Dec: no new Supabase project (free limit reached: AyeCircle + Keystone). The platform lives inside Keystone's project in its own `tca` schema. When we go live you will: (a) paste supabase/setup_all.sql into Keystone project → SQL Editor → Run; (b) Project Settings → Data API → Exposed schemas → add `tca` → Save. Both only after you approve go-live.
   - Decide: client users and Keystone share one sign-in list. Keep "Allow new users to sign up" OFF in Authentication → Sign In / Providers (clients are invited only) — check this doesn't affect Keystone.
3. Create the client Telegram bot with BotFather (steps in docs/GO_LIVE.md).
4. Keystone side is handled by Keystone's developer.
5. Keystone repo visibility — DECIDED 15 Dec: Pankaj keeps it public.
6. Approve before any deployment.

Decisions
7. Package prices and fair-use run limits (now: Starter 3,000 / Growth 10,000 / Scale 30,000 per month).
8. Name for the client CRM/dashboard.
9. Data kept 30 days after a client leaves — confirm.
10. Hosting region (assumed Mumbai for data, Cloudflare global edge).
11. Client agreement terms (drafts in Sprint 10, for a lawyer to review).
12. When to register The Coach Architect as a business (contracts need the legal name).
13. ~~Onboarding partial failure~~ — fixed 15 Dec (links checked first; rolled back on failure).
14. Legal drafts (docs/legal/) — have a lawyer review them; fill in the legal entity name (needs item 12), a contact email for data requests, payment terms (7 days?), notice period (30 days?), support response time, and the courts (Pune?).
15. Sub-processors list in the DPA — confirm the email/messaging/calling/AI providers each client uses.
16. Should the terms gate also block changes on the server (today it blocks the dashboard screen; the records are kept either way)?



Client items live outside the platform (client notes), handled one client at a time after the platform is live.

21. Supabase legacy keys retire in early 2027: switch the platform from the legacy anon/service_role keys to the new publishable/secret keys before then (Claude, small change).
22. Branded emails (Pankaj, 15 Dec): invite and sign-in emails in The Coach Architect brand, sent from our own address. Needs (a) branded HTML templates (Claude) pasted into Supabase → Authentication → Email Templates, and (b) a custom sender via SMTP (e.g. Brevo) under Authentication → SMTP Settings — also lifts Supabase's low default email limit.
