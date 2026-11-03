const fs = require("fs");
const path = require("path");
const {
  PROJECT_DIR,
  DATA_FILE,
  ROUTE_CACHE_FILE,
  USERS_FILE,
  COMMENTS_FILE,
  AUDIT_FILE,
  ANNOUNCEMENTS_FILE,
  BASE_POINTS_FILE,
  ROUTE_CACHE_TTL_MS,
  ROUTE_CACHE_MAX_ENTRIES,
  STORAGE_DRIVER,
  SQLITE_MIRROR_JSON,
  DATABASE_FILE
} = require("./config");
const legacy = require("./legacy-storage");

const DOCUMENT_KEYS = new Map([
  [path.resolve(DATA_FILE), "arcades"],
  [path.resolve(ROUTE_CACHE_FILE), "route-cache"],
  [path.resolve(USERS_FILE), "users"],
  [path.resolve(COMMENTS_FILE), "comments"],
  [path.resolve(AUDIT_FILE), "audit-log"],
  [path.resolve(ANNOUNCEMENTS_FILE), "announcements"],
  [path.resolve(BASE_POINTS_FILE), "base-points"]
]);

let repository = null;
let migrationChecked = false;

function getRepository() {
  if (repository) return repository;
  const { getDatabase } = require("./database/sqlite");
  const { DocumentRepository } = require("./repositories/document-repository");
  repository = new DocumentRepository(getDatabase());
  return repository;
}

function documentKey(file) {
  return DOCUMENT_KEYS.get(path.resolve(file)) || null;
}

function createBackupDirectory(files) {
  if (!files.length) return "";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.join(PROJECT_DIR, "data", `legacy-json-backup-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });
  for (const file of files) {
    fs.copyFileSync(file, path.join(backupDir, path.basename(file)));
  }
  return backupDir;
}

function migrateLegacyJson() {
  if (STORAGE_DRIVER !== "sqlite") {
    return { driver: STORAGE_DRIVER, imported: [], skipped: [], backupDir: "" };
  }

  const repo = getRepository();
  const candidates = [];
  const skipped = [];

  for (const [absoluteFile, key] of DOCUMENT_KEYS.entries()) {
    if (repo.has(key)) {
      skipped.push({ key, reason: "already_in_sqlite" });
      continue;
    }
    if (!fs.existsSync(absoluteFile)) {
      skipped.push({ key, reason: "legacy_file_missing" });
      continue;
    }
    try {
      const value = JSON.parse(fs.readFileSync(absoluteFile, "utf8"));
      candidates.push({ key, file: absoluteFile, value });
    } catch (error) {
      skipped.push({ key, reason: `invalid_json:${error.message}` });
    }
  }

  const backupDir = createBackupDirectory(candidates.map((item) => item.file));
  for (const item of candidates) repo.set(item.key, item.value);

  return {
    driver: STORAGE_DRIVER,
    imported: candidates.map(({ key, file }) => ({ key, file })),
    skipped,
    backupDir
  };
}

function ensureMigrationChecked() {
  if (migrationChecked || STORAGE_DRIVER !== "sqlite") return;
  migrationChecked = true;
  const result = migrateLegacyJson();
  if (result.imported.length) {
    console.log("Imported legacy JSON data into SQLite", {
      documents: result.imported.map((item) => item.key),
      backupDir: result.backupDir
    });
  }
}

function readJsonFile(file, fallback) {
  const key = documentKey(file);
  if (STORAGE_DRIVER !== "sqlite" || !key) {
    return legacy.readJsonFile(file, fallback);
  }
  ensureMigrationChecked();
  return getRepository().get(key, fallback);
}

function writeJsonFile(file, value) {
  const key = documentKey(file);
  if (STORAGE_DRIVER !== "sqlite" || !key) {
    return legacy.writeJsonFile(file, value);
  }

  ensureMigrationChecked();
  getRepository().set(key, value);

  if (SQLITE_MIRROR_JSON) {
    try {
      legacy.writeJsonFile(file, value);
    } catch (error) {
      console.error(`SQLite write succeeded but JSON mirror failed for '${key}':`, error.message);
    }
  }
}

function readArcades() {
  const items = readJsonFile(DATA_FILE, []);
  return Array.isArray(items) ? items : [];
}

function writeArcades(items) {
  writeJsonFile(DATA_FILE, items);
}

function readRouteCache() {
  const cache = readJsonFile(ROUTE_CACHE_FILE, {});
  const now = Date.now();
  return Object.fromEntries(Object.entries(cache || {}).filter(([, entry]) => {
    const storedAt = Date.parse(entry?.storedAt || "");
    return Number.isFinite(storedAt) && now - storedAt <= ROUTE_CACHE_TTL_MS;
  }));
}

function writeRouteCache(cache) {
  const entries = Object.entries(cache || {})
    .sort((a, b) => Date.parse(b[1]?.storedAt || 0) - Date.parse(a[1]?.storedAt || 0))
    .slice(0, ROUTE_CACHE_MAX_ENTRIES);
  writeJsonFile(ROUTE_CACHE_FILE, Object.fromEntries(entries));
}

function storageStatus() {
  if (STORAGE_DRIVER !== "sqlite") {
    return {
      driver: STORAGE_DRIVER,
      databaseFile: null,
      mirrorJson: false,
      documents: []
    };
  }
  ensureMigrationChecked();
  return {
    driver: STORAGE_DRIVER,
    databaseFile: DATABASE_FILE,
    databaseExists: fs.existsSync(DATABASE_FILE),
    mirrorJson: SQLITE_MIRROR_JSON,
    documents: getRepository().list()
  };
}

module.exports = {
  asciiJson: legacy.asciiJson,
  readJsonFile,
  writeJsonFile,
  readArcades,
  writeArcades,
  readRouteCache,
  writeRouteCache,
  migrateLegacyJson,
  storageStatus
};
