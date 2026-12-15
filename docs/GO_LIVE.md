# Go-live steps (platform only)

**Done by Claude (15 Dec):** all platform tables created in Keystone's Supabase project (`keystone-staging`, schema `tca`; Keystone's tables untouched; security advisor clean). The Supabase address and public key are already in the code. The Telegram webhook secret is worked out automatically.

Nothing deploys until you click the button in step 5.

## 1. Two switches in Supabase (2 minutes)
supabase.com/dashboard → **keystone-staging**:
1. **Project Settings → Data API → Exposed schemas** → add `tca` → **Save**.
2. **Authentication → Sign In / Providers** → turn **off** "Allow new users to sign up" → Save. (Keystone doesn't use Supabase sign-in.)

## 2. Telegram bot (1 minute)
Telegram → **@BotFather** → `/newbot` → a name → a username ending in `bot` → keep the token it sends.

## 3. Cloudflare API token (2 minutes)
dash.cloudflare.com → top-right profile → **My Profile → API Tokens → Create Token** → "Edit Cloudflare Workers" → **Use template** → Continue → **Create Token** → keep it. The **Account ID** is on Workers & Pages, on the right.

## 4. GitHub secrets (5 minutes)
github.com/thecoacharchitect-lang/tca-platform → **Settings → Secrets and variables → Actions → New repository secret**, one per row:

| Secret | Value |
|---|---|
| `SUPABASE_SERVICE_KEY` | Supabase → keystone-staging → Project Settings → API Keys → **service_role** (secret) key |
| `TELEGRAM_BOT_TOKEN` | from step 2 |
| `TELEGRAM_BOT_USERNAME` | the bot's username, without @ |
| `ADMIN_TOKEN` | a new random password of 40+ characters (your console login; keep it in your password manager) |
| `KEYSTONE_SHARED_SECRET` | the same value as in Keystone's secrets |
| `KEYSTONE_URL` | Keystone's staging address |
| `CLOUDFLARE_API_TOKEN` | from step 3 |
| `CLOUDFLARE_ACCOUNT_ID` | from step 3 |

## 5. Deploy
Repo → **Actions → Deploy → Run workflow** → **staging** → type `DEPLOY` → Run. The run summary shows the dashboard and console links.

After the first deploy: Supabase → Authentication → **URL Configuration** → add `<dashboard link>` to Redirect URLs (Claude will tell you the exact address).
