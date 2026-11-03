const { getDatabase } = require("../database/sqlite");

class SqliteSessionStore {
  constructor(database = getDatabase()) {
    this.database = database;
    this.selectStatement = database.prepare(`
      SELECT id, user_id AS userId, csrf, expires_at AS expires
      FROM sessions
      WHERE id = ?
    `);
    this.upsertStatement = database.prepare(`
      INSERT INTO sessions(id, user_id, csrf, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        user_id = excluded.user_id,
        csrf = excluded.csrf,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    `);
    this.deleteStatement = database.prepare("DELETE FROM sessions WHERE id = ?");
    this.cleanupStatement = database.prepare("DELETE FROM sessions WHERE expires_at < ?");
    this.cleanup();
  }

  set(id, session) {
    const now = new Date().toISOString();
    this.upsertStatement.run(
      id,
      String(session.userId),
      String(session.csrf),
      Number(session.expires),
      now,
      now
    );
    return this;
  }

  get(id) {
    const row = this.selectStatement.get(id);
    if (!row) return undefined;
    if (Number(row.expires) < Date.now()) {
      this.delete(id);
      return undefined;
    }
    return {
      csrf: row.csrf,
      userId: row.userId,
      expires: Number(row.expires)
    };
  }

  delete(id) {
    const result = this.deleteStatement.run(id);
    return Number(result.changes || 0) > 0;
  }

  cleanup() {
    return this.cleanupStatement.run(Date.now());
  }

  get size() {
    const row = this.database.prepare("SELECT count(*) AS count FROM sessions").get();
    return Number(row?.count || 0);
  }
}

module.exports = { SqliteSessionStore };
