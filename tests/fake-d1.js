// A minimal D1 binding shim over Node's built-in node:sqlite, so tests can
// exercise the real SQL in app/store.js without needing wrangler/Miniflare.
// D1 and node:sqlite are both SQLite under the hood, just with different
// client APIs — this adapts D1's prepare().bind().all()/.first()/.run()
// shape onto node:sqlite's DatabaseSync.
import { DatabaseSync } from "node:sqlite";

class FakeD1PreparedStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new FakeD1PreparedStatement(this.db, this.sql, params);
  }

  async all() {
    const results = this.db.prepare(this.sql).all(...this.params);
    return { results: results.map((r) => ({ ...r })), success: true };
  }

  async first() {
    const row = this.db.prepare(this.sql).get(...this.params);
    return row ? { ...row } : null;
  }

  async run() {
    this.db.prepare(this.sql).run(...this.params);
    return { success: true };
  }
}

export function createFakeD1() {
  const db = new DatabaseSync(":memory:");
  return {
    prepare(sql) {
      return new FakeD1PreparedStatement(db, sql);
    },
  };
}
