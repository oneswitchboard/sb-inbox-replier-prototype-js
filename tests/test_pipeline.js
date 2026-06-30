/**
 * End-to-end gate tests — spin up the Express server against a temp SQLite DB,
 * POST fake webhook payloads, and verify the full pipeline: inbound → draft →
 * pending store → approve/edit/ignore endpoints.
 *
 * Run with:
 *   npm test
 * or directly:
 *   DB_URL=sqlite:///test_pending.db node --test tests/test_pipeline.js
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { unlinkSync } from "node:fs";

process.env.DB_URL = "sqlite:///test_pending.db";

const { app, server } = await import("../app/main.js");
const { settings } = await import("../app/config.js");

const BASE = `http://127.0.0.1:${server.address().port}`;
const AUTH = Buffer.from(
  `${settings.webhookUser}:${settings.webhookPassword}`
).toString("base64");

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

after(() => {
  server.close();
  try {
    unlinkSync("test_pending.db");
  } catch {}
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

  it("supersede flags newer draft", async () => {
    await wh("first message", { from_number: "+17175559999" });
    await wh("second message", { from_number: "+17175559999" });
    const pending = await (await fetch(`${BASE}/pending`)).json();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].superseded, true);
  });
});
