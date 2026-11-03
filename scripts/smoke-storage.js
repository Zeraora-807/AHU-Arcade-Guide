const fs = require("fs");
const os = require("os");
const path = require("path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ahu-arcade-storage-"));
process.env.DATABASE_FILE = path.join(tempDir, "test.db");
process.env.STORAGE_DRIVER = "sqlite";
process.env.SESSION_DRIVER = "sqlite";

try {
  const { getDatabase, closeDatabase } = require("../src/database/sqlite");
  const { DocumentRepository } = require("../src/repositories/document-repository");
  const { SqliteSessionStore } = require("../src/repositories/session-store");

  const database = getDatabase();
  const documents = new DocumentRepository(database);
  documents.set("smoke", { ok: true, text: "龙河校区" });
  const stored = documents.get("smoke", null);
  if (!stored?.ok || stored.text !== "龙河校区") throw new Error("document repository round-trip failed");

  const sessions = new SqliteSessionStore(database);
  sessions.set("session-id", { userId: "user-id", csrf: "csrf", expires: Date.now() + 60_000 });
  const session = sessions.get("session-id");
  if (!session || session.userId !== "user-id" || session.csrf !== "csrf") {
    throw new Error("session repository round-trip failed");
  }
  sessions.delete("session-id");
  if (sessions.get("session-id")) throw new Error("session repository delete failed");

  closeDatabase();
  console.log("SQLite storage smoke test passed.");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
