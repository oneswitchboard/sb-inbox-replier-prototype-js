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
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
}

export function addPending(sender, toNumber, inbound) {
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
  ).run(id, sender, toNumber, last4, inbound, existing.length > 0 ? 1 : 0);

  return get(id);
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
