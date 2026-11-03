class DocumentRepository {
  constructor(database) {
    this.database = database;
    this.selectStatement = database.prepare(
      "SELECT value_json AS valueJson, updated_at AS updatedAt FROM documents WHERE key = ?"
    );
    this.upsertStatement = database.prepare(`
      INSERT INTO documents(key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `);
    this.deleteStatement = database.prepare("DELETE FROM documents WHERE key = ?");
  }

  has(key) {
    return Boolean(this.selectStatement.get(key));
  }

  get(key, fallback) {
    const row = this.selectStatement.get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.valueJson);
    } catch (error) {
      console.error(`Invalid JSON stored in SQLite document '${key}':`, error.message);
      return fallback;
    }
  }

  set(key, value) {
    const serialized = JSON.stringify(value);
    const updatedAt = new Date().toISOString();
    this.upsertStatement.run(key, serialized, updatedAt);
    return value;
  }

  delete(key) {
    this.deleteStatement.run(key);
  }

  list() {
    return this.database.prepare(`
      SELECT key, length(value_json) AS bytes, updated_at AS updatedAt
      FROM documents
      ORDER BY key
    `).all();
  }
}

module.exports = { DocumentRepository };
