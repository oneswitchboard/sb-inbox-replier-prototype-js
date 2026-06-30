# Deploying to the Cloud

Running locally with ngrok is great for testing, but for production you'll want to deploy to a cloud platform. This gives you a stable public URL — no ngrok required.

| Platform | Difficulty |
|---|---|
| **Render** (recommended) | Easy |
| **Vercel** | Medium |
| **Cloudflare Workers** | Advanced |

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

### 3. Set environment variables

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

### 4. Deploy

Render builds and deploys automatically. You'll get a URL like `https://sb-inbox-replier.onrender.com`.

### 5. Update your webhook URLs

- **Switchboard** inbound webhook: `https://sb-inbox-replier.onrender.com/webhook`
- **Slack** Interactivity URL: `https://sb-inbox-replier.onrender.com/slack-interactions`
- **Slack** Event Subscriptions URL: `https://sb-inbox-replier.onrender.com/slack-events`

### Things to know about Render

- **Free tier cold starts**: Render spins down after 15 minutes of inactivity. The first inbound message after a sleep takes ~30 seconds. Upgrade to a paid instance ($7/mo) to keep it warm.
- **SQLite persistence**: Render's free tier has an ephemeral filesystem — the SQLite DB resets on each deploy. For a demo this is fine. For durability, upgrade to a paid plan or swap to a hosted DB (e.g. [Supabase](https://supabase.com) free tier).
- **Native modules**: `better-sqlite3` compiles a native addon. Render handles this automatically during `npm install`.

---

## Vercel

[Vercel](https://vercel.com) supports Node.js serverless functions and has no cold starts on the free tier.

> **Heads up**: Vercel requires more code changes than Render — each route must become its own file under `api/`, and SQLite won't work (serverless has no persistent filesystem). If you want to deploy to Vercel, you'll need to restructure the routes and swap in a hosted DB like [Supabase](https://supabase.com). Render is the simpler starting point.

### Setup (once you've restructured the routes)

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
- **Native modules like `better-sqlite3` don't work in serverless** — you must use a hosted DB (e.g. [Supabase](https://supabase.com))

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
- **Debouncing** (optional): use [Durable Objects](https://developers.cloudflare.com/durable-objects/) if you need burst coalescing
- **Best for**: teams that already use Cloudflare, or if this grows into a high-traffic production service

---

## General notes

### HTTPS

All three platforms provide HTTPS automatically. Your Switchboard and Slack webhook URLs should always use `https://`.

### Slack app URLs

After deploying, update your Slack app's URLs to point to your deployed server:
- **Interactivity URL**: `https://<YOUR_APP_URL>/slack-interactions` (or `/api/slack-interactions` on Vercel)
- **Event Subscriptions URL**: `https://<YOUR_APP_URL>/slack-events` (or `/api/slack-events` on Vercel)
