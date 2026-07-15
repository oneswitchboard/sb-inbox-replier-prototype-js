# FAQ & Troubleshooting

## General

### What does this do?

When someone texts your Switchboard number, this bot:
1. Pulls the recent conversation history for context
2. Uses Claude to draft a reply based on your rules
3. Posts the draft to your Slack channel with Approve / Edit / Ignore buttons
4. Only sends the reply after you explicitly approve it

### Will it send anything without my approval?

No. Every draft requires a human tap on "Approve" before it goes out. The `SWITCHBOARD_LIVE=false` setting adds a second safety layer — even if you approve, it logs the send without delivering it. Only flip to `true` when you're ready.

### What happens if I ignore a message?

The draft is dismissed. Nothing is sent. The customer doesn't see anything.

### Can multiple people approve?

Yes — anyone in the Slack channel can tap the buttons. The first person to act wins; the buttons are removed after.

### Can I edit the draft before sending?

Yes. Tap **Edit** in Slack — the bot opens a thread asking for your replacement text. Type your version, and it sends that instead.

---

## Setup issues

### "401 bad webhook credentials" when testing

Your server and Switchboard have different webhook credentials. Make sure the `WEBHOOK_USER` and `WEBHOOK_PASSWORD` in your `.env` match what Switchboard is sending.

### Slack buttons don't do anything

- Make sure **Interactivity** is turned on in your Slack app settings
- Check that the Request URL is `https://your-project.vercel.app/slack-interactions` (or your ngrok URL, if testing locally)
- Verify your deployment is reachable — check the Vercel dashboard's function logs for errors

### "Your request URL responded with an HTTP error" when setting up Slack events

Vercel needs to have already deployed successfully, and the env vars need to be set, before Slack can verify the URL. If testing locally, both `bash run.sh` and `ngrok http 8080` need to be running before entering the URL.

### "Your URL didn't respond with the value of the challenge parameter" — and nothing shows up in the logs at all

You're almost certainly using a per-deployment URL (e.g. `your-project-abc123.vercel.app`) instead of the production domain (e.g. `your-project.vercel.app`, listed under **Domains** in the project overview). Vercel's Deployment Protection blocks unauthenticated requests — including Slack's and Switchboard's webhook calls — to per-deployment URLs by default, only leaving the production domain public. Since the request gets blocked before reaching your code, it won't show up in Vercel's function logs either, which is the telltale sign this is the cause rather than a bug in the app. Switch the Slack (and Switchboard) URLs to the production domain and retry.

### Draft never appears in Slack

Check the Vercel function logs (or your local terminal, if testing locally) for errors. Common causes:
- **Switchboard API error**: wrong credentials or base URL. Make sure `SWITCHBOARD_BASE_URL` uses `https://` not `http://`.
- **Slack API error**: wrong bot token or the bot isn't invited to the channel.
- **Database error**: check `DB_URL` is the Supabase *pooled* connection string, not the direct one, and that the password in it is correct.

### "llm_fallback" in the draft text

The Claude API call failed and the bot used a generic fallback draft. Check:
- `ANTHROPIC_API_KEY` is set correctly in `.env`
- `USE_LLM=true` is set
- You have API credits remaining

### Messages aren't sending after I approve

- Check that `SWITCHBOARD_LIVE=true` in `.env`
- Make sure the Switchboard credentials are valid for the environment you're targeting (local vs staging vs prod)
- Check the server terminal for send errors

### Is there a faster way to set all the Vercel env vars than one at a time?

Yes — on the Environment Variables section (either during project import, or later under **Settings → Environment Variables**), use the **Import .env** option to upload your filled-in `.env` file directly. It parses every line into a separate variable in one shot instead of adding them individually.

---

## Customization

### How do I change the bot's personality?

Edit `reply_rules.md` in the project root. See the [Reply Rules Guide](reply-rules-guide.md) for details and examples.

### How do I change which AI model it uses?

Set `MODEL` in your `.env`. The model string format is `provider:model-name`. Examples:

**Anthropic (Claude):**
- `anthropic:claude-sonnet-4-6` — good balance of speed and quality (default)
- `anthropic:claude-haiku-4-5` — faster and cheaper, slightly less nuanced
- `anthropic:claude-opus-4-5` — highest quality, slower and more expensive

**OpenAI:**
- `openai:gpt-4o` — fast, high quality
- `openai:gpt-4o-mini` — cheaper, good for simple replies

Set the corresponding API key for your provider (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`).

### Does it coalesce rapid-fire messages into one draft?

Yes, by default — see [Burst debouncing](../README.md#burst-debouncing) in the README for how the window is tuned.

### Can I use a different Slack channel?

Change `SLACK_CHANNEL_ID` in `.env` to the new channel's ID. Make sure the bot is invited to that channel too (`/invite @Reply Desk`).

### Can I use this with multiple phone numbers?

Yes — all inbound messages route through the same server regardless of the `to_number`. The drafting and approval flow is the same. If you want different rules per number, that would require code changes (not yet supported).

---

## Architecture

### Where does the data live?

- **Pending drafts**: Postgres (Supabase, by default). This is the queue of drafts awaiting approval — it has to be a real database rather than a local file, since Vercel's serverless functions have no persistent disk between invocations.
- **Reply rules**: `reply_rules.md` in the project root.
- **Credentials**: env vars set in the Vercel dashboard (or `.env` locally — never committed to git).
- **Conversation history**: fetched live from Switchboard's API each time a draft is needed. Nothing is stored locally.

### What happens if a function invocation fails partway through?

- Pending drafts already written to Postgres survive — the DB isn't tied to any one invocation's lifetime.
- Any message that arrived during the failure won't have triggered a draft. Switchboard may retry the webhook depending on your configuration.

### Is this production-ready?

It's a working prototype. If you want to take it further, you'd want:
- Retry logic and idempotency on sends
- Rate limiting and cost metering
- Proper logging and monitoring
