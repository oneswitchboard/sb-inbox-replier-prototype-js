# Deploying to the Cloud

Running locally with ngrok is great for testing, but for production you'll want to deploy to a cloud platform. This gives you a stable public URL — no ngrok required.

| Platform | Difficulty | Best for |
|---|---|---|
| **Render** (recommended) | Easy | Getting started fast |
| **Vercel** | Medium | Teams already on Vercel |
| **Cloudflare Workers** | Advanced | Performance at scale |

---

## Render (recommended)

[Render](https://render.com) has a free tier and runs the code as-is — no changes needed.

### 1. Push your code to GitHub

Make sure your repo is on GitHub (public or private).

### 2. Create a new Web Service on Render

1. Go to [dashboard.render.com](https://dashboard.render.com) → **New** → **Web Service**
2. Connect your GitHub repo
3. Configure:
   - **Name**: `sb-inbox-replier` (or whatever you like)
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `node app/main.js`

### 3. Create a Postgres database (optional)

SQLite doesn't persist on Render's free tier (the filesystem is ephemeral). For a quick demo, SQLite is fine — the DB rebuilds on each deploy. For durability, use Postgres:

1. In the Render dashboard → **New** → **PostgreSQL**
2. Pick a name (e.g. `reply-desk-db`), leave the free tier selected → **Create Database**
3. Once it's created, copy the **Internal Database URL** (starts with `postgresql://...`)
4. You'll paste this as `DB_URL` in the next step

> **Note:** Postgres support requires swapping `better-sqlite3` for a Postgres client like `pg`. The SQLite version works out of the box for prototyping.

> **Note:** Render's free Postgres databases expire after 30 days and are deleted unless you upgrade to a paid plan. For a prototype/demo this is fine — just be aware of the expiration date shown in your database dashboard.

### 4. Set environment variables

In the Render dashboard, go to your web service → **Environment** and add:

- `WEBHOOK_USER`
- `WEBHOOK_PASSWORD`
- `SWITCHBOARD_ACCOUNT_ID`
- `SWITCHBOARD_SECRET_KEY`
- `SWITCHBOARD_BASE_URL` = `https://api.oneswitchboard.com`
- `SWITCHBOARD_LIVE` = `false` (flip to `true` when ready)
- `USE_LLM` = `true`
- `MODEL` = `anthropic:claude-sonnet-4-6`
- `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`)
- `SLACK_BOT_TOKEN`
- `SLACK_CHANNEL_ID`
- `DEBOUNCE_SECONDS` = `30`

### 5. Deploy

Render builds and deploys automatically. You'll get a URL like `https://sb-inbox-replier.onrender.com`.

### 6. Update your webhook URLs

- **Switchboard** inbound webhook: `https://sb-inbox-replier.onrender.com/webhook`
- **Slack** Interactivity URL: `https://sb-inbox-replier.onrender.com/slack-interactions`
- **Slack** Event Subscriptions URL: `https://sb-inbox-replier.onrender.com/slack-events`

### Things to know about Render

- **Free tier cold starts**: Render spins down after 15 minutes of inactivity. The first inbound message after a sleep takes ~30 seconds. Upgrade to a paid instance ($7/mo) to keep it warm.
- **Debouncing**: Not included by default. If you need to coalesce rapid-fire messages from the same sender, see [Redis Debouncing](redis-debounce.md).
- **Native modules**: `better-sqlite3` compiles a native addon. Render handles this automatically during `npm install`.

---

## Vercel

[Vercel](https://vercel.com) supports Node.js serverless functions. The free tier doesn't sleep like Render's, so there's no cold start delay on inbound texts.

### What you need to change

Vercel runs each endpoint as a separate serverless function. You'll need to:

1. **Restructure routes into separate files** under an `api/` directory:

```
api/
  webhook.js              # POST /api/webhook
  pending.js              # GET /api/pending
  approve/[pid].js        # POST /api/approve/{pid}
  edit/[pid].js           # POST /api/edit/{pid}
  ignore/[pid].js         # POST /api/ignore/{pid}
  slack-interactions.js   # POST /api/slack-interactions
  slack-events.js         # POST /api/slack-events
```

Each file exports a default handler function. The shared logic (`app/drafting.js`, `app/store.js`, `app/switchboard.js`, etc.) stays as-is and gets imported.

2. **Use Postgres instead of SQLite** — no filesystem in serverless. [Vercel Postgres](https://vercel.com/docs/storage/vercel-postgres), [Neon](https://neon.tech), or [Supabase](https://supabase.com) all have free tiers. Replace `better-sqlite3` with `pg` and update `store.js`.

3. **Debouncing** (optional) — if you want to coalesce rapid-fire messages from the same sender, see [Redis Debouncing](redis-debounce.md). Not needed for most use cases.

### Setup

1. Install the Vercel CLI: `npm i -g vercel`
2. Add a `vercel.json` in the project root:

```json
{
  "builds": [
    { "src": "api/**/*.js", "use": "@vercel/node" }
  ]
}
```

3. Set environment variables: `vercel env add ANTHROPIC_API_KEY` (repeat for each variable)
4. Deploy: `vercel --prod`

Your app will be at `https://sb-inbox-replier.vercel.app`.

### Things to know about Vercel

- **No cold starts** on the free tier — functions stay warm
- **10-second timeout** on the free tier (25s on Pro). Drafting with a slower model could hit this — use a fast model like `anthropic:claude-haiku-4-5` or `openai:gpt-4o-mini` if you run into timeouts
- **Native modules like `better-sqlite3` don't work in serverless** — you must switch to Postgres

---

## Cloudflare Workers

[Cloudflare Workers](https://developers.cloudflare.com/workers/) run JavaScript at the edge with zero cold starts and a generous free tier (100k requests/day).

### What changes

| Current | Cloudflare equivalent |
|---|---|
| Express | [Hono](https://hono.dev) (lightweight JS router) |
| @anthropic-ai/sdk | @anthropic-ai/sdk (works on Workers) |
| better-sqlite3 | [D1](https://developers.cloudflare.com/d1/) (Cloudflare's managed SQLite) |

### Setup

1. Create the project:
```bash
npm create cloudflare@latest sb-inbox-replier
```

2. Add a `wrangler.toml` config:
```toml
name = "sb-inbox-replier"
main = "src/index.ts"

[[d1_databases]]
binding = "DB"
database_name = "reply-desk"
database_id = "<your-d1-id>"
```

3. Set secrets:
```bash
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put SWITCHBOARD_SECRET_KEY
wrangler secret put SLACK_BOT_TOKEN
```

4. Deploy: `wrangler deploy`

Your app will be at `https://sb-inbox-replier.<your-account>.workers.dev`.

### Things to know about Cloudflare

- **Zero cold starts** — Workers are always warm (~0ms startup)
- **Debouncing** (optional): use [Durable Objects](https://developers.cloudflare.com/durable-objects/) or [Redis](redis-debounce.md) if you need burst coalescing
- **Best for**: teams that already use Cloudflare, or if this grows into a high-traffic production service

---

## General notes

### HTTPS

All three platforms provide HTTPS automatically. Your Switchboard and Slack webhook URLs should always use `https://`.

### Slack app URLs

After deploying, update your Slack app's URLs to point to your deployed server:
- **Interactivity URL**: `https://<YOUR_APP_URL>/slack-interactions` (or `/api/slack-interactions` on Vercel)
- **Event Subscriptions URL**: `https://<YOUR_APP_URL>/slack-events` (or `/api/slack-events` on Vercel)
