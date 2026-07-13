import Database from "better-sqlite3";
import { randomUUID } from "crypto";
import { settings } from "./config.js";

const dbPath = settings.dbUrl.replace(/^sqlite:\/\/\//, "");
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");

export function initDb() {
  db.exec(`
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
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  // CREATE TABLE IF NOT EXISTS is a no-op on a pre-existing pending.db from
  // before these columns existed — add them if a prior version left them out.
  const columns = new Set(db.prepare("PRAGMA table_info(pending)").all().map((c) => c.name));
  if (!columns.has("slack_channel")) {
    db.exec("ALTER TABLE pending ADD COLUMN slack_channel TEXT DEFAULT ''");
  }
  if (!columns.has("slack_ts")) {
    db.exec("ALTER TABLE pending ADD COLUMN slack_ts TEXT DEFAULT ''");
  }
}

// Debounces in the DB itself: if a still-pending draft from this sender was
// created within DEBOUNCE_SECONDS, fold the new text into it instead of
// starting a fresh draft (the caller re-drafts against the combined text and
// updates the same Slack message in place). Otherwise falls back to the
// existing behavior of superseding any older, still-unactioned draft.
export function addPending(sender, toNumber, text) {
  const recent = db
    .prepare(
      `SELECT * FROM pending
       WHERE sender = ? AND status = 'pending'
         AND (julianday('now') - julianday(created_at)) * 86400.0 <= ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(sender, settings.debounceSeconds);

  if (recent) {
    const inbound = `${recent.inbound} | ${text}`;
    db.prepare("UPDATE pending SET inbound = ?, to_number = ? WHERE id = ?").run(
      inbound, toNumber, recent.id
    );
    return { ...get(recent.id), merged: true };
  }

  const existing = db
    .prepare("SELECT id FROM pending WHERE sender = ? AND status = 'pending'")
    .all(sender);

  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  const last4 = sender.length >= 4 ? sender.slice(-4) : "????";

  for (const old of existing) {
    db.prepare("UPDATE pending SET status = 'dismissed' WHERE id = ?").run(old.id);
  }

  db.prepare(
    "INSERT INTO pending (id, sender, to_number, last4, inbound, superseded) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, sender, toNumber, last4, text, existing.length > 0 ? 1 : 0);

  return { ...get(id), merged: false };
}

export function setSlackRef(pid, channel, ts) {
  db.prepare("UPDATE pending SET slack_channel = ?, slack_ts = ? WHERE id = ?").run(
    channel, ts, pid
  );
  return get(pid);
}

export function setDraft(pid, text) {
  db.prepare("UPDATE pending SET draft = ? WHERE id = ?").run(text.trim(), pid);
  return get(pid);
}

export function get(pid) {
  const row = db.prepare("SELECT * FROM pending WHERE id = ?").get(pid);
  if (!row) return null;
  return { ...row, superseded: !!row.superseded };
}

export function listPending() {
  return db
    .prepare("SELECT * FROM pending WHERE status = 'pending'")
    .all()
    .map((row) => ({ ...row, superseded: !!row.superseded }));
}

export function resolve(pid, status, resolvedBy = "") {
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE pending SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?"
  ).run(status, resolvedBy, now, pid);
  return get(pid);
}
