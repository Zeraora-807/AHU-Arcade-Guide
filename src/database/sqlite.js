const fs = require("fs");
const path = require("path");
const { DATABASE_FILE } = require("../config");

let database = null;

function loadSqlite() {
  try {
    return require("node:sqlite");
  } catch (error) {
    const wrapped = new Error(
      "SQLite storage requires Node.js 22.13 or newer. " +
      "Use the provided Dockerfile, upgrade Node.js, or set STORAGE_DRIVER=json."
    );
    wrapped.cause = error;
    throw wrapped;
  }
}

function initializeSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      csrf TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
      ON sessions(expires_at);
  `);

  db.prepare(`
    INSERT OR IGNORE INTO schema_migrations(version, applied_at)
    VALUES (?, ?)
  `).run(1, new Date().toISOString());
}

function getDatabase() {
  if (database) return database;

  fs.mkdirSync(path.dirname(DATABASE_FILE), { recursive: true });
  const { DatabaseSync } = loadSqlite();
  database = new DatabaseSync(DATABASE_FILE);
  initializeSchema(database);
  return database;
}

function closeDatabase() {
  if (!database) return;
  database.close();
  database = null;
}

module.exports = {
  getDatabase,
  closeDatabase,
  initializeSchema
};
