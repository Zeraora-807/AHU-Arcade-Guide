const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error("Node.js 22.13 or newer is required for SQLite storage.");
  process.exit(1);
}

const files = [
  "server.js",
  "src/config.js",
  "src/legacy-storage.js",
  "src/storage.js",
  "src/session-store.js",
  "src/database/sqlite.js",
  "src/repositories/document-repository.js",
  "src/repositories/session-store.js",
  "src/http.js",
  "src/services/cards.js",
  "src/server.js",
  "scripts/migrate-json-to-sqlite.js",
  "scripts/storage-status.js",
  "scripts/smoke-storage.js",
  "public/js/errors.js",
  "public/js/app.js",
  "public/js/admin.js"
];

for (const relative of files) {
  const file = path.join(root, relative);
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}

const optionalJsonFiles = [
  "data/arcades.json",
  "data/local-config.example.json",
  "data/base-points.json"
];
for (const relative of optionalJsonFiles) {
  const file = path.join(root, relative);
  if (fs.existsSync(file)) JSON.parse(fs.readFileSync(file, "utf8"));
}

const smoke = spawnSync(process.execPath, [path.join(root, "scripts", "smoke-storage.js")], {
  cwd: root,
  stdio: "inherit"
});
if (smoke.status !== 0) process.exit(smoke.status || 1);

const tests = spawnSync(process.execPath, ["--test", "scripts/test-arcades.js"], { cwd: root, stdio: "inherit" });
if (tests.status !== 0) process.exit(tests.status || 1);

console.log("Project checks passed.");
