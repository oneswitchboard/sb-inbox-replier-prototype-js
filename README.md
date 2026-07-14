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

## Customizing reply rules

**Do this before you run it for real.** `reply_rules.md` ships with an example persona (a dog named Lincoln running for Municipal Mousecatcher) so there's something concrete to look at — it is not meant to go live as-is. Edit `reply_rules.md` in the project root to control the bot's persona, tone, and guardrails: who it is, what facts it can share, and what's off-limits. If you skip this step, every draft you're asked to approve will confidently be written as Lincoln the mousecatcher-candidate dog — easy to catch since nothing sends without your approval, but a sign you forgot this step.

If you want to keep your customized rules under version control, fork this repo first (top-right **Fork** button on GitHub) rather than editing a clone with no remote of your own.

See the [Reply Rules Guide](docs/reply-rules-guide.md) for a full walkthrough and examples.

## Getting started

This prototype is designed to run locally on your own machine, using ngrok to expose it to Switchboard and Slack. Follow the setup below.

Want to deploy to the cloud instead? Check out the [`deploy/vercel`](../../tree/deploy/vercel) or [`deploy/cloudflare`](../../tree/deploy/cloudflare) branches — same core logic, adapted for Vercel (Postgres) or Cloudflare Workers (D1) respectively.

## Local setup

### Prerequisites

- Node.js 18+ (20 recommended)
- A [Switchboard](https://oneswitchboard.com) account with API credentials
- An API key for your LLM provider (Anthropic, OpenAI, etc.)
- [ngrok](https://ngrok.com) (free tier works) for exposing your local server

### 1. Clone and install

```bash
git clone <repo-url> && cd sb-inbox-replier-prototype-js
npm install
```

### 2. Configure `.env`

Copy `.env.example` to `.env` and fill in — do this before starting the server, since it reads `.env` on startup:

```bash
cp .env.example .env
```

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

### 3. Start the server

```bash
bash run.sh   # starts on :8080 with --watch, re-reads .env each restart
```

Leave this running — you'll come back and restart it after adding your Slack credentials below.

### 4. Expose your server with ngrok

```bash
ngrok http 8080
# or with a free static domain (recommended — URL stays the same across restarts):
ngrok http --domain=your-static-domain.ngrok-free.app 8080
```

> **Note:** with a free static domain, your ngrok URL stays the same across restarts, but ngrok and the server both need to keep running on your machine for messages to be received.

### 5. Create a Slack bot

**Option A — App manifest (fastest):**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest**
2. Pick your workspace → **Next** → switch to the **JSON** tab
3. Paste the contents of [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json)
4. Replace `YOUR_SERVER_URL` with your ngrok URL from step 4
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
     *(your server and ngrok must be running for Slack to verify this URL — they should be, from steps 3-4)*
   - Under **Subscribe to bot events**, add: `message.channels`
   - Click **Save Changes**
   - If prompted, **reinstall the app** to the workspace

**Both options — finish up:**

6. In Slack, invite the bot to your channel: `/invite @Reply Desk`
7. Get your **channel ID**: right-click the channel name → **View channel details** → copy the ID at the bottom
8. Paste `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` into `.env`, then restart the server (Ctrl+C, then `bash run.sh` again) so it picks them up

### 6. Configure Switchboard inbound webhook

In Switchboard, set your inbound message webhook to:
- URL: `https://<YOUR_SERVER_URL>/webhook`
- Auth: Basic auth with your `WEBHOOK_USER` / `WEBHOOK_PASSWORD`

### 7. Test it

1. Send a real text to your Switchboard number
2. A draft should appear in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
3. With `SWITCHBOARD_LIVE=false`, approving logs the send but doesn't actually deliver it

### 8. Go live

Once you're happy with the test: set `SWITCHBOARD_LIVE=true` in `.env`, restart the server, and approving a draft will send it for real.

## Burst debouncing

If someone sends a few texts in quick succession (e.g. "Hi" then "Are you open?" a few seconds apart), those get folded into a single draft instead of one draft per message — no extra setup or services required. It works by checking, on each inbound message, whether there's already a still-pending (unapproved) draft from that sender younger than `DEBOUNCE_SECONDS`; if so, the new text is appended and the draft is regenerated in place (same Slack message, updated). If not — either there's no pending draft, or the last one has aged past the window — it starts a fresh draft as usual.

Tune the window in `.env`:

```bash
DEBOUNCE_SECONDS=30   # defaults to 30 — should be longer than the gaps between a real user's texts
```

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
| `app/store.js` | SQLite pending store + audit trail (better-sqlite3), incl. burst debouncing |
| `app/approval.js` | Slack message builder + approval resolution |
| `app/config.js` | Env-driven settings (dotenv) |
| `reply_rules.md` | Your custom reply rules — persona, tone, facts, guardrails |
| `tests/test_pipeline.js` | Automated gate tests |

## Docs

- [Reply Rules Guide](docs/reply-rules-guide.md) — how to customize the bot's behavior
- [FAQ & Troubleshooting](docs/faq.md) — common issues and answers

## Making it your own

This is a starting point. Some ideas for what to build on top:

- **Different approval surfaces** — swap Slack for Teams, Discord, email, or a custom web UI
- **Multiple phone numbers** — route different numbers to different rules or channels
- **Production hardening** — Postgres instead of SQLite, retry logic on sends, deploying somewhere it can run 24/7
