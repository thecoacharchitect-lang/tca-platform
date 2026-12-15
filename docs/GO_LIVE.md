# Go-live steps (platform only)

Nothing deploys until you click the button in step 4.

## 1. Database (Keystone's Supabase project, once)
1. supabase.com/dashboard → Keystone's project → **SQL Editor** → New query → paste all of `supabase/setup_all.sql` → **Run**. Safe to run again later.
2. **Project Settings → Data API → Exposed schemas** → add `tca` → Save.
3. **Authentication → Sign In / Providers** → turn **off** "Allow new users to sign up" (clients join by invite).
4. **Authentication → URL Configuration** → after the first deploy, add the platform address + `/app` to Redirect URLs.

## 2. Telegram bot (once)
Telegram → **@BotFather** → `/newbot` → a name → a username ending in `bot` → copy the token it gives you.

## 3. GitHub secrets (once)
Repo `tca-platform` → **Settings → Secrets and variables → Actions → New repository secret**, one per row:

| Secret | Where it comes from |
|---|---|
| `SUPABASE_URL` | Supabase → Project Settings → API Keys → Project URL |
| `SUPABASE_ANON_KEY` | same page → anon / publishable key |
| `SUPABASE_SERVICE_KEY` | same page → service_role / secret key |
| `TELEGRAM_BOT_TOKEN` | BotFather (step 2) |
| `TELEGRAM_BOT_USERNAME` | the bot's username, without @ |
| `ADMIN_TOKEN` | a new random password, 40+ characters (any password manager's generator) — your console login |
| `TELEGRAM_WEBHOOK_SECRET` | another random password, 40+ characters |
| `KEYSTONE_SHARED_SECRET` | the same value you put in Keystone's secrets |
| `KEYSTONE_URL` | Keystone's staging address (from Keystone's developer) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template → Continue → Create |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages → shown on the right |
| `APP_URL` *(optional)* | only if you use your own domain later, e.g. `https://app.coacharchitect.site` |

## 4. Deploy (each time)
Repo → **Actions → Deploy → Run workflow** → choose **staging** → type `DEPLOY` → Run.
It runs the tests, deploys, puts the secrets on Cloudflare, connects the Telegram bot, checks health, and shows the dashboard and console links in the run summary.

Production: the same, choosing **production**, only after staging is tested and you approve.
