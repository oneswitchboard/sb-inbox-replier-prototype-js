# Adding Burst Debouncing with Redis

By default, every inbound message drafts a reply immediately. This is fine for most use cases — people rarely send multiple texts in quick succession. But if you want to coalesce rapid-fire messages from the same sender into a single draft (e.g., someone sends "Hi" then "Are you open?" 5 seconds apart), you can add a debounce buffer backed by Redis.

Redis is the right choice here because it works across multiple server instances (scaled Render, Vercel serverless functions, Cloudflare Workers) — unlike an in-memory buffer, which is lost between invocations or isolated per worker.

## How it works

For each sender, you store two Redis keys:

- **`debounce:{sender}:texts`** — a List holding buffered message texts
- **`debounce:{sender}:to`** — a String holding the `to_number`

### When a message arrives

```
1. RPUSH debounce:+15551234567:texts "Hello"     ← append the text
2. SET debounce:+15551234567:to "+12029261829"    ← store/overwrite to_number
3. SET debounce:+15551234567:lock EX 30 NX        ← 30s TTL, only if NOT exists
```

Step 3 is the key trick. `SET ... EX 30 NX` only succeeds if the key doesn't already exist — meaning this is the **first message in a new burst**. When it succeeds, you schedule a flush. When it fails, a flush is already scheduled — the new text was appended in step 1 and will be picked up when the timer fires.

### When the timer fires (30s after the first message in the burst)

```
1. LRANGE debounce:+15551234567:texts 0 -1     ← read all buffered texts
2. GET debounce:+15551234567:to                 ← read to_number
3. DEL debounce:+15551234567:texts              ← clean up
   DEL debounce:+15551234567:to
   DEL debounce:+15551234567:lock
4. Join the texts and draft a single reply
```

## Implementation

### 1. Install a Redis client

[Upstash Redis](https://upstash.com) has a free tier and works everywhere (Node.js, Vercel serverless, Cloudflare Workers). Or use any Redis provider with `ioredis`:

```bash
npm install ioredis
# or for Upstash (works in serverless/edge):
npm install @upstash/redis
```

### 2. Add a `REDIS_URL` to `.env`

```bash
REDIS_URL=redis://localhost:6379          # local Redis
# or
REDIS_URL=rediss://default:xxx@xxx.upstash.io:6379   # Upstash
```

### 3. Create `app/debounce.js`

```js
import Redis from "ioredis";

const redis = new Redis(process.env.REDIS_URL);
const DEBOUNCE_SECONDS = parseInt(process.env.DEBOUNCE_SECONDS ?? "30", 10);

export class RedisDebouncer {
  constructor(flush) {
    this.flush = flush;
  }

  async add(sender, toNumber, text) {
    const prefix = `debounce:${sender}`;
    await redis.rpush(`${prefix}:texts`, text);
    await redis.set(`${prefix}:to`, toNumber);

    // NX = only set if not exists → first message in burst wins
    const locked = await redis.set(
      `${prefix}:lock`, "1", "EX", DEBOUNCE_SECONDS, "NX"
    );

    if (locked) {
      // This worker won the race — schedule the flush
      setTimeout(() => this._fire(sender), DEBOUNCE_SECONDS * 1000);
    }
    // Otherwise another worker already has a timer running —
    // the text we appended will be picked up when it fires.
  }

  async _fire(sender) {
    const prefix = `debounce:${sender}`;
    const texts = await redis.lrange(`${prefix}:texts`, 0, -1);
    const toNumber = (await redis.get(`${prefix}:to`)) || "";
    await redis.del(`${prefix}:texts`, `${prefix}:to`, `${prefix}:lock`);

    if (texts.length) {
      await this.flush(sender, toNumber, texts.join(" | "));
    }
  }
}
```

### 4. Wire it into `app/main.js`

Replace the direct `handleInbound` call with the debouncer:

```js
import { RedisDebouncer } from "./debounce.js";

const debouncer = new RedisDebouncer(async (sender, toNumber, joined) => {
  const history = await switchboard.thread(sender);
  const draft = await drafting.makeDraft(joined, history);
  let row = store.addPending(sender, toNumber, joined);
  store.setDraft(row.id, draft.text);
  row = store.get(row.id);
  await approval.push(row);
});

// In the webhook handler, replace:
//   await handleInbound(sender, toNumber, text);
// with:
//   await debouncer.add(sender, toNumber, text);
```

## Triggering the flush in serverless (Vercel)

In serverless, there's no long-lived process to hold a `setTimeout`. Two options:

**Option A — QStash (Upstash's scheduled HTTP callbacks):**

When the `NX` lock succeeds, enqueue an HTTP callback to a `/flush` endpoint on your own server with a delay:

```js
import { Client } from "@upstash/qstash";
const qstash = new Client({ token: process.env.QSTASH_TOKEN });

// Instead of setTimeout:
if (locked) {
  await qstash.publishJSON({
    url: `${process.env.APP_URL}/api/flush`,
    body: { sender },
    delay: DEBOUNCE_SECONDS,
  });
}
```

Then add a `/api/flush` endpoint that calls `_fire(sender)`.

**Option B — Redis key expiration notification:**

Configure Redis to send a [keyspace notification](https://redis.io/docs/manual/keyspace-notifications/) when the lock key expires. An always-on listener (or a small worker) catches the event and triggers the flush. More complex to set up, but doesn't require QStash.

## Cloudflare Workers alternative: Durable Objects

On Cloudflare, you can skip Redis entirely and use [Durable Objects](https://developers.cloudflare.com/durable-objects/) — each sender phone number gets its own stateful object with a built-in alarm:

```
Inbound from +15551234567 → Worker → DurableObject("+15551234567")
                                        ↓
                                   buffers text, sets alarm (30s)
                                        ↓
                                   alarm fires → draft + Slack
```

If another message arrives before the alarm, the object resets the timer and appends the text. Same concept as Redis debouncing, but built into the platform.

## Why this is safe

- **Atomicity**: `RPUSH` and `SET NX` are atomic Redis operations — no race conditions between workers.
- **Exactly-one flush**: The `NX` flag guarantees only one worker schedules the timer per burst.
- **Crash recovery**: If the worker dies, the lock key expires after 30s. Texts sit in Redis until the next inbound message triggers a new cycle.
- **Multi-worker safe**: Multiple workers can handle messages from the same sender — they all append to the same Redis list, but only one runs the flush.
