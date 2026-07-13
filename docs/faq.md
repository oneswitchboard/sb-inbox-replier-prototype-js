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

Your Worker and Switchboard have different webhook credentials. Make sure the `WEBHOOK_USER`/`WEBHOOK_PASSWORD` secrets (`wrangler secret put`) match what Switchboard is sending — you'll need to redeploy after changing either.

### Slack buttons don't do anything

- Make sure **Interactivity** is turned on in your Slack app settings
- Check that the Request URL is `https://sb-inbox-replier.your-subdomain.workers.dev/slack-interactions` (or your ngrok URL, if testing locally)
- Check `npx wrangler tail` for errors while tapping a button

### "Your request URL responded with an HTTP error" when setting up Slack events

The Worker needs to already be deployed (or, for local testing, `bash run.sh` and `ngrok http 8080` both running) before Slack can verify the URL.

### Draft never appears in Slack

Run `npx wrangler tail` to stream live logs while you send a test text. Common causes:
- **Switchboard API error**: wrong credentials or base URL. Make sure `SWITCHBOARD_BASE_URL` uses `https://` not `http://`.
- **Slack API error**: wrong bot token or the bot isn't invited to the channel.
- **D1 error**: make sure `wrangler.toml`'s `database_id` matches a database you actually created with `wrangler d1 create`.

### "llm_fallback" in the draft text

The AI API call failed and the bot used a generic fallback draft. Check:
- `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`) is set correctly
- `USE_LLM` is set to `true`
- You have API credits remaining

### Messages aren't sending after I approve

- Check that `SWITCHBOARD_LIVE` is set to `true`
- Make sure the Switchboard credentials are valid for the environment you're targeting
- Run `npx wrangler tail` to see send errors

---

## Customization

### How do I change the bot's personality?

Edit `reply_rules.md` in the project root. See the [Reply Rules Guide](reply-rules-guide.md) for details and examples.

### How do I change which AI model it uses?

Set the `MODEL` secret. The model string format is `provider:model-name`. Examples:

**Anthropic (Claude):**
- `anthropic:claude-sonnet-4-6` — good balance of speed and quality (default)
- `anthropic:claude-haiku-4-5` — faster and cheaper, slightly less nuanced
- `anthropic:claude-opus-4-5` — highest quality, slower and more expensive

**OpenAI:**
- `openai:gpt-4o` — fast, high quality
- `openai:gpt-4o-mini` — cheaper, good for simple replies

Set the corresponding API key secret for your provider (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), then redeploy.

### Does it coalesce rapid-fire messages into one draft?

Yes, by default — see [Burst debouncing](../README.md#burst-debouncing) in the README for how the window is tuned.

### Can I use a different Slack channel?

Set the `SLACK_CHANNEL_ID` secret to the new channel's ID and redeploy. Make sure the bot is invited to that channel too (`/invite @Reply Desk`).

### Can I use this with multiple phone numbers?

Yes — all inbound messages route through the same server regardless of the `to_number`. The drafting and approval flow is the same. If you want different rules per number, that would require code changes (not yet supported).

---

## Architecture

### Where does the data live?

- **Pending drafts**: D1 (Cloudflare's managed SQLite). This is the queue of drafts awaiting approval — it has to be a real database rather than a local file, since Worker invocations have no persistent disk between requests.
- **Reply rules**: `reply_rules.md` in the project root, bundled into the Worker as text at deploy time.
- **Credentials**: Worker secrets, set via `wrangler secret put` (or `.dev.vars` locally — never committed to git).
- **Conversation history**: fetched live from Switchboard's API each time a draft is needed. Nothing is stored locally.

### What happens if a request fails partway through?

- Pending drafts already written to D1 survive — the database isn't tied to any one request's lifetime.
- Any message that arrived during the failure won't have triggered a draft. Switchboard may retry the webhook depending on your configuration.
- The "Edit" flow's in-memory map of "which Slack thread maps to which draft" only lives within one Worker isolate — if the follow-up message lands on a different isolate, the mapping won't be found. Rare for a low-traffic bot, but a known limitation.

### Is this production-ready?

It's a working prototype. If you want to take it further, you'd want:
- Retry logic and idempotency on sends
- A durable (D1-backed) version of the edit-thread tracking mentioned above
- Rate limiting and cost metering
- Proper logging and monitoring
