# Burst Debouncing with Redis

By default, every inbound message drafts a reply immediately. This is fine for most use cases — people rarely send multiple texts in quick succession. But if you want to coalesce rapid-fire messages from the same sender into a single draft (e.g., someone sends "Hi" then "Are you open?" 5 seconds apart), the reply desk can buffer them in Redis and draft once, after things go quiet.

This is already wired into [`app/debounce.js`](../app/debounce.js) and [`app/main.js`](../app/main.js) — turning it on is just a matter of setting an env var. Redis is the right choice here (over an in-memory buffer) because it survives a server restart and works across multiple server processes.

## Turning it on

1. Run Redis locally (`docker run -p 6379:6379 redis`), or use a hosted free tier like [Upstash](https://upstash.com).
2. Set in `.env`:

```bash
REDIS_URL=redis://localhost:6379
DEBOUNCE_SECONDS=30   # optional, defaults to 30
```

3. Restart the server. Leave `REDIS_URL` unset to keep the default behavior (draft immediately, no Redis required).

## How it works

For each sender, the debouncer stores two Redis keys:

- **`debounce:{sender}:texts`** — a List holding buffered message texts
- **`debounce:{sender}:to`** — a String holding the `to_number`

### When a message arrives

```
1. RPUSH debounce:+15551234567:texts "Hello"     ← append the text
2. SET debounce:+15551234567:to "+12029261829"    ← store/overwrite to_number
3. SET debounce:+15551234567:lock EX 30 NX        ← 30s TTL, only if NOT exists
```

Step 3 is the key trick. `SET ... EX 30 NX` only succeeds if the key doesn't already exist — meaning this is the **first message in a new burst**. When it succeeds, a flush is scheduled. When it fails, a flush is already scheduled — the new text was appended in step 1 and will be picked up when the timer fires.

### When the timer fires (`DEBOUNCE_SECONDS` after the first message in the burst)

```
1. LRANGE debounce:+15551234567:texts 0 -1     ← read all buffered texts
2. GET debounce:+15551234567:to                 ← read to_number
3. DEL debounce:+15551234567:texts              ← clean up
   DEL debounce:+15551234567:to
   DEL debounce:+15551234567:lock
4. Join the texts and draft a single reply
```

That's `RedisDebouncer` in [`app/debounce.js`](../app/debounce.js) — `add()` handles steps 1-3, `_fire()` handles the flush.

## Why this is safe

- **Atomicity**: `RPUSH` and `SET NX` are atomic Redis operations — no race conditions between processes.
- **Exactly-one flush**: The `NX` flag guarantees only one process schedules the timer per burst.
- **Crash recovery**: If the process dies before the timer fires, the lock key still expires after `DEBOUNCE_SECONDS`. Texts sit in Redis until the next inbound message triggers a new cycle.
- **Multi-process safe**: If you ever run more than one instance of the server, they all append to the same Redis list, but only one runs the flush.
