# Switchboard Inbox Replier — Prototype (JavaScript)

An open-source prototype for AI-assisted SMS replies on Switchboard. Fork it, customize it, make it yours.

```
Switchboard webhook → Express → compliance drop → AI draft
   → SQLite pending store → Slack approval → Switchboard send
```

**Nothing sends without your approval.** Every AI-drafted reply goes to Slack for a human to Approve, Edit, or Ignore. Sends are dry-run (logged, not delivered) until you set `SWITCHBOARD_LIVE=true`.

## How it works

1. Someone texts your Switchboard number
2. The server pulls the recent conversation thread for context
3. Your chosen AI model drafts a reply based on your custom rules (`reply_rules.md`)
4. The draft appears in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
5. You tap Approve → the reply sends. That's it.

## Getting started

We recommend **[deploying to the cloud](docs/deploy.md)** for the easiest setup — no local install, no ngrok. The deploy guide covers Render (recommended), Vercel, and Cloudflare Workers.

If you'd prefer to run locally for development or testing, follow the local setup below.

## Local setup

### Prerequisites

- Node.js 18+ (20 recommended)
- A [Switchboard](https://oneswitchboard.com) account with API credentials
- An API key for your LLM provider (Anthropic, OpenAI, etc.)
- [ngrok](https://ngrok.com) (free tier works) for exposing your local server

### 1. Clone and install

```bash
git clone <repo-url> && cd sb-inbox-replier-prototype-js
bash run.sh   # installs node_modules, starts on :8080 with --watch
```

### 2. Configure `.env`

Copy `.env.example` to `.env` and fill in:

```bash
# Inbound webhook auth (Switchboard will send these when POSTing to your webhook)
WEBHOOK_USER=your-webhook-user
WEBHOOK_PASSWORD=your-webhook-password

# Switchboard API
SWITCHBOARD_ACCOUNT_ID=ac_...
SWITCHBOARD_SECRET_KEY=...
SWITCHBOARD_BASE_URL=https://api.oneswitchboard.com
SWITCHBOARD_LIVE=false                                  # flip to true when ready to send for real

# AI drafting — pick your provider
USE_LLM=true
MODEL=anthropic:claude-sonnet-4-6       # or openai:gpt-4o, etc.
ANTHROPIC_API_KEY=sk-ant-...            # set the key for whichever provider you chose
# OPENAI_API_KEY=sk-...                 # uncomment if using OpenAI

# Slack approval
SLACK_BOT_TOKEN=xoxb-...
SLACK_CHANNEL_ID=C...

DB_URL=sqlite:///pending.db
```

### 3. Create a Slack bot

**Option A — App manifest (fastest):**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest**
2. Pick your workspace → **Next** → switch to the **JSON** tab
3. Paste the contents of [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json)
4. Replace `YOUR_SERVER_URL` with your ngrok URL from step 4 (or use a static domain)
5. **Next** → **Create** → **Install to Workspace** → **Allow**
6. **OAuth & Permissions** → copy the **Bot User OAuth Token** (`xoxb-...`) → `SLACK_BOT_TOKEN` in `.env`

**Option B — Manual setup:**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Name it (e.g. "Reply Desk"), pick your workspace, click **Create App**
3. In the left sidebar, go to **OAuth & Permissions**:
   - Scroll to **Bot Token Scopes** and add: `chat:write`, `channels:history`
   - Click **Install to Workspace** → **Allow**
   - Copy the **Bot User OAuth Token** (`xoxb-...`) — this is your `SLACK_BOT_TOKEN`
4. In the left sidebar, go to **Interactivity & Shortcuts**:
   - Toggle **On**
   - Set Request URL to: `https:/<YOUR_SERVER_URL>/slack-interactions`
   - Click **Save Changes**
5. In the left sidebar, go to **Event Subscriptions**:
   - Toggle **On**
   - Set Request URL to: `https://<YOUR_SERVER_URL>/slack-events`
     *(your server and ngrok must be running for Slack to verify this URL)*
   - Under **Subscribe to bot events**, add: `message.channels`
   - Click **Save Changes**
   - If prompted, **reinstall the app** to the workspace

**Both options — finish up:**

6. In Slack, invite the bot to your channel: `/invite @Reply Desk`
7. Get your **channel ID**: right-click the channel name → **View channel details** → copy the ID at the bottom

### 4. Expose your server with ngrok

```bash
ngrok http 8080
# or with a free static domain (recommended — URL stays the same across restarts):
ngrok http --domain=your-static-domain.ngrok-free.app 8080
```

> **Note:** ngrok is for local development and testing only. For long-term use, [deploy to Render](docs/deploy.md) instead.

### 5. Configure Switchboard inbound webhook

In Switchboard, set your inbound message webhook to:
- URL: `https://<YOUR_SERVER_URL>/webhook`
- Auth: Basic auth with your `WEBHOOK_USER` / `WEBHOOK_PASSWORD`

### 6. Test it

1. Start the server: `bash run.sh`
2. Send a real text to your Switchboard number
3. A draft should appear in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
4. With `SWITCHBOARD_LIVE=false`, approving logs the send but doesn't actually deliver it

## Customizing reply rules

Edit `reply_rules.md` in the project root to control the bot's persona, tone, and guardrails. This is where you tell the AI who it is, what facts it can share, and what's off-limits.

See the [Reply Rules Guide](docs/reply-rules-guide.md) for a full walkthrough and examples.

## Running tests

```bash
npm test
```

## Approval surfaces

- **Slack:** inline buttons on each draft — Approve, Edit (opens a thread for replacement text), Ignore
- **HTTP API:** `GET /pending`, `POST /approve/{id}`, `POST /edit/{id}` `{ "text": ... }`, `POST /ignore/{id}`

## Project layout

| File | Role |
|---|---|
| `app/main.js` | Express app: webhook in, approval endpoints, Slack callbacks |
| `app/drafting.js` | AI draft generation (Anthropic SDK / OpenAI SDK) |
| `app/switchboard.js` | Switchboard API client: fetch thread history + send replies |
| `app/store.js` | SQLite pending store + audit trail (better-sqlite3) |
| `app/approval.js` | Slack message builder + approval resolution |
| `app/config.js` | Env-driven settings (dotenv) |
| `reply_rules.md` | Your custom reply rules — persona, tone, facts, guardrails |
| `tests/test_pipeline.js` | Automated gate tests |

## Docs

- [Deploying to the Cloud](docs/deploy.md) — Render (recommended), Vercel, or Cloudflare Workers
- [Local Development](docs/quickstart.md) — run on your machine with ngrok (for testing & development)
- [Reply Rules Guide](docs/reply-rules-guide.md) — how to customize the bot's behavior
- [FAQ & Troubleshooting](docs/faq.md) — common issues and answers
- [Redis Debouncing](docs/redis-debounce.md) — optional burst coalescing for multi-worker / serverless deploys

## Making it your own

This is a starting point. Some ideas for what to build on top:

- **Different approval surfaces** — swap Slack for Teams, Discord, email, or a custom web UI
- **Multiple phone numbers** — route different numbers to different rules or channels
- **Burst debouncing** — add [Redis-based debouncing](docs/redis-debounce.md) to coalesce rapid-fire messages from the same sender
- **Production hardening** — Postgres instead of SQLite, retry logic on sends
