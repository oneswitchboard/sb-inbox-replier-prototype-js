import { randomUUID } from "crypto";
import pg from "pg";
import { settings } from "./config.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: settings.dbUrl,
  // Supabase (and most hosted Postgres free tiers) terminate TLS with a cert
  // that isn't in Node's default trust store — this is the standard escape
  // hatch for those, not needed for a plain local Postgres.
  ssl: settings.dbUrl.includes("localhost") ? false : { rejectUnauthorized: false },
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pending (
      id TEXT PRIMARY KEY,
      sender TEXT NOT NULL,
      to_number TEXT DEFAULT '',
      last4 TEXT DEFAULT '',
      inbound TEXT DEFAULT '',
      draft TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      superseded BOOLEAN DEFAULT false,
      resolved_by TEXT DEFAULT '',
      resolved_at TIMESTAMPTZ,
      slack_channel TEXT DEFAULT '',
      slack_ts TEXT DEFAULT '',
      edit_thread_ts TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now()
    )
  `);

  // CREATE TABLE IF NOT EXISTS is a no-op against a database that already
  // existed before this column was added — Postgres (unlike SQLite/D1)
  // supports adding it conditionally in one statement.
  await pool.query("ALTER TABLE pending ADD COLUMN IF NOT EXISTS edit_thread_ts TEXT DEFAULT ''");
}

// Debounces in the DB itself: if a still-pending draft from this sender was
// created within DEBOUNCE_SECONDS, fold the new text into it instead of
// starting a fresh draft (the caller re-drafts against the combined text and
// updates the same Slack message in place). Otherwise falls back to the
// existing behavior of superseding any older, still-unactioned draft.
export async function addPending(sender, toNumber, text) {
  const { rows: [recent] } = await pool.query(
    `SELECT * FROM pending
     WHERE sender = $1 AND status = 'pending'
       AND EXTRACT(EPOCH FROM (now() - created_at)) <= $2
     ORDER BY created_at DESC LIMIT 1`,
    [sender, settings.debounceSeconds]
  );

  if (recent) {
    const inbound = `${recent.inbound} | ${text}`;
    await pool.query(
      "UPDATE pending SET inbound = $1, to_number = $2 WHERE id = $3",
      [inbound, toNumber, recent.id]
    );
    return { ...(await get(recent.id)), merged: true };
  }

  const { rows: existing } = await pool.query(
    "SELECT id FROM pending WHERE sender = $1 AND status = 'pending'",
    [sender]
  );

  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const last4 = sender.length >= 4 ? sender.slice(-4) : "????";

  for (const old of existing) {
    await pool.query("UPDATE pending SET status = 'dismissed' WHERE id = $1", [old.id]);
  }

  await pool.query(
    "INSERT INTO pending (id, sender, to_number, last4, inbound, superseded) VALUES ($1, $2, $3, $4, $5, $6)",
    [id, sender, toNumber, last4, text, existing.length > 0]
  );

  return { ...(await get(id)), merged: false };
}

export async function setSlackRef(pid, channel, ts) {
  await pool.query(
    "UPDATE pending SET slack_channel = $1, slack_ts = $2 WHERE id = $3",
    [channel, ts, pid]
  );
  return get(pid);
}

// Tracks which Slack thread is waiting for replacement text after someone
// taps "Edit" — stored in Postgres (not an in-memory map) so it's found
// regardless of which serverless function instance handles the follow-up
// Slack message (Vercel gives no guarantee the same instance handles both).
export async function setEditThread(pid, threadTs) {
  await pool.query(
    "UPDATE pending SET edit_thread_ts = $1 WHERE id = $2",
    [threadTs, pid]
  );
  return get(pid);
}

export async function getByEditThread(threadTs) {
  const { rows: [row] } = await pool.query(
    "SELECT * FROM pending WHERE edit_thread_ts = $1 ORDER BY created_at DESC LIMIT 1",
    [threadTs]
  );
  return row ?? null;
}

export async function setDraft(pid, text) {
  await pool.query("UPDATE pending SET draft = $1 WHERE id = $2", [text.trim(), pid]);
  return get(pid);
}

export async function get(pid) {
  const { rows: [row] } = await pool.query("SELECT * FROM pending WHERE id = $1", [pid]);
  return row ?? null;
}

export async function listPending() {
  const { rows } = await pool.query("SELECT * FROM pending WHERE status = 'pending'");
  return rows;
}

export async function resolve(pid, status, resolvedBy = "") {
  await pool.query(
    "UPDATE pending SET status = $1, resolved_by = $2, resolved_at = now() WHERE id = $3",
    [status, resolvedBy, pid]
  );
  return get(pid);
}

// For tests and graceful shutdown — without this, idle connections in the
// pool keep the process alive for pg's default 10s idleTimeoutMillis.
export async function closeDb() {
  await pool.end();
}
