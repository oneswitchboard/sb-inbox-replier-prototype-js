# Switchboard Inbox Replier — Prototype (JavaScript)

An open-source prototype for AI-assisted SMS replies on Switchboard. Fork it, customize it, make it yours.

```
Switchboard webhook → Hono (on Cloudflare Workers) → compliance drop → AI draft
   → D1 pending store → Slack approval → Switchboard send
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

You'll need your own fork of this repo to actually save and deploy these edits — see "Fork this repo" under [Deploy to Cloudflare Workers → 1. Fork, install, and log in](#1-fork-install-and-log-in) below.

See the [Reply Rules Guide](docs/reply-rules-guide.md) for a full walkthrough and examples.

## Getting started

This branch deploys straight to [Cloudflare Workers](https://workers.cloudflare.com) — the app runs as a [Hono](https://hono.dev) Worker instead of Express (Workers isn't Node.js), and drafts persist in [D1](https://developers.cloudflare.com/d1/) (Cloudflare's managed SQLite) instead of a local file. **No code changes needed** — just a couple of `wrangler` commands and some secrets.

## Deploy to Cloudflare Workers

### Prerequisites

- A [Switchboard](https://oneswitchboard.com) account with API credentials
- An API key for your LLM provider (Anthropic, OpenAI, etc.)
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account (free tier works — Workers gives 100k requests/day free)
- A Slack workspace

### 1. Fork, install, and log in

**Fork this repo** on GitHub (top-right **Fork** button) — you'll need your own copy to push your own changes to (like your customized `reply_rules.md`) and to deploy from. Your fork will include this branch along with everything else.

If you fork into a GitHub **organization** (not your personal account), Cloudflare's GitHub integration (if you use one) or your own CI needs separate access to that org — a personal-account authorization doesn't extend to org-owned repos.

```bash
git clone <your-fork-url> && cd sb-inbox-replier-prototype-js
npm install
npx wrangler login
```

### 2. Create a D1 database

```bash
npx wrangler d1 create reply-desk
```

This prints a `database_id`. Paste it into [`wrangler.toml`](wrangler.toml)'s `[[d1_databases]]` block, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

### 3. Set your secrets

Copy `.env.example` to `.env` and fill in your real values, then upload all of them in one shot with `wrangler secret bulk` (it accepts a plain `.env`-style file — no need to set each one individually):

```bash
cp .env.example .env   # fill in your real values — this file is gitignored, never committed
npx wrangler secret bulk .env
```

This sets `WEBHOOK_USER`, `WEBHOOK_PASSWORD`, `SWITCHBOARD_ACCOUNT_ID`, `SWITCHBOARD_SECRET_KEY`, `SWITCHBOARD_BASE_URL`, `SWITCHBOARD_LIVE`, `USE_LLM`, `MODEL`, `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`), `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, and `DEBOUNCE_SECONDS` in a single request. Re-run it any time you change a value — updates are safe to re-upload.

> **Note:** since this runs before you've deployed anything, `wrangler` will ask *"There doesn't seem to be a Worker called 'sb-inbox-replier'. Do you want to create a new Worker with that name and add secrets to it?"* — say yes. It creates an empty placeholder Worker to attach the secrets to; the next step deploys your actual code into that same Worker.

### 4. Deploy

```bash
npx wrangler deploy
```

You'll get a URL like `https://sb-inbox-replier.<your-subdomain>.workers.dev`.

> **Note:** if this is the first Worker you've ever deployed on this Cloudflare account, you'll see `You need to register a workers.dev subdomain before publishing to workers.dev`. This is a one-time, account-wide setup step — go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** and choose your subdomain (it's not easily changeable later, so pick something sensible). Then re-run `npx wrangler deploy`.

### 5. Create a Slack bot

Same as any Slack app setup, just point the URLs at your Workers deployment.

**Option A — App manifest (fastest):**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest**
2. Pick your workspace → **Next** → switch to the **JSON** tab
3. Paste the contents of [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json)
4. Replace `YOUR_SERVER_URL` with your Workers domain (e.g. `sb-inbox-replier.your-subdomain.workers.dev`)
5. **Next** → **Create** → **Install to Workspace** → **Allow**
6. **OAuth & Permissions** → copy the **Bot User OAuth Token** (`xoxb-...`) → add it to `.env` as `SLACK_BOT_TOKEN` and re-run `npx wrangler secret bulk .env`

**Option B — Manual setup:**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Name it (e.g. "Reply Desk"), pick your workspace, click **Create App**
3. **OAuth & Permissions**: add `chat:write` and `channels:history` bot scopes → **Install to Workspace** → **Allow** → copy the **Bot User OAuth Token** (`xoxb-...`)
4. **Interactivity & Shortcuts**: toggle **On** → Request URL: `https://sb-inbox-replier.your-subdomain.workers.dev/slack-interactions`
5. **Event Subscriptions**: toggle **On** → Request URL: `https://sb-inbox-replier.your-subdomain.workers.dev/slack-events` → under **Subscribe to bot events**, add `message.channels`
   - If prompted, **reinstall the app** to the workspace

**Both options — finish up:**

6. In Slack, invite the bot to your channel: `/invite @Reply Desk`
7. Get your **channel ID**: right-click the channel name → **View channel details** → copy the ID at the bottom
8. Add `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` to `.env`, re-run `npx wrangler secret bulk .env`, then redeploy (`npx wrangler deploy`) so the Worker picks them up

### 6. Configure Switchboard inbound webhook

In Switchboard, set your inbound message webhook to:
- URL: `https://sb-inbox-replier.your-subdomain.workers.dev/webhook`
- Auth: Basic auth with your `WEBHOOK_USER` / `WEBHOOK_PASSWORD`

### 7. Test it

1. Send a real text to your Switchboard number
2. A draft should appear in your Slack channel with **Approve**, **Edit**, and **Ignore** buttons
3. With `SWITCHBOARD_LIVE=false`, approving logs the send but doesn't actually deliver it

### 8. Go live

Once you're happy with the test: set `SWITCHBOARD_LIVE=true` in `.env`, re-run `npx wrangler secret bulk .env`, redeploy, and approving a draft will send it for real.

## Burst debouncing

If someone sends a few texts in quick succession (e.g. "Hi" then "Are you open?" a few seconds apart), those get folded into a single draft instead of one draft per message — no extra setup or services required. It works by checking, on each inbound message, whether there's already a still-pending (unapproved) draft from that sender younger than `DEBOUNCE_SECONDS`; if so, the new text is appended and the draft is regenerated in place (same Slack message, updated). If not — either there's no pending draft, or the last one has aged past the window — it starts a fresh draft as usual.

Tune the window with the `DEBOUNCE_SECONDS` secret (defaults to 30 — should be longer than the gaps between a real user's texts): update it in `.env` and re-run `npx wrangler secret bulk .env`, then redeploy.

## Running tests

No real Cloudflare account, D1 database, or `wrangler dev` needed — tests call the Hono app directly via its built-in test client, with D1 faked by an in-memory `node:sqlite` database:

```bash
npm test
```

## Approval surfaces

- **Slack:** inline buttons on each draft — Approve, Edit (opens a thread for replacement text), Ignore
- **HTTP API:** `GET /pending`, `POST /approve/{id}`, `POST /edit/{id}` `{ "text": ... }`, `POST /ignore/{id}`

## Project layout

| File | Role |
|---|---|
| `app/main.js` | Hono Worker: webhook in, approval endpoints, Slack callbacks |
| `app/drafting.js` | AI draft generation (Anthropic SDK / OpenAI SDK) |
| `app/switchboard.js` | Switchboard API client: fetch thread history + send replies |
| `app/store.js` | D1 pending store + audit trail, incl. burst debouncing |
| `app/approval.js` | Slack message builder + approval resolution |
| `app/config.js` | Settings hydrated from Workers `env` per-request (no `process.env`) |
| `wrangler.toml` | Worker name, D1 binding, `reply_rules.md` text-module rule |
| `reply_rules.md` | Your custom reply rules — persona, tone, facts, guardrails |
| `tests/test_pipeline.js` | Automated gate tests (Hono test client + fake D1, no external deps) |

## Docs

- [Reply Rules Guide](docs/reply-rules-guide.md) — how to customize the bot's behavior
- [FAQ & Troubleshooting](docs/faq.md) — common issues and answers

## Making it your own

This is a starting point. Some ideas for what to build on top:

- **Different approval surfaces** — swap Slack for Teams, Discord, email, or a custom web UI
- **Multiple phone numbers** — route different numbers to different rules or channels
- **Production hardening** — retry logic and idempotency on sends, rate limiting, proper logging and monitoring
