import { randomUUID } from "crypto";
import { settings } from "./config.js";

// D1 (like Workers bindings generally) is only reachable via the fetch
// handler's `env` parameter — setDb() is called once per request from
// main.js's middleware so the rest of this file can keep referencing a
// plain module-level handle, same shape as the other branches' store.js.
let db = null;

export function setDb(d1) {
  db = d1;
}

let initialized = false;

export async function initDb() {
  if (initialized) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS pending (
      id TEXT PRIMARY KEY,
      sender TEXT NOT NULL,
      to_number TEXT DEFAULT '',
      last4 TEXT DEFAULT '',
      inbound TEXT DEFAULT '',
      draft TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      superseded INTEGER DEFAULT 0,
      resolved_by TEXT DEFAULT '',
      resolved_at TEXT,
      slack_channel TEXT DEFAULT '',
      slack_ts TEXT DEFAULT '',
      edit_thread_ts TEXT DEFAULT '',
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `).run();

  // CREATE TABLE IF NOT EXISTS is a no-op against a D1 database that already
  // existed before this column was added — add it if a prior deploy left it out.
  const { results: columns } = await db.prepare("PRAGMA table_info(pending)").all();
  if (!columns.some((c) => c.name === "edit_thread_ts")) {
    await db.prepare("ALTER TABLE pending ADD COLUMN edit_thread_ts TEXT DEFAULT ''").run();
  }

  initialized = true;
}

// Debounces in the DB itself: if a still-pending draft from this sender was
// created within DEBOUNCE_SECONDS, fold the new text into it instead of
// starting a fresh draft (the caller re-drafts against the combined text and
// updates the same Slack message in place). Otherwise falls back to the
// existing behavior of superseding any older, still-unactioned draft.
export async function addPending(sender, toNumber, text) {
  const { results } = await db.prepare(
    `SELECT * FROM pending
     WHERE sender = ? AND status = 'pending'
       AND (julianday('now') - julianday(created_at)) * 86400.0 <= ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(sender, settings.debounceSeconds).all();
  const recent = results[0];

  if (recent) {
    const inbound = `${recent.inbound} | ${text}`;
    await db.prepare("UPDATE pending SET inbound = ?, to_number = ? WHERE id = ?")
      .bind(inbound, toNumber, recent.id).run();
    return { ...(await get(recent.id)), merged: true };
  }

  const { results: existing } = await db.prepare(
    "SELECT id FROM pending WHERE sender = ? AND status = 'pending'"
  ).bind(sender).all();

  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const last4 = sender.length >= 4 ? sender.slice(-4) : "????";

  for (const old of existing) {
    await db.prepare("UPDATE pending SET status = 'dismissed' WHERE id = ?").bind(old.id).run();
  }

  await db.prepare(
    "INSERT INTO pending (id, sender, to_number, last4, inbound, superseded) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(id, sender, toNumber, last4, text, existing.length > 0 ? 1 : 0).run();

  return { ...(await get(id)), merged: false };
}

export async function setSlackRef(pid, channel, ts) {
  await db.prepare("UPDATE pending SET slack_channel = ?, slack_ts = ? WHERE id = ?")
    .bind(channel, ts, pid).run();
  return get(pid);
}

// Tracks which Slack thread is waiting for replacement text after someone
// taps "Edit" — stored in D1 (not an in-memory map) so it's found regardless
// of which Worker isolate handles the follow-up Slack message.
export async function setEditThread(pid, threadTs) {
  await db.prepare("UPDATE pending SET edit_thread_ts = ? WHERE id = ?")
    .bind(threadTs, pid).run();
  return get(pid);
}

export async function getByEditThread(threadTs) {
  const row = await db.prepare(
    "SELECT * FROM pending WHERE edit_thread_ts = ? ORDER BY created_at DESC LIMIT 1"
  ).bind(threadTs).first();
  if (!row) return null;
  return { ...row, superseded: !!row.superseded };
}

export async function setDraft(pid, text) {
  await db.prepare("UPDATE pending SET draft = ? WHERE id = ?").bind(text.trim(), pid).run();
  return get(pid);
}

export async function get(pid) {
  const row = await db.prepare("SELECT * FROM pending WHERE id = ?").bind(pid).first();
  if (!row) return null;
  return { ...row, superseded: !!row.superseded };
}

export async function listPending() {
  const { results } = await db.prepare("SELECT * FROM pending WHERE status = 'pending'").all();
  return results.map((row) => ({ ...row, superseded: !!row.superseded }));
}

export async function resolve(pid, status, resolvedBy = "") {
  const now = new Date().toISOString();
  await db.prepare(
    "UPDATE pending SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?"
  ).bind(status, resolvedBy, now, pid).run();
  return get(pid);
}
