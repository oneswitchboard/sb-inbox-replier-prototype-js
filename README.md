# Switchboard Inbox Replier — Prototype (JavaScript)

An open-source prototype for AI-assisted SMS replies on Switchboard. Fork it, customize it, make it yours.

```
Switchboard webhook → Express (on Vercel) → compliance drop → AI draft
   → Postgres pending store → Slack approval → Switchboard send
```

**Nothing sends without your approval.** Every AI-drafted reply goes to Slack for a human to Approve, Edit, or Ignore. Sends are dry-run (logged, not delivered) until you set `SWITCHBOARD_LIVE=true`.

## How it works

1. Someone texts your Switchboard number
2. The server pulls the recent conversation thread for context
3. Your chosen AI model drafts a reply based on your custom rules (`reply_rules.md`)
4. The draft appears in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
5. You tap Approve → the reply sends. That's it.

## Customizing reply rules

**Do this before you deploy for real.** `reply_rules.md` ships with an example persona (a dog named Lincoln running for Municipal Mousecatcher) so there's something concrete to look at — it is not meant to go live as-is. Edit `reply_rules.md` in the project root to control the bot's persona, tone, and guardrails: who it is, what facts it can share, and what's off-limits. If you skip this step, every draft you're asked to approve will confidently be written as Lincoln the mousecatcher-candidate dog — easy to catch since nothing sends without your approval, but a sign you forgot this step.

You'll need your own fork of this repo to actually save and deploy these edits — see "Fork this repo" under [Deploy to Vercel → 2. Deploy to Vercel](#2-deploy-to-vercel) below.

See the [Reply Rules Guide](docs/reply-rules-guide.md) for a full walkthrough and examples.

## Getting started

This branch deploys straight to [Vercel](https://vercel.com) — Express runs as a single serverless function ([`api/index.js`](api/index.js)), and drafts persist in Postgres instead of the local SQLite file the `main` branch uses (serverless functions have no persistent disk between invocations).

## Deploy to Vercel

### Prerequisites

- A [Switchboard](https://oneswitchboard.com) account with API credentials
- An API key for your LLM provider (Anthropic, OpenAI, etc.)
- A [Vercel](https://vercel.com) account
- A [Supabase](https://supabase.com) account (free tier) for the Postgres database
- A Slack workspace

### 1. Create a Supabase Postgres database

1. Go to [supabase.com](https://supabase.com) → **New project** → pick a name and a database password → **Create**
2. Once it's up: **Project Settings → Connect → Direct Connection String**
3. Copy the **Connection string** (mode: **Transaction Pooler**). Serverless functions open a lot of short-lived connections, and the pooler is built for exactly that. It looks like:
   ```
   postgres://postgres.xxxx:[YOUR-PASSWORD]@aws-0-xxxx.pooler.supabase.com:6543/postgres
   ```
4. Substitute your actual database password for `[YOUR-PASSWORD]` — this is your `DB_URL`.

### 2. Deploy to Vercel

1. **Fork this repo** on GitHub (top-right **Fork** button) — you'll need your own copy to connect to Vercel and push your own changes to (like your customized `reply_rules.md`). Your fork will include this branch along with everything else.

   If you fork into a GitHub **organization** (not your personal account), Vercel's GitHub App needs to be authorized for that org specifically — a personal-account authorization doesn't extend to org-owned repos. Check `github.com/organizations/<org>/settings/installations` for whether "Vercel" is listed there; if not, that's usually why the repo doesn't show up when importing.

2. Go to [vercel.com/new](https://vercel.com/new) → **Import** the repo.

3. On the configuration screen:
   - **Framework Preset**: `Other` (this is a plain Node app, no framework/build step) — leave **Build Command**, **Output Directory**, and **Install Command** all at their defaults; nothing needs to be overridden.
   - **Environment Variables**: fill in the values below into a `.env` file, then use the **Import .env** option on this screen to upload it — it sets every variable in one shot instead of adding them individually:

```bash
WEBHOOK_USER=your-webhook-user
WEBHOOK_PASSWORD=pick-a-strong-password

SWITCHBOARD_ACCOUNT_ID=ac_...
SWITCHBOARD_SECRET_KEY=...
SWITCHBOARD_BASE_URL=https://api.oneswitchboard.com
SWITCHBOARD_LIVE=false                                  # flip to true when ready to send for real

USE_LLM=true
MODEL=anthropic:claude-sonnet-4-6       # or openai:gpt-4o, etc.
ANTHROPIC_API_KEY=sk-ant-...            # set the key for whichever provider you chose
# OPENAI_API_KEY=sk-...                 # uncomment if using OpenAI

SLACK_BOT_TOKEN=xoxb-...
SLACK_CHANNEL_ID=C...

DB_URL=postgres://...                   # the Supabase pooled connection string from step 1

DEBOUNCE_SECONDS=30
```

4. Click **Deploy**.

> **Branch gotcha:** the import screen doesn't reliably show a branch picker — it typically just deploys whatever your repo's default branch is (e.g. `main`), regardless of which branch you actually meant to deploy. If `main` doesn't have this code on it yet (for example, if you're deploying from a feature branch ahead of a pending PR), your first deployment will be empty/broken. To fix it:
> 1. In the project, go to **Settings → Environments** → click the **Production** environment → **Branch Tracking** → change the branch name to the one with your code → **Save**.
> 2. That alone won't redeploy the existing (wrong) deployment — trigger a manual one:
>    - Open the project → **Deployments** tab (left sidebar) → **Create Deployment** button (top-right)
>    - Choose **Branch-Based Deployment** → type in the branch name (e.g. `feature/vercel-setup`) → **Create Deployment**. (Or **Targeted Deployment** if you want an exact commit SHA instead of "latest on this branch".)
>    - This builds and deploys the branch directly, but it lands as a **preview** deployment unless that branch is already your tracked Production branch from step 1 — if you want it live on the main `*.vercel.app` domain, open the new deployment and use **Promote to Production**.
>
> You'll get a URL like `https://your-project.vercel.app`.

> **Deployment Protection gotcha:** every Vercel project has (at least) two URLs — a random **per-deployment** URL (e.g. `your-project-abc123.vercel.app`, shown next to each entry in the Deployments tab) and the stable **production domain** (shown under **Domains** in the project overview, e.g. `your-project.vercel.app`, no random suffix). By default, Vercel's Deployment Protection blocks unauthenticated requests to the per-deployment URLs — only the production domain stays public. Slack and Switchboard webhooks are unauthenticated external requests, so if you configure them with a per-deployment URL, they'll be silently blocked before ever reaching your code (you'll see Slack's "Your URL didn't respond with the value of the challenge parameter" error, and **nothing at all** in your Vercel function logs, since the request never reaches the function). **Always use the production domain** (the one under Domains, not the one next to a specific deployment) for the Slack and Switchboard URLs below.

### 3. Create a Slack bot

Same as any Slack app setup, just point the URLs at your Vercel deployment instead of a local server. **Use the production domain, not a per-deployment URL — see the note above.**

**Option A — App manifest (fastest):**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest**
2. Pick your workspace → **Next** → switch to the **JSON** tab
3. Paste the contents of [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json)
4. Replace `YOUR_SERVER_URL` with your Vercel deployment domain (e.g. `your-project.vercel.app`)
5. **Next** → **Create** → **Install to Workspace** → **Allow**
6. **OAuth & Permissions** → copy the **Bot User OAuth Token** (`xoxb-...`) → set as `SLACK_BOT_TOKEN` in Vercel's env vars

**Option B — Manual setup:**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Name it (e.g. "Reply Desk"), pick your workspace, click **Create App**
3. **OAuth & Permissions**: add `chat:write` and `channels:history` bot scopes → **Install to Workspace** → **Allow** → copy the **Bot User OAuth Token** (`xoxb-...`)
4. **Interactivity & Shortcuts**: toggle **On** → Request URL: `https://your-project.vercel.app/slack-interactions`
5. **Event Subscriptions**: toggle **On** → Request URL: `https://your-project.vercel.app/slack-events` → under **Subscribe to bot events**, add `message.channels`
   - If prompted, **reinstall the app** to the workspace

**Both options — finish up:**

6. In Slack, invite the bot to your channel: `/invite @Reply Desk`
7. Get your **channel ID**: right-click the channel name → **View channel details** → copy the ID at the bottom
8. Set `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` in Vercel's Environment Variables, then **redeploy** (Vercel → Deployments → ⋯ → Redeploy) so the function picks them up

### 4. Configure Switchboard inbound webhook

In Switchboard, set your inbound message webhook to:
- URL: `https://your-project.vercel.app/webhook`
- Auth: Basic auth with your `WEBHOOK_USER` / `WEBHOOK_PASSWORD`

### 5. Test it

1. Send a real text to your Switchboard number
2. A draft should appear in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
3. With `SWITCHBOARD_LIVE=false`, approving logs the send but doesn't actually deliver it

### 6. Go live

Once you're happy with the test: set `SWITCHBOARD_LIVE=true` in Vercel's env vars, redeploy, and approving a draft will send it for real.

## Burst debouncing

If someone sends a few texts in quick succession (e.g. "Hi" then "Are you open?" a few seconds apart), those get folded into a single draft instead of one draft per message — no extra setup or services required. It works by checking, on each inbound message, whether there's already a still-pending (unapproved) draft from that sender younger than `DEBOUNCE_SECONDS`; if so, the new text is appended and the draft is regenerated in place (same Slack message, updated). If not — either there's no pending draft, or the last one has aged past the window — it starts a fresh draft as usual.

Tune the window in `.env`:

```bash
DEBOUNCE_SECONDS=30   # defaults to 30 — should be longer than the gaps between a real user's texts
```

## Running tests

Needs a reachable Postgres database (`store.js` no longer uses SQLite on this branch):

```bash
createdb reply_desk_test   # one-time, needs a local Postgres
npm test
```

Point at a different database with `TEST_DB_URL` (defaults to `postgres://localhost:5432/reply_desk_test`); it's truncated before each run, so a shared/hosted Postgres works too, as long as it's not one you care about the contents of.

## Approval surfaces

- **Slack:** inline buttons on each draft — Approve, Edit (opens a thread for replacement text), Ignore
- **HTTP API:** `GET /pending`, `POST /approve/{id}`, `POST /edit/{id}` `{ "text": ... }`, `POST /ignore/{id}`

## Project layout

| File | Role |
|---|---|
| `app/main.js` | Express app: webhook in, approval endpoints, Slack callbacks |
| `app/drafting.js` | AI draft generation (Anthropic SDK / OpenAI SDK) |
| `app/switchboard.js` | Switchboard API client: fetch thread history + send replies |
| `app/store.js` | Postgres pending store + audit trail (`pg`), incl. burst debouncing |
| `app/approval.js` | Slack message builder + approval resolution |
| `app/config.js` | Env-driven settings (dotenv) |
| `api/index.js` | Vercel serverless entrypoint — wraps the Express app |
| `vercel.json` | Routes all paths to the single serverless function |
| `reply_rules.md` | Your custom reply rules — persona, tone, facts, guardrails |
| `tests/test_pipeline.js` | Automated gate tests (needs a reachable Postgres) |

## Docs

- [Reply Rules Guide](docs/reply-rules-guide.md) — how to customize the bot's behavior
- [FAQ & Troubleshooting](docs/faq.md) — common issues and answers

## Making it your own

This is a starting point, not a finished product. Some ideas for what to build on top:

- **Different approval surfaces** — swap Slack for Teams, Discord, email, or a custom web UI
- **Multiple phone numbers** — route different numbers to different rules or channels
- **Production hardening** — retry logic and idempotency on sends, rate limiting, proper logging and monitoring
