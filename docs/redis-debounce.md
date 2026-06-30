# Adding Burst Debouncing

By default, every inbound message drafts a reply immediately. For most use cases this is fine. If you want to coalesce rapid-fire messages from the same sender into a single draft (e.g., someone sends "Hi" then "Are you open?" 5 seconds apart), you can add a debounce buffer.

## DB-based debounce (recommended)

This approach uses the SQLite DB you already have — no new dependencies.

### How it works

When a message arrives, instead of processing it immediately:

1. Append the text to a `pending_texts` column on a `debounce` table row for this sender
2. Upsert a `fire_at` timestamp (now + debounce window) for that sender
3. A background loop checks for rows whose `fire_at` has passed, flushes them, and deletes the row

### Implementation

#### 1. Add a `debounce` table to `store.js`

```js
db.exec(`
  CREATE TABLE IF NOT EXISTS debounce (
    sender      TEXT PRIMARY KEY,
    to_number   TEXT NOT NULL,
    texts       TEXT NOT NULL DEFAULT '[]',
    fire_at     INTEGER NOT NULL
  )
`);
```

#### 2. Add `app/debounce.js`

```js
import { db } from "./store.js";

const DEBOUNCE_MS = parseInt(process.env.DEBOUNCE_SECONDS ?? "30", 10) * 1000;

export function buffer(sender, toNumber, text) {
  const now = Date.now();
  const existing = db.prepare("SELECT texts FROM debounce WHERE sender = ?").get(sender);
  const texts = existing ? JSON.parse(existing.texts) : [];
  texts.push(text);
  db.prepare(`
    INSERT INTO debounce (sender, to_number, texts, fire_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(sender) DO UPDATE SET texts = excluded.texts, fire_at = excluded.fire_at
  `).run(sender, toNumber, JSON.stringify(texts), now + DEBOUNCE_MS);
}

export function startFlushLoop(flush) {
  setInterval(() => {
    const now = Date.now();
    const rows = db.prepare("SELECT * FROM debounce WHERE fire_at <= ?").all(now);
    for (const row of rows) {
      db.prepare("DELETE FROM debounce WHERE sender = ?").run(row.sender);
      const texts = JSON.parse(row.texts);
      if (texts.length) flush(row.sender, row.to_number, texts.join(" | "));
    }
  }, 1000);
}
```

#### 3. Wire it into `app/main.js`

```js
import { buffer, startFlushLoop } from "./debounce.js";

startFlushLoop(async (sender, toNumber, joined) => {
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
//   buffer(sender, toNumber, text);
```

### Trade-offs

- **Works out of the box** — no Redis, no extra services
- **Single-process only** — the flush loop runs in the Node process. If you scale to multiple instances (e.g. multiple Render workers), each instance has its own DB and loop, so debouncing won't coalesce across them
- **Good enough for low-traffic deploys** — if you're running one instance (the common case), this is all you need

## Redis-based debounce (for multi-instance / serverless)

If you're running multiple instances or deploying to Vercel serverless functions, you'll need a shared store like Redis so all instances see the same buffer. [Upstash Redis](https://upstash.com) has a free tier and works in serverless/edge environments.

The pattern is the same — buffer texts, set a lock with a TTL, flush when the lock expires — but uses Redis keys instead of a DB table. Reach out if you need help setting this up.
