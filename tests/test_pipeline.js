/**
 * End-to-end tests for the inbox auto-replier's webhook -> draft -> human
 * approval gate: an inbound SMS webhook buffers a draft reply instead of
 * sending it immediately, and a human must approve/ignore it via the
 * /pending, /approve, /ignore endpoints. Also covers opt-out handling,
 * debounce-merging rapid messages from the same sender into one draft, and
 * superseding a stale draft once the debounce window has passed.
 *
 * This branch's store.js talks to Postgres, so these tests need a reachable
 * Postgres database — point TEST_DB_URL at one (a local `createdb
 * reply_desk_test` works fine; defaults to that on localhost if unset).
 *
 * Run with:
 *   npm test
 * or directly:
 *   node --test tests/test_pipeline.js
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

// Force safe values regardless of a developer's real .env, so tests never hit
// a live Switchboard account or post real messages into a real Slack channel.
// DEBOUNCE_SECONDS is pinned short so debounce-window tests stay fast. PORT=0
// binds an OS-assigned free port so tests don't clash with a real dev server
// already running on :8080.
process.env.DB_URL = process.env.TEST_DB_URL ?? "postgres://localhost:5432/reply_desk_test";
process.env.SWITCHBOARD_LIVE = "false";
process.env.SWITCHBOARD_ACCOUNT_ID = "";
process.env.SWITCHBOARD_SECRET_KEY = "";
process.env.SLACK_BOT_TOKEN = "";
process.env.SLACK_CHANNEL_ID = "";
process.env.USE_LLM = "false";
process.env.PORT = "0";
process.env.DEBOUNCE_SECONDS = "0.2";
process.env.WEBHOOK_USER = "testuser";
process.env.WEBHOOK_PASSWORD = "testpass";

const { app, server } = await import("../app/main.js");
const { settings } = await import("../app/config.js");
const store = await import("../app/store.js");
const { closeDb } = store;

// app/main.js's top-level `await store.initDb()` has already created the
// table by the time this import resolves — truncate it so each test run
// starts clean regardless of what a previous run left behind.
const pool = new pg.Pool({ connectionString: settings.dbUrl });
before(async () => {
  await pool.query("TRUNCATE TABLE pending");
});

const BASE = `http://127.0.0.1:${server.address().port}`;
// Must match WEBHOOK_USER / WEBHOOK_PASSWORD forced above.
const AUTH = Buffer.from("testuser:testpass").toString("base64");

async function wh(text, overrides = {}) {
  const obj = {
    from_number: "+17175550123",
    to_number: "+12029261829",
    text,
    message_direction: "inbound",
    ...overrides,
  };
  return fetch(`${BASE}/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${AUTH}`,
    },
    body: JSON.stringify({ data: [{ object: obj }] }),
  });
}

after(async () => {
  server.close();
  await pool.end();
  await closeDb();
});

describe("pipeline", () => {
  it("basic auth required", async () => {
    const res = await fetch(`${BASE}/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 401);
  });

  it("opt out is dropped before drafting", async () => {
    const res = await wh("STOP");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.buffered, 0);
    const pending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(pending.length, 0);
  });

  it("draft then approve gate", async () => {
    const res = await wh("Hello, what are your hours?");
    const body = await res.json();
    assert.equal(body.buffered, 1);
    const pending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(pending.length, 1);
    const pid = pending[0].id;
    assert.ok(pending[0].draft);

    const approveRes = await fetch(`${BASE}/approve/${pid}`, { method: "POST" });
    const approveBody = await approveRes.json();
    assert.ok(approveBody.ok);
    assert.equal(approveBody.sent.dry_run, true);

    const afterPending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(afterPending.length, 0);
  });

  it("ignore does not send", async () => {
    await wh("random question");
    const pending = await (await fetch(`${BASE}/pending`)).json();
    const pid = pending[0].id;

    const ignoreRes = await fetch(`${BASE}/ignore/${pid}`, { method: "POST" });
    const ignoreBody = await ignoreRes.json();
    assert.equal(ignoreBody.dismissed, pid);

    const afterPending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(afterPending.length, 0);
  });

  it("rapid messages from the same sender merge into one draft", async () => {
    await wh("first message", { from_number: "+17175559999" });
    await wh("second message", { from_number: "+17175559999" });
    const pending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].superseded, false);
    assert.equal(pending[0].inbound, "first message | second message");

    await fetch(`${BASE}/ignore/${pending[0].id}`, { method: "POST" });
  });

  it("supersedes once the debounce window has passed", async () => {
    await wh("third message", { from_number: "+17175558888" });
    await new Promise((r) => setTimeout(r, 300));
    await wh("fourth message", { from_number: "+17175558888" });
    const pending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].superseded, true);
    assert.equal(pending[0].inbound, "fourth message");
  });

  it("edit-thread tracking is durable (Postgres-backed, not an in-memory map)", async () => {
    await wh("edit me please", { from_number: "+17175556666" });
    const pending = await (await fetch(`${BASE}/pending`)).json();
    const draft = pending.find((p) => p.sender === "+17175556666");
    assert.ok(draft);

    // Simulates the "Edit" button handler recording which Slack thread is
    // waiting for replacement text.
    await store.setEditThread(draft.id, "1699999999.000100");

    // A lookup "in a different request" (no shared in-memory state — this
    // is the exact scenario that broke when it was a plain JS Map, since
    // Vercel gives no guarantee the same function instance handles this
    // request as the one that handled the Edit tap).
    const found = await store.getByEditThread("1699999999.000100");
    assert.ok(found);
    assert.equal(found.id, draft.id);
    assert.equal(found.status, "pending");

    // An unrelated thread_ts finds nothing.
    assert.equal(await store.getByEditThread("no-such-thread"), null);

    await fetch(`${BASE}/ignore/${draft.id}`, { method: "POST" });
  });
});
