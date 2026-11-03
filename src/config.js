const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PROJECT_DIR = path.resolve(__dirname, "..");

function loadEnv() {
  try {
    const envContent = fs.readFileSync(path.join(PROJECT_DIR, ".env"), "utf8");
    for (const line of envContent.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const [key, ...rest] = trimmed.split("=");
      if (key && !process.env[key]) process.env[key] = rest.join("=");
    }
  } catch {
    // .env is optional; deployment environments can provide process variables.
  }
}

loadEnv();

function envBoolean(name, fallback = false) {
  if (!(name in process.env)) return fallback;
  return String(process.env[name]).toLowerCase() === "true";
}

function envNumber(name, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readLocalConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PROJECT_DIR, "data", "local-config.json"), "utf8"));
  } catch {
    return {};
  }
}

function runtimeConfig() {
  const cfg = readLocalConfig();
  const baiduMapAk = process.env.BAIDU_MAP_AK || cfg.baiduMapAk || "";
  // Keep the two Baidu credentials separate: JS map AK for browser maps and
  // Web API AK for routes/weather queried by the server.
  const baiduRouteAk = process.env.BAIDU_ROUTE_AK || process.env.BAIDU_WEB_AK || cfg.baiduRouteAk || "";
  return {
    baiduMapAk,
    baiduRouteAk,
    baiduWeatherAk: baiduRouteAk,
    baiduCoordType: String(process.env.BAIDU_COORD_TYPE || cfg.baiduCoordType || "wgs84").toLowerCase(),
    smtpHost: process.env.SMTP_HOST || cfg.smtpHost || "smtp.qq.com",
    smtpPort: Number(process.env.SMTP_PORT || cfg.smtpPort || 465),
    smtpSecure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : (cfg.smtpSecure ?? true),
    smtpUser: process.env.SMTP_USER || cfg.smtpUser || "",
    smtpPass: process.env.SMTP_PASS || cfg.smtpPass || "",
    smtpFrom: process.env.SMTP_FROM || cfg.smtpFrom || process.env.SMTP_USER || cfg.smtpUser || "",
    emailCodeRateLimitDisabled: envBoolean("EMAIL_CODE_RATE_LIMIT_DISABLED")
      || cfg.emailCodeRateLimitDisabled === true,
    imapHost: process.env.IMAP_HOST || cfg.imapHost || "imap.qq.com",
    imapPort: Number(process.env.IMAP_PORT || cfg.imapPort || 993),
    imapUser: process.env.IMAP_USER || cfg.imapUser || process.env.SMTP_USER || cfg.smtpUser || "",
    imapPass: process.env.IMAP_PASS || cfg.imapPass || "",
    registrationEnabled: process.env.REGISTRATION_ENABLED !== undefined
      ? envBoolean("REGISTRATION_ENABLED", true)
      : cfg.registrationEnabled !== false,
    allowedEmailDomains: ["qq.com"],
    allowedRegistrationEmails: Array.isArray(cfg.allowedRegistrationEmails) ? cfg.allowedRegistrationEmails : []
  };
}

const IS_PRODUCTION = process.env.NODE_ENV === "production";
const HTTPS_ONLY = envBoolean("HTTPS_ONLY");
const PASSWORD_ITERATIONS_INPUT = Number(process.env.PASSWORD_ITERATIONS || 600000);
const SESSION_SECRET = String(
  process.env.SESSION_SECRET || (IS_PRODUCTION ? "" : crypto.randomBytes(48).toString("base64url"))
);


const STORAGE_DRIVER = ["sqlite", "json"].includes(String(process.env.STORAGE_DRIVER || "sqlite").toLowerCase())
  ? String(process.env.STORAGE_DRIVER || "sqlite").toLowerCase()
  : "sqlite";
const SQLITE_MIRROR_JSON = envBoolean("SQLITE_MIRROR_JSON", true);
const SESSION_DRIVER = ["sqlite", "memory"].includes(String(process.env.SESSION_DRIVER || "").toLowerCase())
  ? String(process.env.SESSION_DRIVER).toLowerCase()
  : (STORAGE_DRIVER === "sqlite" ? "sqlite" : "memory");
const DATABASE_FILE = path.resolve(
  PROJECT_DIR,
  process.env.DATABASE_FILE || path.join("data", "app.db")
);

if (IS_PRODUCTION && SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters in production");
}

module.exports = {
  PROJECT_DIR,
  PUBLIC_DIR: path.join(PROJECT_DIR, "public"),
  LOCAL_CONFIG_FILE: path.join(PROJECT_DIR, "data", "local-config.json"),
  DATA_FILE: path.join(PROJECT_DIR, "data", "arcades.json"),
  ROUTE_CACHE_FILE: path.join(PROJECT_DIR, "data", "routes.json"),
  USERS_FILE: path.join(PROJECT_DIR, "data", "users.json"),
  COMMENTS_FILE: path.join(PROJECT_DIR, "data", "comments.json"),
  AUDIT_FILE: path.join(PROJECT_DIR, "data", "audit-log.json"),
  ANNOUNCEMENTS_FILE: path.join(PROJECT_DIR, "data", "announcements.json"),
  BASE_POINTS_FILE: path.join(PROJECT_DIR, "data", "base-points.json"),
  DATABASE_FILE,
  STORAGE_DRIVER,
  SQLITE_MIRROR_JSON,
  SESSION_DRIVER,
  PORT: Number(globalThis.__ANDA_PORT || process.env.PORT || 8080),
  HOST: process.env.HOST || "0.0.0.0",
  IS_PRODUCTION,
  TRUST_PROXY: envBoolean("TRUST_PROXY"),
  HTTPS_ONLY,
  MAINTAINER_USERNAME: String(process.env.OWNER_USERNAME || "admin").trim(),
  SMTP_HELO: process.env.SMTP_HELO || "localhost",
  OWNER_BOOTSTRAP_PASSWORD: String(process.env.OWNER_BOOTSTRAP_PASSWORD || ""),
  PASSWORD_ITERATIONS: Number.isFinite(PASSWORD_ITERATIONS_INPUT)
    ? Math.max(120000, Math.floor(PASSWORD_ITERATIONS_INPUT))
    : 600000,
  SESSION_SECRET,
  SESSION_COOKIE_NAME: HTTPS_ONLY ? "__Host-anda_session" : "anda_session",
  MAIJ_BASE_URL: process.env.MAIJ_BASE_URL || "https://api.argonariod.tech/maij",
  MAIJ_CITY: "瀹夊窘鐪佸悎鑲ュ競",
  MAIJ_GROUP_ID: String(process.env.MAIJ_GROUP_ID || "").trim(),
  CARD_QUERY_COOLDOWN_MS: envNumber("CARD_QUERY_COOLDOWN_MS", 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
  CARD_SINGLE_QUERY_COOLDOWN_MS: envNumber("CARD_SINGLE_QUERY_COOLDOWN_MS", 2 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
  CARD_CACHE_TTL_MS: envNumber("CARD_CACHE_TTL_MS", 10 * 60 * 1000, 0, 7 * 24 * 60 * 60 * 1000),
  AHU_ORIGIN: { lng: 117.24924, lat: 31.84671 },
  AHU_ORIGIN_RADIUS_KM: 1,
  ROUTE_COOLDOWN_SECONDS: envNumber("ROUTE_COOLDOWN_SECONDS", 180, 0, 24 * 60 * 60),
  AUTH_ROUTE_COOLDOWN_SECONDS: envNumber("AUTH_ROUTE_COOLDOWN_SECONDS", 60, 0, 24 * 60 * 60),
  ROUTE_HOURLY_LIMIT: envNumber("ROUTE_HOURLY_LIMIT", 10, 0, 100000),
  ROUTE_CACHE_TTL_MS: envNumber("ROUTE_CACHE_TTL_MS", 7 * 24 * 60 * 60 * 1000, 0, 365 * 24 * 60 * 60 * 1000),
  ROUTE_CACHE_MAX_ENTRIES: envNumber("ROUTE_CACHE_MAX_ENTRIES", 500, 0, 100000),
  WEATHER_CACHE_TTL_MS: envNumber("WEATHER_CACHE_TTL_MS", 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
  runtimeConfig,
  readLocalConfig
};
