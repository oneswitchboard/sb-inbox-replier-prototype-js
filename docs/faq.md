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
- Check that the Request URL is `https://<YOUR_SERVER_URL>/slack-interactions`
- Verify your server is running, and ngrok as well if you are running it locally.

### "Your request URL responded with an HTTP error" when setting up Slack events

Your server needs to be running and reachable (either remotely or via ngrok) for Slack to verify the URL. Make sure both `bash run.sh` and `ngrok http 8080` (or your remote server, if you've deployed remotely) are running before entering the URL.

### Draft never appears in Slack

Check the server terminal for errors. Common causes:
- **Switchboard API error**: wrong credentials or base URL. Make sure `SWITCHBOARD_BASE_URL` uses `https://` not `http://`.
- **Slack API error**: wrong bot token or the bot isn't invited to the channel.
- **Server not reachable**: make sure ngrok is running and your URL is correct.

### "llm_fallback" in the draft text

The Claude API call failed and the bot used a generic fallback draft. Check:
- `ANTHROPIC_API_KEY` is set correctly in `.env`
- `USE_LLM=true` is set
- You have API credits remaining

### Messages aren't sending after I approve

- Check that `SWITCHBOARD_LIVE=true` in `.env`
- Make sure the Switchboard credentials are valid for the environment you're targeting (local vs staging vs prod)
- Check the server terminal for send errors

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

### Can I add burst debouncing?

Yes — if you want to coalesce rapid-fire messages from the same sender into a single draft, see the [Redis Debouncing guide](redis-debounce.md).

### Can I use a different Slack channel?

Change `SLACK_CHANNEL_ID` in `.env` to the new channel's ID. Make sure the bot is invited to that channel too (`/invite @Reply Desk`).

### Can I use this with multiple phone numbers?

Yes — all inbound messages route through the same server regardless of the `to_number`. The drafting and approval flow is the same. If you want different rules per number, that would require code changes (not yet supported).

---

## Architecture

### Where does the data live?

- **Pending drafts**: SQLite database (`pending.db` in the project root). This is the queue of drafts awaiting approval.
- **Reply rules**: `reply_rules.md` in the project root.
- **Credentials**: `.env` file (never committed to git).
- **Conversation history**: fetched live from Switchboard's API each time a draft is needed. Nothing is stored locally.

### What happens if the server crashes?

- Pending drafts in SQLite survive a restart (unless you deployed remotely on Render — but if you used Postgres for the DB, it should still survive).
- Any message that arrived during downtime won't have triggered a draft. Switchboard may retry the webhook depending on your configuration.
### Is this production-ready?

It's a working prototype. For production, you'd want:
- Retry logic and idempotency on sends
- Postgres instead of SQLite (for durability on cloud hosts)
- [Redis debouncing](redis-debounce.md) if you need burst coalescing
- Rate limiting and cost metering
- Proper logging and monitoring
