# Quick Start Guide (Local Development)

Get the SMS reply desk running on your own machine in ~15 minutes. This guide uses ngrok to expose your local server so Switchboard and Slack can reach it — perfect for testing and development.

For deploying to a cloud platform instead, see the [Deployment Guide](deploy.md).

## What you'll need

| Item | Where to get it |
|---|---|
| Switchboard API credentials | Your account settings (account ID + secret key) |
| An LLM API key | [Anthropic](https://console.anthropic.com) or [OpenAI](https://platform.openai.com) |
| ngrok | [ngrok.com](https://ngrok.com) (free tier works) |
| Node.js 18+ | `node --version` to check |
| A Slack workspace | You'll create a bot app in it |

## Step by step

### 1. Get the code running

```bash
git clone <repo-url> && cd sb-inbox-replier-prototype-js
bash run.sh
```

This installs dependencies and starts the server on port 8080 with `--watch` for auto-reload. Leave this terminal open.

### 2. Set up your `.env`

Copy the example and fill in your credentials:

```bash
cp .env.example .env
```

Open `.env` in any editor and fill in:

- `WEBHOOK_USER` / `WEBHOOK_PASSWORD` — pick any username/password pair. You'll give these to Switchboard later.
- `SWITCHBOARD_ACCOUNT_ID` / `SWITCHBOARD_SECRET_KEY` — from your Switchboard account.
- `MODEL` — which AI model to use (default: `anthropic:claude-sonnet-4-6`). Also works with `openai:gpt-4o`, etc.
- `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` — the API key for whichever provider you chose.
- `SLACK_BOT_TOKEN` / `SLACK_CHANNEL_ID` — see step 3.

Leave `SWITCHBOARD_LIVE=false` for now (sends won't actually go out until you flip it to `true`).

### 3. Create a Slack bot

**Option A — App manifest (fastest):**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest**
2. Pick your workspace, click **Next**
3. Switch to the **JSON** tab and paste the contents of [`docs/slack-app-manifest.json`](slack-app-manifest.json)
4. Find-and-replace `YOUR_SERVER_URL` with your actual ngrok URL (you'll get this in step 4 — come back and update it, or use a static ngrok domain now)
5. Click **Next** → **Create**
6. Click **Install to Workspace** → **Allow**
7. Go to **OAuth & Permissions** in the sidebar → copy the **Bot User OAuth Token** (`xoxb-...`) → paste as `SLACK_BOT_TOKEN` in `.env`
8. In Slack, invite the bot: `/invite @Reply Desk` in the channel you want approvals in
9. Get the **channel ID**: right-click channel name → View channel details → ID is at the bottom → paste as `SLACK_CHANNEL_ID` in `.env`

**Option B — Manual setup:**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Name it (e.g. "Reply Desk"), pick your workspace, click **Create App**
3. **OAuth & Permissions** (left sidebar):
   - Under **Bot Token Scopes**, add: `chat:write` and `channels:history`
   - Click **Install to Workspace** → **Allow**
   - Copy the **Bot User OAuth Token** (`xoxb-...`) → paste as `SLACK_BOT_TOKEN` in `.env`
4. **Interactivity & Shortcuts** (left sidebar):
   - Toggle **On**
   - Request URL: `https://<YOUR_SERVER_URL>/slack-interactions` (you'll get this URL in step 4)
   - **Save Changes**
5. **Event Subscriptions** (left sidebar):
   - Toggle **On**
   - Request URL: `https://<YOUR_SERVER_URL>/slack-events` (server must be running for verification)
   - Under **Subscribe to bot events**, add: `message.channels`
   - **Save Changes**
6. In Slack, invite the bot: `/invite @Reply Desk` in the channel you want approvals in
7. Get the **channel ID**: right-click channel name → View channel details → ID is at the bottom → paste as `SLACK_CHANNEL_ID` in `.env`

### 4. Expose your server with ngrok

We recommend creating a **free static domain** so your URL stays the same across restarts (no need to update Slack and Switchboard every time):

1. Sign up or log in at [dashboard.ngrok.com](https://dashboard.ngrok.com)
2. Go to **Domains** (left sidebar) → **Create Domain**
3. You'll get a domain like `your-name-abc123.ngrok-free.app` — copy it

In a new terminal:

```bash
ngrok http --domain=your-domain.ngrok-free.app 8080
```

If you skip the static domain, you can also just run `ngrok http 8080` — but the URL will change every time you restart ngrok, and you'll have to update Slack and Switchboard each time.

You'll use your ngrok URL in three places:
- Slack Interactivity URL (step 3.4)
- Slack Event Subscriptions URL (step 3.5)
- Switchboard webhook (step 5)

> **Note:** ngrok is for local development and testing only — it requires your computer to be running. For long-term use, we recommend [deploying to Render](deploy.md) instead.

### 5. Point Switchboard at your server

In your Switchboard account, set the inbound message webhook to:
- **URL**: `https://<YOUR_SERVER_URL>/webhook`
- **Auth**: Basic auth with the `WEBHOOK_USER` / `WEBHOOK_PASSWORD` from your `.env`

### 6. Test it

Restart the server (Ctrl+C the `run.sh` terminal, then `bash run.sh` again to pick up `.env` changes).

Send a real text to your Switchboard number. You should see a draft appear in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons. Try each one.

With `SWITCHBOARD_LIVE=false`, approving logs the send but doesn't actually deliver it — safe for testing.

### 7. Go live

Once you're happy with the test:

1. Set `SWITCHBOARD_LIVE=true` in `.env`
2. Restart the server
3. Send a real text to your Switchboard number
4. A draft appears in Slack — approve it and the reply sends for real

## What to customize next

- **Reply rules** — edit `reply_rules.md` to control the bot's tone, persona, and guardrails. See the [Reply Rules Guide](reply-rules-guide.md).
- **Model** — change `MODEL` in `.env` to use a different Claude model (e.g. `anthropic:claude-haiku-4-5` for faster/cheaper drafts).
- **Burst debouncing** — if people often send multiple texts in quick succession, see [Redis Debouncing](redis-debounce.md) to coalesce them into a single draft.
