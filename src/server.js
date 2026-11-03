const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const net = require("net");
const tls = require("tls");
const zlib = require("zlib");
const { URL } = require("url");

const config = require("./config");
const {
  PUBLIC_DIR, LOCAL_CONFIG_FILE,
  USERS_FILE, COMMENTS_FILE, AUDIT_FILE, ANNOUNCEMENTS_FILE, PORT, HOST, IS_PRODUCTION,
  BASE_POINTS_FILE,
  TRUST_PROXY, HTTPS_ONLY, MAINTAINER_USERNAME, OWNER_BOOTSTRAP_PASSWORD, SMTP_HELO,
  PASSWORD_ITERATIONS, SESSION_SECRET, SESSION_COOKIE_NAME, MAIJ_BASE_URL,
  MAIJ_CITY, MAIJ_GROUP_ID, CARD_QUERY_COOLDOWN_MS, CARD_SINGLE_QUERY_COOLDOWN_MS, CARD_CACHE_TTL_MS,
  AHU_ORIGIN, AHU_ORIGIN_RADIUS_KM, ROUTE_COOLDOWN_SECONDS,
  AUTH_ROUTE_COOLDOWN_SECONDS, ROUTE_HOURLY_LIMIT, ROUTE_CACHE_TTL_MS, ROUTE_CACHE_MAX_ENTRIES,
  WEATHER_CACHE_TTL_MS,
  runtimeConfig, readLocalConfig
} = config;
const sessions = require("./session-store");
const loginAttempts = new Map();
const routeAttempts = new Map();
const commentAttempts = new Map();
const emailCodeAttempts = new Map();
const pendingEmailCodes = new Map();
const cardCache = new Map();
const cardQueryAttempts = new Map();
const allCardQueryAttempts = new Map();
const weatherCache = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf"
};

const httpUtils = require("./http");
const parseCookies = httpUtils.parseCookies;
const readJsonBody = httpUtils.readJsonBody;
const safeEqualText = httpUtils.safeEqualText;
const send = (res, status, body, headers = {}) => httpUtils.send(res, status, body, HTTPS_ONLY, headers);
const json = (res, status, payload, headers = {}) => httpUtils.json(res, status, payload, HTTPS_ONLY, headers);
function sign(value) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(value).digest("base64url");
}

function createSession(user) {
  const id = crypto.randomBytes(24).toString("base64url");
  const csrf = crypto.randomBytes(24).toString("base64url");
  sessions.set(id, {
    csrf,
    userId: user.id,
    expires: Date.now() + 1000 * 60 * 60 * 8
  });
  return { id, csrf, cookie: `${id}.${sign(id)}` };
}

function buildSessionCookie(value, maxAge) {
  return [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${maxAge}`,
    HTTPS_ONLY ? "Secure" : ""
  ].filter(Boolean).join("; ");
}

function getSession(req) {
  const raw = parseCookies(req)[SESSION_COOKIE_NAME];
  if (!raw) return null;
  const [id, signature] = raw.split(".");
  if (!id || !signature || !safeEqualText(signature, sign(id))) return null;
  const session = sessions.get(id);
  if (!session || session.expires < Date.now()) {
    sessions.delete(id);
    return null;
  }
  session.expires = Date.now() + 1000 * 60 * 60 * 8;
  sessions.set(id, session);
  return { id, ...session };
}

const {
  readJsonFile,
  writeJsonFile,
  readArcades,
  writeArcades,
  readRouteCache,
  writeRouteCache
} = require("./storage");
function hashPassword(
  password,
  salt = crypto.randomBytes(16).toString("base64url"),
  iterations = PASSWORD_ITERATIONS
) {
  const hash = crypto.pbkdf2Sync(String(password), salt, iterations, 32, "sha256").toString("base64url");
  return { salt, hash, iterations };
}

function verifyPassword(password, user) {
  if (!user?.salt || !user?.passwordHash) return false;
  const iterations = Math.max(1, Number(user.passwordIterations || 120000));
  const next = hashPassword(password, user.salt, iterations);
  return safeEqualText(next.hash, user.passwordHash);
}

function normalizeUsername(username) {
  return String(username || "").trim().slice(0, 32);
}

function publicUser(user) {
  if (!user) return null;
  const basePointId = findBasePoint(user.basePointId)?.id || "longhe";
  return {
    id: user.id || user.userId,
    username: user.username,
    role: user.role,
    email: user.email ? maskEmail(user.email) : "",
    avatar: sanitizeAvatar(user.avatar || "/logo.png"),
    basePointId,
    protected: isMaintainerUsername(user.username),
    createdAt: user.createdAt
  };
}

const DEFAULT_BASE_POINTS = [
  { id: "longhe", name: "龙河校区", lat: 31.846709, lng: 117.249242, isDefault: true },
  { id: "qianyuan", name: "磬苑校区", lat: 31.767865, lng: 117.180065, isDefault: false }
];
const PRESERVED_CAMPUS_ARCADE_IDS = new Set(["ahu-longhe", "arcade-1783336219879"]);

function readBasePoints() {
  const points = readJsonFile(BASE_POINTS_FILE, DEFAULT_BASE_POINTS);
  return Array.isArray(points) && points.length ? points : DEFAULT_BASE_POINTS;
}

function findBasePoint(id) {
  return readBasePoints().find((point) => point.id === id) || null;
}

function defaultBasePoint() {
  const points = readBasePoints();
  return points.find((point) => point.isDefault) || points.find((point) => point.id === "longhe") || points[0];
}

function sanitizeBasePoint(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_base_point");
  const id = String(input.id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  const name = String(input.name || "").trim().slice(0, 40);
  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (!id || !name || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Error("invalid_base_point");
  }
  return { id, name, lat, lng, isDefault: Boolean(input.isDefault) };
}

function arcadeDistanceView(arcade, basePoint) {
  if (arcade.lat === null || arcade.lng === null || !Number.isFinite(Number(arcade.lat)) || !Number.isFinite(Number(arcade.lng))) {
    return { ...arcade, distanceKm: 999, distance: "待填写" };
  }
  const km = haversineKm(basePoint, arcade);
  return {
    ...arcade,
    distanceKm: Number(km.toFixed(3)),
    distance: km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`
  };
}

function isCardArcade(arcade) {
  return Boolean(arcade && arcade.kind !== "other" && String(arcade.name || "").trim());
}

function isValidMaiJVenueName(name) {
  const normalized = String(name || "").trim().toLowerCase();
  return normalized.length >= 2 && !new Set([
    "announcements", "placegames", "mai", "chu", "maimai", "chunithm", "舞萌", "中二节奏"
  ]).has(normalized);
}

function qqNumberFromEmail(email) {
  const normalized = normalizeEmail(email);
  const match = normalized.match(/^([1-9][0-9]{4,11})@qq\.com$/);
  return match ? match[1] : "";
}

function isQqRegistrationEmail(email) {
  return Boolean(qqNumberFromEmail(email));
}

function sanitizeAvatar(value) {
  const avatar = String(value || "").trim().slice(0, 500);
  if (!avatar) return "/logo.png";
  if (/^\/[a-zA-Z0-9/_\-.]+$/.test(avatar)) return avatar;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(avatar)) return avatar;
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(avatar) && avatar.length < 200000) return avatar;
  return "/logo.png";
}

function maskEmail(email) {
  const [name, domain] = String(email || "").split("@");
  if (!name || !domain) return "";
  return `${name.slice(0, 2)}***@${domain}`;
}

function readUsers() {
  const store = readJsonFile(USERS_FILE, { users: [] });
  if (!store || !Array.isArray(store.users)) return { users: [] };
  return store;
}

function isMaintainerUsername(username) {
  return String(username || "").trim().toLowerCase() === MAINTAINER_USERNAME.toLowerCase();
}

function bootstrapOwner() {
  const store = readUsers();
  const existing = store.users.find((user) => isMaintainerUsername(user.username));

  if (existing) {
    let changed = false;
    if (existing.username !== MAINTAINER_USERNAME) {
      existing.username = MAINTAINER_USERNAME;
      changed = true;
    }
    if (!existing.protected) {
      existing.protected = true;
      changed = true;
    }

    if (changed) writeJsonFile(USERS_FILE, store);
    return;
  }

  if (OWNER_BOOTSTRAP_PASSWORD.length < 12) {
    throw new Error("Owner account is missing. Set OWNER_BOOTSTRAP_PASSWORD to at least 12 characters for first startup.");
  }

  const password = hashPassword(OWNER_BOOTSTRAP_PASSWORD);
  store.users.push({
    id: crypto.randomUUID(),
    username: MAINTAINER_USERNAME,
    role: "contributor",
    protected: true,
    email: "",
    avatar: "/logo.png",
    salt: password.salt,
    passwordHash: password.hash,
    passwordIterations: password.iterations,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  writeJsonFile(USERS_FILE, store);
}

function findUser(username) {
  const name = normalizeUsername(username).toLowerCase();
  return readUsers().users.find((user) => String(user.username || "").toLowerCase() === name);
}

function resolveSession(req) {
  const session = getSession(req);
  if (!session) return null;
  const user = readUsers().users.find((entry) => entry.id === session.userId);
  if (!user) {
    sessions.delete(session.id);
    return null;
  }
  return {
    ...session,
    username: user.username,
    role: user.role,
    user
  };
}

function requireSession(req) {
  return resolveSession(req);
}

function requireAdmin(req) {
  const session = resolveSession(req);
  return ["admin", "contributor"].includes(session?.role) ? session : null;
}

function requireContributor(req) {
  const session = resolveSession(req);
  return session?.role === "contributor" ? session : null;
}

function assertCsrf(req, session) {
  return session && req.headers["x-csrf-token"] === session.csrf;
}

function appendAudit(entry) {
  const log = readJsonFile(AUDIT_FILE, []);
  log.push({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry
  });
  writeJsonFile(AUDIT_FILE, log.slice(-500));
}

function readComments() {
  const store = readJsonFile(COMMENTS_FILE, { comments: [] });
  return Array.isArray(store.comments) ? store : { comments: [] };
}

function writeComments(store) {
  writeJsonFile(COMMENTS_FILE, { comments: store.comments.slice(-1000) });
}

function readAnnouncements() {
  const value = readJsonFile(ANNOUNCEMENTS_FILE, { announcements: [] });
  return Array.isArray(value?.announcements) ? value.announcements : [];
}

function sanitizeAnnouncement(input) {
  const title = String(input?.title || "").trim().slice(0, 80);
  const content = String(input?.content || "").trim().slice(0, 2000);
  if (!title || !content) throw new Error("invalid_announcement");
  return { title, content };
}

function routeCacheKey(mode, origin, destination) {
  const rounded = (num) => Number(num).toFixed(5);
  return [
    mode,
    rounded(origin.lng),
    rounded(origin.lat),
    rounded(destination.lng),
    rounded(destination.lat)
  ].join("|");
}

function normalizeRouteOrigin(origin) {
  if (haversineKm(origin, AHU_ORIGIN) <= AHU_ORIGIN_RADIUS_KM) {
    return { ...AHU_ORIGIN, normalized: true, label: "ahu-fixed-origin" };
  }
  return { ...origin, normalized: false };
}

function normalizeIp(value) {
  const ip = String(value || "").trim();
  return ip.startsWith("::ffff:") ? ip.slice(7) : (ip || "unknown");
}

function getClientIp(req) {
  const socketIp = normalizeIp(req.socket.remoteAddress);
  if (!TRUST_PROXY) return socketIp;
  const realIp = String(req.headers["x-real-ip"] || "").trim();
  if (realIp) return normalizeIp(realIp);
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return normalizeIp(forwarded || socketIp);
}

function checkRouteLimit(ip, cooldownSeconds = ROUTE_COOLDOWN_SECONDS) {
  const now = Date.now();
  const hourMs = 1000 * 60 * 60;
  const cooldownMs = cooldownSeconds * 1000;
  const state = routeAttempts.get(ip) || { hits: [], last: 0 };
  state.hits = state.hits.filter((time) => now - time < hourMs);
  const sinceLast = now - state.last;
  if (sinceLast < cooldownMs) {
    routeAttempts.set(ip, state);
    const retryAfter = Math.ceil((cooldownMs - sinceLast) / 1000);
    return { limited: true, error: "route_rate_limited_cooldown", retryAfter, retryAt: new Date(now + retryAfter * 1000).toISOString() };
  }
  if (state.hits.length >= ROUTE_HOURLY_LIMIT) {
    routeAttempts.set(ip, state);
    const retryAfter = Math.ceil((hourMs - (now - state.hits[0])) / 1000);
    return { limited: true, error: "route_rate_limited_hour", retryAfter, retryAt: new Date(now + retryAfter * 1000).toISOString() };
  }
  state.last = now;
  state.hits.push(now);
  routeAttempts.set(ip, state);
  return { limited: false, remainingHour: Math.max(0, ROUTE_HOURLY_LIMIT - state.hits.length) };
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const request = https.get(url, { headers: { Accept: "application/json" } }, (response) => {
      const status = Number(response.statusCode || 0);
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`upstream_http_${status}`));
        return;
      }

      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > 512 * 1024) {
          settled = true;
          response.destroy();
          reject(new Error("response_too_large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        if (settled) return;
        settled = true;
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new Error("invalid_upstream_json"));
        }
      });
      response.on("error", (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      });
    });

    request.setTimeout(8000, () => request.destroy(new Error("upstream_timeout")));
    request.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

async function fetchWeather(arcade) {
  const cached = weatherCache.get(arcade.id);
  if (cached && Date.now() - cached.cachedAt < WEATHER_CACHE_TTL_MS) return { ...cached.data, cached: true };
  const cfg = runtimeConfig();
  if (!cfg.baiduWeatherAk) throw new Error("weather_not_configured");
  const params = new URLSearchParams({
    // Query the weather at the selected arcade itself, rather than using one
    // shared district for every arcade.
    location: `${arcade.lng},${arcade.lat}`,
    coordtype: cfg.baiduCoordType,
    data_type: "all",
    ak: cfg.baiduWeatherAk
  });
  const payload = await getJson(`https://api.map.baidu.com/weather/v1/?${params}`);
  if (payload.status !== 0 && payload.status !== "0") {
    console.error("Baidu weather API failed:", payload.status, payload.message || "unknown");
    throw new Error("weather_failed");
  }
  const data = {
    location: payload.result?.location || { name: arcade.district || "机厅所在地" },
    now: payload.result?.now || null,
    alerts: Array.isArray(payload.result?.alerts) ? payload.result.alerts.slice(0, 10) : [],
    forecastHours: Array.isArray(payload.result?.forecast_hours) ? payload.result.forecast_hours.slice(0, 8) : [],
    forecasts: Array.isArray(payload.result?.forecasts) ? payload.result.forecasts.slice(0, 3) : [],
    updatedAt: new Date().toISOString()
  };
  weatherCache.set(arcade.id, { cachedAt: Date.now(), data });
  return { ...data, cached: false };
}

function parseLngLat(value) {
  const [lng, lat] = String(value || "").split(",").map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return { lng, lat };
}

function haversineKm(a, b) {
  const toRad = (deg) => deg * Math.PI / 180;
  const earth = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

function compactSteps(steps) {
  return (steps || []).slice(0, 20).map((step) => ({
    instruction: String(step.instruction || step.instructions || step.action || step.name || "").replace(/<[^>]+>/g, ""),
    distance: Number(step.distance || 0)
  })).filter((step) => step.instruction);
}

function stepPathToPolyline(step) {
  const raw = String(step.path || step.polyline || "");
  return raw.split(";").filter(Boolean).map((pair) => {
    const [lng, lat] = pair.split(",").map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
  }).filter(Boolean);
}

function flattenBaiduSteps(steps) {
  return (steps || []).flatMap((step) => {
    if (Array.isArray(step)) return flattenBaiduSteps(step);
    if (Array.isArray(step.steps)) return flattenBaiduSteps(step.steps);
    if (Array.isArray(step.vehicle_info?.detail)) return flattenBaiduSteps(step.vehicle_info.detail);
    if (step.vehicle_info?.detail && typeof step.vehicle_info.detail === "object") return [step, step.vehicle_info.detail];
    return [step];
  });
}

function parseBaiduRoute(mode, payload, origin, destination) {
  const cfg = runtimeConfig();
  if (payload.status !== 0 && payload.status !== "0") {
    throw new Error(payload.message || payload.msg || "baidu_route_error");
  }
  const fallbackKm = haversineKm(origin, destination);
  const routes = payload.result?.routes || payload.result?.route || [];
  const route = Array.isArray(routes) ? routes[0] : routes;
  if (!route) throw new Error("no_route");
  const scheme = Array.isArray(route.scheme) ? route.scheme[0] : route.scheme;
  const rawSteps = flattenBaiduSteps(route.steps || scheme?.steps || []);
  const polyline = rawSteps.flatMap(stepPathToPolyline);
  return {
    provider: "baidu",
    mode,
    distance: Number(route.distance || route.total_distance || fallbackKm * 1000),
    duration: Number(route.duration || route.total_duration || 0),
    cost: route.taxi_fee || route.price || "",
    polyline,
    polylineCoordType: cfg.baiduMapAk ? "bd09ll" : cfg.baiduCoordType,
    steps: compactSteps(rawSteps)
  };
}

async function fetchBaiduRoute(mode, origin, destination) {
  const cfg = runtimeConfig();
  const originText = `${origin.lat},${origin.lng}`;
  const destinationText = `${destination.lat},${destination.lng}`;
  const routeMode = ({ walking: "walking", riding: "riding", driving: "driving", transit: "transit" })[mode] || "walking";
  const params = new URLSearchParams({
    ak: cfg.baiduRouteAk,
    origin: originText,
    destination: destinationText,
    coord_type: cfg.baiduCoordType,
    ret_coordtype: cfg.baiduMapAk ? "bd09ll" : cfg.baiduCoordType,
    steps_info: "1"
  });
  if (routeMode === "transit") params.set("city", "合肥");
  const endpoint = `https://api.map.baidu.com/directionlite/v1/${routeMode}?${params}`;
  return parseBaiduRoute(mode, await getJson(endpoint), origin, destination);
}

function sanitizeArcade(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_arcade");
  const name = String(input.name || "").trim().slice(0, 60);
  const address = String(input.address || "").trim().slice(0, 140);
  const latValue = input.lat === "" || input.lat === null || input.lat === undefined ? null : Number(input.lat);
  const lngValue = input.lng === "" || input.lng === null || input.lng === undefined ? null : Number(input.lng);
  const lat = Number.isFinite(latValue) && latValue >= -90 && latValue <= 90 ? Number(latValue.toFixed(6)) : null;
  const lng = Number.isFinite(lngValue) && lngValue >= -180 && lngValue <= 180 ? Number(lngValue.toFixed(6)) : null;
  const machines = Number(input.machines ?? 0);
  if (!name || !Number.isFinite(machines)) {
    throw new Error("invalid_arcade");
  }
  if ([name, address, input.district, input.status, input.price, input.hours].some((value) => /\?{2,}/.test(String(value || "")))) {
    throw new Error("invalid_encoding");
  }
  const image = String(input.image || "").trim();
  const validImage = !image || (
    image.length <= 2_800_000
    && (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(image)
      || /^https:\/\/[^\s]{1,2000}$/i.test(image))
  );
  if (!validImage) throw new Error("invalid_arcade_image");
  return {
    id: String(input.id || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || crypto.randomUUID(),
    name,
    kind: input.kind === "other" ? "other" : "arcade",
    district: String(input.district || "").trim().slice(0, 40),
    address,
    lat,
    lng,
    distance: String(input.distance || "").trim().slice(0, 40),
    machines: Math.max(0, Math.min(99, Math.floor(machines))),
    status: String(input.status || "pending").trim().slice(0, 24),
    price: String(input.price || "").trim().slice(0, 60),
    hours: String(input.hours || "").trim().slice(0, 60),
    tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag).trim().slice(0, 18)).filter(Boolean).slice(0, 8) : [],
    note: String(input.note || "").trim().slice(0, 240),
    image,
    updatedBy: String(input.updatedBy || "").trim().slice(0, 32),
    updatedAt: new Date().toISOString()
  };
}

function sanitizeUserInput(input) {
  const username = normalizeUsername(input.username);
  const password = String(input.password || "");
  const role = ["user", "admin", "contributor"].includes(input.role) ? input.role : "user";
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) throw new Error("invalid_username");
  if (password.length < 8 || password.length > 128) throw new Error("invalid_password");
  const email = normalizeEmail(input.email);
  return { username, password, role, email };
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase().slice(0, 120);
}

function isValidEmail(email) {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

function sanitizeComment(input) {
  const arcadeId = String(input.arcadeId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  const rating = Math.max(1, Math.min(5, Number(input.rating || 5)));
  const content = String(input.content || "").trim().replace(/\s+/g, " ").slice(0, 360);
  if (!arcadeId || content.length < 2) throw new Error("invalid_comment");
  if (/(<script|javascript:|onerror=|onload=)/i.test(content)) throw new Error("unsafe_comment");
  return { arcadeId, rating, content };
}

async function auditCommentWithAi(comment) {
  // Placeholder for a future free AI moderation API. Keep local checks active even after adding one.
  const blocked = /(代刷|广告|博彩|色情|加微信|vx)/i.test(comment.content);
  return { ok: !blocked, reason: blocked ? "local_policy" : "local_pass" };
}

function checkCommentLimit(userId) {
  const now = Date.now();
  const minuteMs = 1000 * 60;
  const state = commentAttempts.get(userId) || [];
  const hits = state.filter((time) => now - time < minuteMs);
  if (hits.length >= 5) {
    commentAttempts.set(userId, hits);
    return false;
  }
  hits.push(now);
  commentAttempts.set(userId, hits);
  return true;
}

function checkEmailCodeLimit(ip, email) {
  if (runtimeConfig().emailCodeRateLimitDisabled) return true;
  const now = Date.now();
  const key = `${ip}|${email}`;
  const hourMs = 1000 * 60 * 60;
  const state = emailCodeAttempts.get(key) || [];
  const hits = state.filter((time) => now - time < hourMs);
  if (hits.length >= 3) {
    emailCodeAttempts.set(key, hits);
    return false;
  }
  hits.push(now);
  emailCodeAttempts.set(key, hits);
  return true;
}

function emailAllowed(email) {
  const cfg = runtimeConfig();
  if (!cfg.registrationEnabled) return false;
  const allowlist = cfg.allowedRegistrationEmails.map(normalizeEmail).filter(Boolean);
  if (allowlist.length) return allowlist.includes(email);
  const domain = email.split("@")[1] || "";
  return cfg.allowedEmailDomains.map((item) => String(item).toLowerCase()).includes(domain);
}

function smtpRead(socket) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || "";
      if (/^\d{3} /.test(last)) {
        socket.off("data", onData);
        resolve(buffer);
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

async function smtpCommand(socket, command, expected) {
  if (command) socket.write(`${command}\r\n`);
  const response = await smtpRead(socket);
  if (!String(response).startsWith(String(expected))) {
    const code = String(response).match(/^(\d{3})/)?.[1] || "000";
    console.error("SMTP server rejected command", {
      expected: String(expected),
      response: String(response).trim().slice(0, 240)
    });
    if (expected === 235 && ["530", "534", "535"].includes(code)) throw new Error("smtp_auth_failed");
    if (expected === 250 && ["530", "550", "553", "554"].includes(code)) throw new Error("smtp_sender_rejected");
    throw new Error("smtp_failed");
  }
  return response;
}

function encodeMailHeader(value) {
  return `=?UTF-8?B?${Buffer.from(String(value), "utf8").toString("base64")}?=`;
}

async function sendVerificationEmail(email, code) {
  const cfg = runtimeConfig();
  if (!cfg.smtpUser || !cfg.smtpPass || !cfg.smtpFrom) throw new Error("smtp_not_configured");
  let socket = cfg.smtpSecure || cfg.smtpPort === 465
    ? tls.connect({ host: cfg.smtpHost, port: cfg.smtpPort, servername: cfg.smtpHost, rejectUnauthorized: true })
    : net.connect({ host: cfg.smtpHost, port: cfg.smtpPort });
  socket.setTimeout(10000, () => socket.destroy(new Error("smtp_timeout")));
  await new Promise((resolve, reject) => {
    socket.once(cfg.smtpSecure || cfg.smtpPort === 465 ? "secureConnect" : "connect", resolve);
    socket.once("error", reject);
  });
  await smtpCommand(socket, "", 220);
  await smtpCommand(socket, `EHLO ${SMTP_HELO}`, 250);
  if (!(cfg.smtpSecure || cfg.smtpPort === 465)) {
    await smtpCommand(socket, "STARTTLS", 220);
    socket = tls.connect({ socket, servername: cfg.smtpHost, rejectUnauthorized: true });
    socket.setTimeout(10000, () => socket.destroy(new Error("smtp_timeout")));
    await new Promise((resolve, reject) => {
      socket.once("secureConnect", resolve);
      socket.once("error", reject);
    });
    await smtpCommand(socket, `EHLO ${SMTP_HELO}`, 250);
  }
  await smtpCommand(socket, "AUTH LOGIN", 334);
  await smtpCommand(socket, Buffer.from(cfg.smtpUser).toString("base64"), 334);
  await smtpCommand(socket, Buffer.from(cfg.smtpPass).toString("base64"), 235);
  await smtpCommand(socket, `MAIL FROM:<${cfg.smtpFrom}>`, 250);
  await smtpCommand(socket, `RCPT TO:<${email}>`, 250);
  await smtpCommand(socket, "DATA", 354);
  const subject = encodeMailHeader("How to Maimai in AHU 验证码");
  const body = [
    `From: ${encodeMailHeader("AHU Maimai")} <${cfg.smtpFrom}>`,
    `To: <${email}>`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    `你的验证码是：${code}`,
    "验证码 10 分钟内有效。若不是你本人操作，请忽略这封邮件。",
    "."
  ].join("\r\n");
  await smtpCommand(socket, body, 250);
  socket.write("QUIT\r\n");
  socket.end();
}

async function issueEmailCode(req, email) {
  const ip = getClientIp(req);
  if (!checkEmailCodeLimit(ip, email)) throw new Error("email_rate_limited");
  if (!isQqRegistrationEmail(email)) throw new Error("qq_email_required");
  if (readUsers().users.some((user) => normalizeEmail(user.email) === email)) throw new Error("email_used");
  const code = String(crypto.randomInt(100000, 999999));
  const salt = crypto.randomBytes(12).toString("base64url");
  const codeHash = crypto.createHash("sha256").update(`${salt}:${code}`).digest("base64url");
  pendingEmailCodes.set(email, {
    salt,
    codeHash,
    expires: Date.now() + 1000 * 60 * 10,
    attempts: 0
  });
  await sendVerificationEmail(email, code);
}

function consumeEmailCode(email, code) {
  const record = pendingEmailCodes.get(email);
  if (!record || record.expires < Date.now()) {
    pendingEmailCodes.delete(email);
    return false;
  }
  record.attempts += 1;
  if (record.attempts > 5) {
    pendingEmailCodes.delete(email);
    return false;
  }
  const hash = crypto.createHash("sha256").update(`${record.salt}:${String(code || "").trim()}`).digest("base64url");
  const ok = safeEqualText(hash, record.codeHash);
  if (ok) pendingEmailCodes.delete(email);
  return ok;
}

function publicSettings() {
  const cfg = runtimeConfig();
  return {
    baiduMapAk: cfg.baiduMapAk,
    baiduRouteAk: cfg.baiduRouteAk ? "********" : "",
    baiduCoordType: cfg.baiduCoordType,
    registrationEnabled: cfg.registrationEnabled,
    allowedEmailDomains: cfg.allowedEmailDomains,
    allowedRegistrationEmails: cfg.allowedRegistrationEmails,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser,
    smtpFrom: cfg.smtpFrom,
    smtpConfigured: Boolean(cfg.smtpUser && cfg.smtpPass && cfg.smtpFrom),
    imapHost: cfg.imapHost,
    imapPort: cfg.imapPort,
    imapUser: cfg.imapUser,
    imapConfigured: Boolean(cfg.imapUser && cfg.imapPass)
  };
}

function sanitizeSettingsInput(input) {
  const current = readLocalConfig();
  const next = { ...current };
  if ("baiduMapAk" in input) next.baiduMapAk = String(input.baiduMapAk || "").trim().slice(0, 120);
  if ("baiduRouteAk" in input && String(input.baiduRouteAk || "").trim() !== "********") {
    next.baiduRouteAk = String(input.baiduRouteAk || "").trim().slice(0, 160);
  }
  if ("baiduCoordType" in input) {
    const type = String(input.baiduCoordType || "wgs84").toLowerCase();
    next.baiduCoordType = ["wgs84", "gcj02", "bd09ll", "bd09"].includes(type) ? type : "wgs84";
  }
  if ("registrationEnabled" in input) next.registrationEnabled = Boolean(input.registrationEnabled);
  if ("allowedEmailDomains" in input) {
    next.allowedEmailDomains = String(input.allowedEmailDomains || "")
      .split(",")
      .map((item) => item.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean)
      .slice(0, 20);
  }
  if ("allowedRegistrationEmails" in input) {
    next.allowedRegistrationEmails = String(input.allowedRegistrationEmails || "")
      .split(/[\s,]+/)
      .map(normalizeEmail)
      .filter(isValidEmail)
      .slice(0, 200);
  }
  if ("smtpHost" in input) next.smtpHost = String(input.smtpHost || "smtp.qq.com").trim().slice(0, 80);
  if ("smtpPort" in input) next.smtpPort = Math.max(1, Math.min(65535, Number(input.smtpPort || 465)));
  if ("smtpSecure" in input) next.smtpSecure = Boolean(input.smtpSecure);
  if ("smtpUser" in input) next.smtpUser = normalizeEmail(input.smtpUser);
  if ("smtpFrom" in input) next.smtpFrom = normalizeEmail(input.smtpFrom);
  if ("smtpPass" in input && String(input.smtpPass || "").trim() && String(input.smtpPass).trim() !== "********") {
    next.smtpPass = String(input.smtpPass).trim().slice(0, 160);
  }
  if ("imapHost" in input) next.imapHost = String(input.imapHost || "imap.qq.com").trim().slice(0, 80);
  if ("imapPort" in input) next.imapPort = Math.max(1, Math.min(65535, Number(input.imapPort || 993)));
  if ("imapUser" in input) next.imapUser = normalizeEmail(input.imapUser);
  if ("imapPass" in input && String(input.imapPass || "").trim() && String(input.imapPass).trim() !== "********") {
    next.imapPass = String(input.imapPass).trim().slice(0, 160);
  }
  return next;
}

function loginAttemptKey(req, username) {
  return `${getClientIp(req)}|${normalizeUsername(username).toLowerCase()}`;
}

function isLoginBlocked(key) {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket) return false;
  if (bucket.reset <= now) {
    loginAttempts.delete(key);
    return false;
  }
  return bucket.count >= 8;
}

function recordLoginFailure(key) {
  const now = Date.now();
  const bucket = loginAttempts.get(key) || { count: 0, reset: now + 10 * 60 * 1000 };
  if (bucket.reset <= now) {
    bucket.count = 0;
    bucket.reset = now + 10 * 60 * 1000;
  }
  bucket.count += 1;
  loginAttempts.set(key, bucket);
}

function clearLoginFailures(key) {
  loginAttempts.delete(key);
}

function maybeUpgradePassword(user, plainPassword) {
  const iterations = Number(user.passwordIterations || 120000);
  if (iterations >= PASSWORD_ITERATIONS) return;
  const store = readUsers();
  const stored = store.users.find((entry) => entry.id === user.id);
  if (!stored) return;
  const password = hashPassword(plainPassword);
  stored.salt = password.salt;
  stored.passwordHash = password.hash;
  stored.passwordIterations = password.iterations;
  stored.updatedAt = new Date().toISOString();
  writeJsonFile(USERS_FILE, store);
}

const { createCardService } = require("./services/cards");
const {
  cardCount,
  extractCardBreakdown,
  fetchMaiJ,
  updateMaiJ,
  withCardCache,
  getCached,
  saveCardCache,
  extractPlaceRecords,
  latestCardCacheAt,
  nextCardQueryAt
} = createCardService({ cardCache, cardQueryAttempts });

function cardCooldownError(res, error, retryAfter) {
  return json(res, 429, {
    error,
    retryAfter,
    retryAt: new Date(Date.now() + retryAfter * 1000).toISOString()
  }, { "Retry-After": String(retryAfter) });
}

async function queryAllCardData({ forceBulk = false } = {}) {
  const localArcades = readArcades().filter(isCardArcade);
  const cachedRecords = localArcades.map((item) => {
    const cached = getCached(item);
    return cached ? { name: item.name, breakdown: cached.breakdown } : null;
  });
  if (!forceBulk && localArcades.length && cachedRecords.every(Boolean)) {
    return { records: cachedRecords, cached: true };
  }

  // MaiJ 的城市批量查卡接口需要显式的 /card 后缀。
  // 返回的机厅列表位于 updatedPlaces，其中 name 是 MaiJ 的规范机厅名称。
  const bulk = await fetchMaiJ(`/city/${encodeURIComponent(MAIJ_CITY)}/card`);
  const bulkRecords = extractPlaceRecords(bulk);
  console.log("MaiJ all-card response parsed", { records: bulkRecords.length, forceBulk });
  if (bulkRecords.length) {
    bulkRecords.forEach((record) => {
      const local = localArcades.find((item) => item.name.trim().toLowerCase() === record.name.toLowerCase());
      if (record.hasCardData) saveCardCache(local || { name: record.name }, record.breakdown);
    });
    return { records: bulkRecords, cached: false };
  }
  if (forceBulk) throw new Error("card_sync_failed");

  // Compatibility fallback for MaiJ deployments that do not expose the
  // city-wide response: query only local entries missing from the shared cache.
  const records = [];
  for (const item of localArcades) {
    const cached = getCached(item);
    if (cached) {
      records.push({ name: item.name, breakdown: cached.breakdown });
      continue;
    }
    const result = await fetchMaiJ(`/place/${encodeURIComponent(MAIJ_CITY)}/${encodeURIComponent(item.name)}?queryType=common&gameName=mai&gameName=chu`);
    if (!result) continue;
    const entry = saveCardCache(item, extractCardBreakdown(result));
    records.push({ name: item.name, breakdown: entry.breakdown });
  }
  if (!records.length) throw new Error("card_query_failed");
  return { records, cached: false };
}
async function handleApi(req, res, url) {
  if (url.pathname === "/api/config" && req.method === "GET") {
    const cfg = runtimeConfig();
    return json(res, 200, {
      mapProvider: cfg.baiduMapAk ? "baidu" : "leaflet-osm",
      baiduMapAk: cfg.baiduMapAk,
      hasBaiduRoute: Boolean(cfg.baiduRouteAk),
      coordinateType: cfg.baiduCoordType,
      routeLimit: { cooldownSeconds: ROUTE_COOLDOWN_SECONDS, authenticatedCooldownSeconds: AUTH_ROUTE_COOLDOWN_SECONDS, perHour: ROUTE_HOURLY_LIMIT },
      registration: { enabled: cfg.registrationEnabled, allowedEmailDomains: cfg.allowedEmailDomains },
      home: { lat: AHU_ORIGIN.lat, lng: AHU_ORIGIN.lng }
    });
  }

  if (url.pathname === "/api/route" && req.method === "GET") {
    const rawOrigin = parseLngLat(url.searchParams.get("origin")) || AHU_ORIGIN;
    const origin = normalizeRouteOrigin(rawOrigin);
    const destination = parseLngLat(url.searchParams.get("destination"));
    const mode = ["walking", "riding", "driving", "transit"].includes(url.searchParams.get("mode")) ? url.searchParams.get("mode") : "walking";
    if (!destination) return json(res, 400, { error: "bad_destination" });
    const session = getSession(req);
    const ip = getClientIp(req);
    const limit = checkRouteLimit(ip, session ? AUTH_ROUTE_COOLDOWN_SECONDS : ROUTE_COOLDOWN_SECONDS);
    if (limit.limited) {
      return json(res, 429, { error: limit.error, retryAfter: limit.retryAfter, retryAt: limit.retryAt }, { "Retry-After": String(limit.retryAfter) });
    }
    const cache = readRouteCache();
    const cacheKey = origin.normalized ? routeCacheKey(mode, AHU_ORIGIN, destination) : "";
    if (cacheKey && cache[cacheKey]) {
      return json(res, 200, { ...cache[cacheKey], cached: true, originNormalized: true, remainingHour: limit.remainingHour });
    }
    if (!runtimeConfig().baiduRouteAk) {
      const distance = haversineKm(origin, destination) * 1000;
      const estimated = {
        provider: "estimate",
        mode,
        distance,
        duration: Math.round(distance / ({ walking: 1.25, riding: 4.2, driving: 8, transit: 5 }[mode] || 1.25)),
        cost: "",
        polyline: [[origin.lat, origin.lng], [destination.lat, destination.lng]],
        steps: [{ instruction: "配置 BAIDU_ROUTE_AK 后可启用实时路线规划。", distance }],
        cached: false,
        originNormalized: Boolean(origin.normalized),
        remainingHour: limit.remainingHour
      };
      if (cacheKey) {
        cache[cacheKey] = { ...estimated, storedAt: new Date().toISOString() };
        writeRouteCache(cache);
      }
      return json(res, 200, estimated);
    }
    try {
      const route = {
        ...(await fetchBaiduRoute(mode, origin, destination)),
        cached: false,
        originNormalized: Boolean(origin.normalized),
        remainingHour: limit.remainingHour
      };
      if (cacheKey) {
        cache[cacheKey] = { ...route, storedAt: new Date().toISOString() };
        writeRouteCache(cache);
      }
      return json(res, 200, route);
    } catch (error) {
      console.error("Baidu route request failed:", error.message);
      return json(res, 502, { error: "route_failed" });
    }
  }

  if (url.pathname === "/api/base-points" && req.method === "GET") {
    return json(res, 200, readBasePoints().map(({ id, name, lat, lng, isDefault }) => ({ id, name, lat, lng, isDefault })));
  }

  if (url.pathname === "/api/base-points" && req.method === "PUT") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, []);
    if (!Array.isArray(body) || !body.length) return json(res, 400, { error: "invalid_base_point" });
    try {
      const next = body.map(sanitizeBasePoint);
      const ids = new Set();
      next.forEach((point) => {
        if (ids.has(point.id)) throw new Error("duplicate_base_point_id");
        ids.add(point.id);
      });
      if (!ids.has("longhe")) throw new Error("longhe_base_point_required");
      const defaults = next.filter((point) => point.isDefault);
      if (defaults.length !== 1) throw new Error("one_default_base_point_required");
      const old = readBasePoints();
      writeJsonFile(BASE_POINTS_FILE, next);
      const validIds = new Set(next.map((point) => point.id));
      const users = readUsers();
      let usersChanged = false;
      users.users.forEach((user) => {
        if (!validIds.has(user.basePointId)) {
          user.basePointId = "longhe";
          usersChanged = true;
        }
      });
      if (usersChanged) writeJsonFile(USERS_FILE, users);
      appendAudit({ actor: session.username, action: "save_base_points", beforeCount: old.length, afterCount: next.length });
      return json(res, 200, next);
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_base_point" });
    }
  }

  if (url.pathname === "/api/arcades" && req.method === "GET") {
    const session = requireSession(req);
    const basePoint = findBasePoint(session?.user?.basePointId || "longhe") || defaultBasePoint();
    return json(res, 200, withCardCache(readArcades().map((arcade) => arcadeDistanceView(arcade, basePoint))));
  }

  if (url.pathname === "/api/weather" && req.method === "GET") {
    const arcadeId = String(url.searchParams.get("arcadeId") || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    const arcade = readArcades().find((item) => item.id === arcadeId);
    if (!arcade) return json(res, 404, { error: "arcade_not_found" });
    try {
      return json(res, 200, await fetchWeather(arcade));
    } catch (error) {
      console.error("Weather request failed:", error.message);
      return json(res, 502, { error: error.message || "weather_failed" });
    }
  }

  if (url.pathname === "/api/announcements/active" && req.method === "GET") {
    const announcement = readAnnouncements()[0] || null;
    return json(res, 200, { announcement });
  }

  if (url.pathname === "/api/announcements/history" && req.method === "GET") {
    return json(res, 200, { announcements: readAnnouncements().slice(0, 50) });
  }

  if (url.pathname === "/api/announcements" && req.method === "GET") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    return json(res, 200, { announcements: readAnnouncements() });
  }

  if (url.pathname === "/api/announcements" && req.method === "POST") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    let input;
    try {
      input = sanitizeAnnouncement(await readJsonBody(req, {}));
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_announcement" });
    }
    const announcement = {
      id: crypto.randomUUID(),
      ...input,
      createdBy: session.username,
      createdAt: new Date().toISOString()
    };
    writeJsonFile(ANNOUNCEMENTS_FILE, { announcements: [announcement, ...readAnnouncements()].slice(0, 100) });
    appendAudit({ actor: session.username, action: "publish_announcement", targetId: announcement.id, targetName: announcement.title });
    return json(res, 201, announcement);
  }

  if (url.pathname === "/api/arcades/cards" && req.method === "GET") {
    return json(res, 200, { arcades: withCardCache(readArcades()), cachedAt: latestCardCacheAt() });
  }

  if (url.pathname === "/api/arcades/card-ranking" && req.method === "GET") {
    return json(res, 200, { ranking: withCardCache(readArcades()).filter((item) => Number(item.machines || 0) > 0).sort((a, b) => cardCount(b) - cardCount(a)), cachedAt: latestCardCacheAt() });
  }

  if (url.pathname === "/api/arcades/cards/query" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const last = allCardQueryAttempts.get(session.userId) || 0;
    if (Date.now() - last < CARD_QUERY_COOLDOWN_MS) {
      const retryAfter = Math.ceil((CARD_QUERY_COOLDOWN_MS - (Date.now() - last)) / 1000);
      return cardCooldownError(res, "all_card_query_cooldown", retryAfter);
    }
    try {
      const result = await queryAllCardData();
      allCardQueryAttempts.set(session.userId, Date.now());
      return json(res, 200, {
        arcades: withCardCache(readArcades()),
        cached: result.cached,
        cachedAt: latestCardCacheAt(),
        nextQueryAt: new Date(Date.now() + CARD_QUERY_COOLDOWN_MS).toISOString()
      });
    } catch (error) {
      console.error("MaiJ all-card query failed:", error.message);
      return json(res, 502, { error: error.message || "card_query_failed" });
    }
  }

  if (url.pathname === "/api/arcades/sync-names" && req.method === "POST") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    try {
      const result = await queryAllCardData({ forceBulk: true });
      const existing = readArcades();
      const preserved = existing.filter((item) => PRESERVED_CAMPUS_ARCADE_IDS.has(item.id));
      const names = new Set(preserved.map((item) => String(item.name || "").trim().toLowerCase()));
      const arcades = [...preserved];
      let syncedCount = 0;
      result.records.forEach((record) => {
        const name = String(record.name || "").trim();
        if (!isValidMaiJVenueName(name) || names.has(name.toLowerCase())) return;
        arcades.push({
          id: `arcade-${Date.now()}-${syncedCount}`,
          name,
          kind: "arcade",
          district: "",
          address: "",
          lat: null,
          lng: null,
          distance: "待填写",
          machines: 0,
          status: "待填写",
          price: "",
          hours: "",
          tags: [],
          note: "",
          image: "",
          updatedBy: session.username,
          updatedAt: new Date().toISOString()
        });
        names.add(name.toLowerCase());
        syncedCount += 1;
      });
      const removedCount = Math.max(0, existing.length - preserved.length - syncedCount);
      writeArcades(arcades);
      appendAudit({ actor: session.username, action: "sync_arcade_names", syncedCount, removedCount, cached: result.cached });
      return json(res, 200, { arcades, syncedCount, removedCount, cached: result.cached });
    } catch (error) {
      console.error("MaiJ arcade-name sync failed:", error.message);
      return json(res, 502, { error: error.message || "card_query_failed" });
    }
  }

  const cardMatch = url.pathname.match(/^\/api\/arcades\/([^/]+)\/card$/);
  if (cardMatch && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const item = readArcades().find((entry) => entry.id === decodeURIComponent(cardMatch[1]));
    if (!item) return json(res, 404, { error: "arcade_not_found" });
    if (!isCardArcade(item)) return json(res, 400, { error: "arcade_card_not_supported" });
    const last = cardQueryAttempts.get(session.userId) || 0;
    if (Date.now() - last < CARD_SINGLE_QUERY_COOLDOWN_MS) {
      const retryAfter = Math.ceil((CARD_SINGLE_QUERY_COOLDOWN_MS - (Date.now() - last)) / 1000);
      return cardCooldownError(res, "card_query_cooldown", retryAfter);
    }
    const cached = getCached(item);
    if (cached) {
      cardQueryAttempts.set(session.userId, Date.now());
      return json(res, 200, { ...cached, cached: true, nextQueryAt: nextCardQueryAt(session.userId, CARD_SINGLE_QUERY_COOLDOWN_MS) });
    }
    const result = await fetchMaiJ(`/place/${encodeURIComponent(MAIJ_CITY)}/${encodeURIComponent(item.name)}?queryType=common&gameName=mai&gameName=chu`);
    if (!result) return json(res, 502, { error: "card_query_failed" });
    const entry = saveCardCache(item, extractCardBreakdown(result));
    cardQueryAttempts.set(session.userId, Date.now());
    return json(res, 200, { ...entry, cached: false, nextQueryAt: nextCardQueryAt(session.userId, CARD_SINGLE_QUERY_COOLDOWN_MS) });
  }

  if (cardMatch && req.method === "PUT") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });

    const item = readArcades().find((entry) => entry.id === decodeURIComponent(cardMatch[1]));
    if (!item) return json(res, 404, { error: "arcade_not_found" });
    if (!isCardArcade(item)) return json(res, 400, { error: "arcade_card_not_supported" });

    let body;
    try {
      body = await readJsonBody(req, {});
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_json" });
    }

    const type = ["total", "mai", "chu"].includes(body.type) ? body.type : "";
    const count = Number(body.count);
    if (!type || !Number.isSafeInteger(count) || count < 0 || count > 999) {
      return json(res, 400, { error: "invalid_card_update" });
    }

    const uploaderId = Number(session.user?.qqId || qqNumberFromEmail(session.user?.email));
    const uploaderGroupId = Number(MAIJ_GROUP_ID);
    if (!Number.isSafeInteger(uploaderId) || uploaderId <= 0) {
      return json(res, 400, { error: "qq_id_not_configured" });
    }
    if (!Number.isSafeInteger(uploaderGroupId) || uploaderGroupId <= 0) {
      return json(res, 503, { error: "maij_group_id_not_configured" });
    }

    const updatePayload = {
      uploaderId,
      uploaderGroupId,
      ...(type === "total"
        ? { updateExpression: `=${count}` }
        : { gameUpdateMap: { [type]: { updateExpression: `=${count}` } } })
    };
    const result = await updateMaiJ(
      `/place/${encodeURIComponent(MAIJ_CITY)}/${encodeURIComponent(item.name)}`,
      updatePayload
    );
    if (!result) return json(res, 502, { error: "card_update_failed" });

    const breakdown = extractCardBreakdown(result);
    const entry = saveCardCache(item, breakdown);
    return json(res, 200, { ...entry, updated: true, updateType: type });
  }

  if (url.pathname === "/api/comments" && req.method === "GET") {
    const arcadeId = String(url.searchParams.get("arcadeId") || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    if (!arcadeId) return json(res, 400, { error: "bad_arcade" });
    const comments = readComments().comments
      .filter((comment) => comment.arcadeId === arcadeId && comment.status === "approved")
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 50)
      .map((comment) => ({
        id: comment.id,
        arcadeId: comment.arcadeId,
        author: comment.author,
        rating: comment.rating,
        content: comment.content,
        createdAt: comment.createdAt
      }));
    return json(res, 200, comments);
  }

  if (url.pathname === "/api/comments" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    if (!checkCommentLimit(session.userId)) return json(res, 429, { error: "comment_rate_limited" });
    let input;
    try {
      input = sanitizeComment(await readJsonBody(req, {}));
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_comment" });
    }
    if (!readArcades().some((item) => item.id === input.arcadeId)) return json(res, 404, { error: "arcade_not_found" });
    const review = await auditCommentWithAi(input);
    if (!review.ok) return json(res, 400, { error: "comment_rejected", reason: review.reason });
    const store = readComments();
    const comment = {
      id: crypto.randomUUID(),
      arcadeId: input.arcadeId,
      author: session.username,
      authorId: session.userId,
      rating: input.rating,
      content: input.content,
      status: "approved",
      moderation: review,
      createdAt: new Date().toISOString()
    };
    store.comments.push(comment);
    writeComments(store);
    return json(res, 201, {
      id: comment.id,
      arcadeId: comment.arcadeId,
      author: comment.author,
      rating: comment.rating,
      content: comment.content,
      createdAt: comment.createdAt
    });
  }

  if (url.pathname === "/api/register-code" && req.method === "POST") {
    const body = await readJsonBody(req, {});
    const email = normalizeEmail(body.email);
    if (!isQqRegistrationEmail(email)) return json(res, 400, { error: "qq_email_required" });
    try {
      await issueEmailCode(req, email);
      appendAudit({ actor: "system", action: "send_register_code", targetName: maskEmail(email) });
      return json(res, 200, { ok: true });
    } catch (error) {
      console.error("Verification email failed:", error.message);
      return json(res, 400, { error: error.message || "register_code_failed" });
    }
  }

  if (url.pathname === "/api/register" && req.method === "POST") {
    const body = await readJsonBody(req, {});
    const username = normalizeUsername(body.username);
    const password = String(body.password || "");
    const email = normalizeEmail(body.email);
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) return json(res, 400, { error: "invalid_username" });
    if (password.length < 8 || password.length > 128) return json(res, 400, { error: "invalid_password" });
    const qqId = qqNumberFromEmail(email);
    if (!isQqRegistrationEmail(email)) return json(res, 400, { error: "qq_email_required" });
    if (!consumeEmailCode(email, body.code)) return json(res, 400, { error: "bad_email_code" });
    if (isMaintainerUsername(username)) return json(res, 409, { error: "reserved_username" });
    const store = readUsers();
    if (store.users.some((user) => String(user.username || "").toLowerCase() === username.toLowerCase())) {
      return json(res, 409, { error: "user_exists" });
    }
    if (store.users.some((user) => normalizeEmail(user.email) === email)) return json(res, 409, { error: "email_used" });
    const hashed = hashPassword(password);
    const user = {
      id: crypto.randomUUID(),
      username,
      role: "user",
      email,
      qqId,
      emailVerifiedAt: new Date().toISOString(),
      basePointId: "longhe",
      salt: hashed.salt,
      passwordHash: hashed.hash,
      passwordIterations: hashed.iterations,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.users.push(user);
    writeJsonFile(USERS_FILE, store);
    appendAudit({ actor: username, action: "register_user", targetId: user.id, targetName: maskEmail(email) });
    const session = createSession(user);
    return json(res, 201, { ok: true, csrf: session.csrf, user: publicUser(user) }, {
      "Set-Cookie": buildSessionCookie(session.cookie, 28800)
    });
  }

  if (url.pathname === "/api/login" && req.method === "POST") {
    const body = await readJsonBody(req, {});
    const username = normalizeUsername(body.username);
    const key = loginAttemptKey(req, username);
    if (isLoginBlocked(key)) {
      return json(res, 429, { error: "too_many_attempts" }, { "Retry-After": "600" });
    }

    const user = findUser(username);
    const plainPassword = String(body.password || "");
    if (!user || !verifyPassword(plainPassword, user)) {
      recordLoginFailure(key);
      return json(res, 401, { error: "bad_credentials" });
    }

    clearLoginFailures(key);
    maybeUpgradePassword(user, plainPassword);
    const freshUser = findUser(username) || user;
    const session = createSession(freshUser);
    return json(res, 200, { ok: true, csrf: session.csrf, user: publicUser(freshUser) }, {
      "Set-Cookie": buildSessionCookie(session.cookie, 28800)
    });
  }

  if (url.pathname === "/api/session" && req.method === "GET") {
    const session = resolveSession(req);
    return json(res, session ? 200 : 401, session ? { ok: true, csrf: session.csrf, user: publicUser(session.user) } : { error: "not_logged_in" });
  }

  if (url.pathname === "/api/me" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "not_logged_in" });
    return json(res, 200, publicUser(session.user));
  }

  if (url.pathname === "/api/me" && req.method === "PUT") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "not_logged_in" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, {});
    const store = readUsers();
    const user = store.users.find((entry) => entry.id === session.userId);
    if (!user) return json(res, 404, { error: "user_not_found" });
    user.avatar = sanitizeAvatar(body.avatar);
    if (body.basePointId !== undefined) {
      const basePoint = findBasePoint(String(body.basePointId));
      if (!basePoint) return json(res, 400, { error: "invalid_base_point" });
      user.basePointId = basePoint.id;
    }
    user.updatedAt = new Date().toISOString();
    writeJsonFile(USERS_FILE, store);
    return json(res, 200, publicUser(user));
  }

  if (url.pathname === "/api/me/comments" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "not_logged_in" });
    const arcades = readArcades();
    const comments = readComments().comments
      .filter((comment) => comment.authorId === session.userId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100)
      .map((comment) => {
        const arcade = arcades.find((item) => item.id === comment.arcadeId);
        return {
          id: comment.id,
          arcadeId: comment.arcadeId,
          arcadeName: arcade?.name || comment.arcadeId,
          rating: comment.rating,
          content: comment.content,
          status: comment.status,
          createdAt: comment.createdAt
        };
      });
    return json(res, 200, comments);
  }

  if (url.pathname === "/api/users" && req.method === "GET") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    return json(res, 200, readUsers().users.map(publicUser));
  }

  if (url.pathname === "/api/users" && req.method === "POST") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    let input;
    try {
      input = sanitizeUserInput(await readJsonBody(req, {}));
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_user" });
    }
    if (input.role === "contributor" && session.role !== "contributor") return json(res, 403, { error: "contributor_required" });
    const store = readUsers();
    if (isMaintainerUsername(input.username)) return json(res, 409, { error: "reserved_username" });
    if (store.users.some((user) => String(user.username || "").toLowerCase() === input.username.toLowerCase())) {
      return json(res, 409, { error: "user_exists" });
    }
    if (input.email && (!isValidEmail(input.email) || store.users.some((user) => normalizeEmail(user.email) === input.email))) {
      return json(res, 400, { error: "bad_or_used_email" });
    }
    const password = hashPassword(input.password);
    const user = {
      id: crypto.randomUUID(),
      username: input.username,
      role: input.role,
      email: input.email || "",
      qqId: input.email ? qqNumberFromEmail(input.email) : "",
      emailVerifiedAt: input.email ? new Date().toISOString() : "",
      basePointId: "longhe",
      salt: password.salt,
      passwordHash: password.hash,
      passwordIterations: password.iterations,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.users.push(user);
    writeJsonFile(USERS_FILE, store);
    appendAudit({ actor: session.username, action: "create_user", targetId: user.id, targetName: user.username, role: user.role });
    return json(res, 201, publicUser(user));
  }

  if (url.pathname.startsWith("/api/users/") && req.method === "DELETE") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const id = decodeURIComponent(url.pathname.slice("/api/users/".length));
    const store = readUsers();
    const user = store.users.find((entry) => entry.id === id);
    if (!user) return json(res, 404, { error: "user_not_found" });
    if (isMaintainerUsername(user.username)) return json(res, 403, { error: "protected_maintainer" });
    if (user.id === session.userId) return json(res, 400, { error: "cannot_delete_self" });
    if (user.role === "contributor" && session.role !== "contributor") {
      return json(res, 403, { error: "contributor_required" });
    }
    store.users = store.users.filter((entry) => entry.id !== id);
    writeJsonFile(USERS_FILE, store);
    appendAudit({ actor: session.username, action: "delete_user", targetId: user.id, targetName: user.username });
    return json(res, 200, { ok: true });
  }

  if (url.pathname === "/api/settings" && req.method === "GET") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    return json(res, 200, publicSettings());
  }

  if (url.pathname === "/api/settings" && req.method === "PUT") {
    const session = requireContributor(req);
    if (!session) return json(res, 403, { error: "contributor_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, {});
    const next = sanitizeSettingsInput(body);
    writeJsonFile(LOCAL_CONFIG_FILE, next);
    appendAudit({ actor: session.username, action: "update_settings", fields: Object.keys(body).slice(0, 40) });
    return json(res, 200, publicSettings());
  }

  if (url.pathname === "/api/logout" && req.method === "POST") {
    const session = getSession(req);
    if (session) sessions.delete(session.id);
    return json(res, 200, { ok: true }, {
      "Set-Cookie": buildSessionCookie("", 0)
    });
  }

  if (url.pathname === "/api/arcades" && req.method === "PUT") {
    const session = requireAdmin(req);
    if (!session) return json(res, 403, { error: "admin_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, []);
    if (!Array.isArray(body)) return json(res, 400, { error: "invalid_json_shape" });
    const before = readArcades();
    let next;
    try {
      next = body.map((item) => ({ ...sanitizeArcade(item), updatedBy: session.username }));
      const ids = new Set();
      for (const item of next) {
        if (ids.has(item.id)) throw new Error("duplicate_arcade_id");
        ids.add(item.id);
      }
    } catch (error) {
      return json(res, 400, { error: error.message || "invalid_arcade" });
    }
    writeArcades(next);
    appendAudit({
      actor: session.username,
      action: "save_arcades",
      beforeCount: before.length,
      afterCount: next.length,
      changedIds: next.filter((item) => {
        const old = before.find((entry) => entry.id === item.id);
        return !old || JSON.stringify(old) !== JSON.stringify(item);
      }).map((item) => item.id).slice(0, 80)
    });
    return json(res, 200, next);
  }

  return json(res, 404, { error: "not_found" });
}

function serveStatic(req, res, url) {
  const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const resolved = path.resolve(PUBLIC_DIR, `.${pathname}`);
  const relative = path.relative(PUBLIC_DIR, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return send(res, 403, "Forbidden", { "Content-Type": "text/plain; charset=utf-8" });
  }
  fs.readFile(resolved, (err, data) => {
    if (err) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    const ext = path.extname(resolved);
    const cacheControl = [".html", ".js", ".css"].includes(ext)
      ? "no-cache"
      : "public, max-age=86400";
    return send(res, 200, data, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": cacheControl
    });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (error) {
    const status = Number(error.statusCode || 500);
    const message = status === 400
      ? "invalid_json"
      : status === 413
        ? "payload_too_large"
        : "server_error";
    if (status >= 500) console.error(error);
    return json(res, status, { error: message });
  }
});

bootstrapOwner();

server.listen(PORT, HOST, () => {
  console.log(`How to Maimai in AHU running at http://${HOST}:${PORT}`);
  console.log(`Local preview: http://127.0.0.1:${PORT}`);
  console.log(`Storage: ${config.STORAGE_DRIVER}; sessions: ${config.SESSION_DRIVER}`);
  if (!IS_PRODUCTION && !process.env.SESSION_SECRET) {
    console.log("Using an ephemeral development SESSION_SECRET.");
  }
});
