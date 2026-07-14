/**
 * End-to-end tests for the inbox auto-replier's webhook -> draft -> human
 * approval gate: an inbound SMS webhook buffers a draft reply instead of
 * sending it immediately, and a human must approve/ignore it via the
 * /pending, /approve, /ignore endpoints. Also covers opt-out handling,
 * debounce-merging rapid messages from the same sender into one draft, and
 * superseding a stale draft once the debounce window has passed.
 *
 * This branch's app is a Hono Worker, so these tests call it directly via
 * Hono's app.request() test client (no real HTTP server, no wrangler dev
 * needed) — env vars/D1 are passed as the third argument, same shape a real
 * Worker invocation would get. D1 is faked with an in-memory node:sqlite
 * database (see fake-d1.js): D1 and node:sqlite are both SQLite under the
 * hood, just with different client APIs, so the real SQL in app/store.js is
 * exercised for real.
 *
 * Run with:
 *   npm test
 * or directly:
 *   node --test tests/test_pipeline.js
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createFakeD1 } from "./fake-d1.js";

// Lets app/drafting.js's `import RULES from "../reply_rules.md"` (which only
// esbuild/Wrangler understands natively) also work under plain `node --test`.
register("./md-loader.mjs", import.meta.url);

const { app } = await import("../app/main.js");
const store = await import("../app/store.js");

// Force safe values regardless of a developer's real .dev.vars, so tests
// never hit a live Switchboard account or post real messages into a real
// Slack channel. DEBOUNCE_SECONDS is pinned short so debounce-window tests
// stay fast.
const ENV = {
  WEBHOOK_USER: "openclaw",
  WEBHOOK_PASSWORD: "changeme",
  SWITCHBOARD_LIVE: "false",
  SWITCHBOARD_ACCOUNT_ID: "",
  SWITCHBOARD_SECRET_KEY: "",
  SLACK_BOT_TOKEN: "",
  SLACK_CHANNEL_ID: "",
  USE_LLM: "false",
  DEBOUNCE_SECONDS: "0.2",
  DB: createFakeD1(),
};

const AUTH = Buffer.from(`${ENV.WEBHOOK_USER}:${ENV.WEBHOOK_PASSWORD}`).toString("base64");

async function wh(text, overrides = {}) {
  const obj = {
    from_number: "+17175550123",
    to_number: "+12029261829",
    text,
    message_direction: "inbound",
    ...overrides,
  };
  return app.request(
    "/webhook",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${AUTH}` },
      body: JSON.stringify({ data: [{ object: obj }] }),
    },
    ENV
  );
}

async function getPending() {
  const res = await app.request("/pending", {}, ENV);
  return res.json();
}

describe("pipeline", () => {
  it("basic auth required", async () => {
    const res = await app.request(
      "/webhook",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      ENV
    );
    assert.equal(res.status, 401);
  });

  it("opt out is dropped before drafting", async () => {
    const res = await wh("STOP");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.buffered, 0);
    const pending = await getPending();
    assert.equal(pending.length, 0);
  });

  it("draft then approve gate", async () => {
    const res = await wh("Hello, what are your hours?");
    const body = await res.json();
    assert.equal(body.buffered, 1);
    const pending = await getPending();
    assert.equal(pending.length, 1);
    const pid = pending[0].id;
    assert.ok(pending[0].draft);

    const approveRes = await app.request(`/approve/${pid}`, { method: "POST" }, ENV);
    const approveBody = await approveRes.json();
    assert.ok(approveBody.ok);
    assert.equal(approveBody.sent.dry_run, true);

    const afterPending = await getPending();
    assert.equal(afterPending.length, 0);
  });

  it("ignore does not send", async () => {
    await wh("random question");
    const pending = await getPending();
    const pid = pending[0].id;

    const ignoreRes = await app.request(`/ignore/${pid}`, { method: "POST" }, ENV);
    const ignoreBody = await ignoreRes.json();
    assert.equal(ignoreBody.dismissed, pid);

    const afterPending = await getPending();
    assert.equal(afterPending.length, 0);
  });

  it("rapid messages from the same sender merge into one draft", async () => {
    await wh("first message", { from_number: "+17175559999" });
    await wh("second message", { from_number: "+17175559999" });
    const pending = await getPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].superseded, false);
    assert.equal(pending[0].inbound, "first message | second message");

    await app.request(`/ignore/${pending[0].id}`, { method: "POST" }, ENV);
  });

  it("supersedes once the debounce window has passed", async () => {
    await wh("third message", { from_number: "+17175558888" });
    await new Promise((r) => setTimeout(r, 300));
    await wh("fourth message", { from_number: "+17175558888" });
    const pending = await getPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].superseded, true);
    assert.equal(pending[0].inbound, "fourth message");
  });

  it("edit-thread tracking is durable (D1-backed, not an in-memory map)", async () => {
    await wh("edit me please", { from_number: "+17175556666" });
    const pending = await getPending();
    const draft = pending.find((p) => p.sender === "+17175556666");
    assert.ok(draft);

    // Simulates the "Edit" button handler recording which Slack thread is
    // waiting for replacement text.
    await store.setEditThread(draft.id, "1699999999.000100");

    // A lookup "in a different request" (no shared in-memory state — this
    // is the exact scenario that broke when it was a plain JS Map, since a
    // Worker isolate handling this request isn't guaranteed to be the same
    // one that handled the Edit tap).
    const found = await store.getByEditThread("1699999999.000100");
    assert.ok(found);
    assert.equal(found.id, draft.id);
    assert.equal(found.status, "pending");

    // An unrelated thread_ts finds nothing.
    assert.equal(await store.getByEditThread("no-such-thread"), null);

    await app.request(`/ignore/${draft.id}`, { method: "POST" }, ENV);
  });
});
