const { SESSION_DRIVER } = require("./config");

function createSessionStore() {
  if (SESSION_DRIVER === "memory") return new Map();
  const { SqliteSessionStore } = require("./repositories/session-store");
  return new SqliteSessionStore();
}

module.exports = createSessionStore();
