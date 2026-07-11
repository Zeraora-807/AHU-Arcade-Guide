// MaiJ 功能 HTTP 路由层：人数增减/查询/排行、公告、趋势、地铁。
// 夹在 server.js 与 maij-client.js 之间，负责鉴权、5分钟缓存、频率限制、响应封装。
// 收藏与统计接口也挂在此处（复用同一 ctx 注入）。

const fs = require("fs");
const path = require("path");
const { MaijClient, parseExpression } = require("./maij-client");

const FAVORITES_FILE = path.join(__dirname, "..", "data", "favorites.json");
const SUBWAY_DIR = path.join(__dirname, "..", "data", "subway");

// 人数缓存：placeName → { data, updatedAt, updatedBy }
// 5 分钟窗口内同一机厅只接受一次更新，后续返回缓存值。
const COUNT_CACHE_TTL_MS = 5 * 60 * 1000;
const countCache = new Map();

// 人数更新频率限制：同一用户每分钟最多 5 次
const updateAttempts = new Map();

function getClient(token) {
  return new MaijClient(token);
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  const content = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
  fs.writeFileSync(temp, `${content}\n`, "utf8");
  fs.renameSync(temp, file);
}

function readFavorites() {
  const store = readJsonFile(FAVORITES_FILE, { favorites: [] });
  return Array.isArray(store.favorites) ? store : { favorites: [] };
}

function writeFavorites(store) {
  writeJsonFile(FAVORITES_FILE, { favorites: store.favorites.slice(-2000) });
}

function checkUpdateLimit(userId) {
  const now = Date.now();
  const minuteMs = 60 * 1000;
  const hits = (updateAttempts.get(userId) || []).filter((t) => now - t < minuteMs);
  if (hits.length >= 5) {
    updateAttempts.set(userId, hits);
    return false;
  }
  hits.push(now);
  updateAttempts.set(userId, hits);
  return true;
}

// 地铁数据：优先读 data/subway/line*.json，缺失则空
let subwayCache = null;
function readSubway() {
  if (subwayCache) return subwayCache;
  subwayCache = [];
  try {
    const files = fs.readdirSync(SUBWAY_DIR).filter((f) => /^line\d+\.json$/i.test(f));
    for (const file of files) {
      try {
        const line = JSON.parse(fs.readFileSync(path.join(SUBWAY_DIR, file), "utf8"));
        if (line && line.line_name) subwayCache.push(line);
      } catch {
        // 跳过损坏的单个文件
      }
    }
  } catch {
    // 目录不存在
  }
  return subwayCache;
}

// 5分钟缓存判定：返回是否可更新 + 剩余秒
function countCacheStatus(placeName) {
  const entry = countCache.get(placeName);
  if (!entry) return { canUpdate: true, remaining: 0, cached: null };
  const elapsed = Date.now() - entry.updatedAt;
  if (elapsed >= COUNT_CACHE_TTL_MS) return { canUpdate: true, remaining: 0, cached: entry };
  const remaining = Math.ceil((COUNT_CACHE_TTL_MS - elapsed) / 1000);
  return { canUpdate: false, remaining, cached: entry };
}

// 主路由处理
async function handle(req, res, url, ctx) {
  const { json, requireSession, assertCsrf, readJsonBody, runtimeConfig, appendAudit, readArcades } = ctx;
  const token = runtimeConfig().maijToken || "";
  const client = getClient(token);

  const pathname = url.pathname;

  // —— 人数：查询单机厅（需登录，保护 API）——
  if (pathname === "/api/maij/place" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const placeName = String(url.searchParams.get("name") || "").trim();
    if (!placeName) return json(res, 400, { error: "bad_place" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });
    try {
      const place = await client.getPlace(placeName);
      return json(res, 200, { place, cached: false });
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 人数：更新（需登录 + CSRF + 5分钟缓存 + 频率限制）——
  if (pathname === "/api/maij/place/count" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    if (!checkUpdateLimit(session.userId)) return json(res, 429, { error: "update_rate_limited" });
    const body = await readJsonBody(req, {});
    const placeName = String(body.name || "").trim();
    const parsed = parseExpression(body.expression || body.expr || "");
    if (!placeName || !parsed) return json(res, 400, { error: "bad_request" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });

    // 5分钟缓存：该机厅近期已被更新过 → 返回缓存值
    const status = countCacheStatus(placeName);
    if (!status.canUpdate) {
      return json(res, 200, {
        place: status.cached.data,
        cached: true,
        remaining: status.remaining,
        message: `该机厅 ${status.remaining} 秒内已被更新，返回缓存人数`
      });
    }

    try {
      const place = await client.updateCount(placeName, parsed.expr, session.userId, session.username);
      countCache.set(placeName, { data: place, updatedAt: Date.now(), updatedBy: session.username });
      appendAudit({ actor: session.username, action: "maij_update_count", targetName: placeName, expr: parsed.expr });
      return json(res, 200, { place, cached: false });
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 全市排行（需登录）——
  if (pathname === "/api/maij/city" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });
    try {
      const card = await client.getCityCard();
      return json(res, 200, card);
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 趋势统计（需登录）——
  if (pathname === "/api/maij/stats" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const placeName = String(url.searchParams.get("name") || "").trim();
    if (!placeName) return json(res, 400, { error: "bad_place" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });
    try {
      const stats = await client.getStats(placeName);
      return json(res, 200, stats);
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 公告：发布（需登录 + CSRF）——
  if (pathname === "/api/maij/announcement" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, {});
    const placeName = String(body.name || "").trim();
    const content = String(body.content || "").trim().slice(0, 200);
    if (!placeName || !content) return json(res, 400, { error: "bad_request" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });
    try {
      const result = await client.addAnnouncement(placeName, content, session.userId, session.username);
      appendAudit({ actor: session.username, action: "maij_add_announcement", targetName: placeName });
      return json(res, 200, result);
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 公告：续期（需登录 + CSRF）——
  if (pathname === "/api/maij/announcement/renew" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, {});
    const placeName = String(body.name || "").trim();
    const announcementId = body.announcementId;
    if (!placeName || announcementId == null) return json(res, 400, { error: "bad_request" });
    if (!client.ready()) return json(res, 503, { error: "maij_not_configured" });
    try {
      const result = await client.renewAnnouncement(placeName, announcementId);
      appendAudit({ actor: session.username, action: "maij_renew_announcement", targetName: placeName });
      return json(res, 200, result);
    } catch (error) {
      return json(res, 502, { error: "maij_request_failed", detail: error.message });
    }
  }

  // —— 地铁沿线机厅（公开，机厅名匹配本地 arcades）——
  if (pathname === "/api/maij/subway" && req.method === "GET") {
    const lineQuery = String(url.searchParams.get("line") || "").trim();
    if (!lineQuery) return json(res, 400, { error: "bad_line" });
    const lines = readSubway();
    const matched = lines.find((line) => {
      const name = String(line.line_name || "");
      return name === lineQuery || name === `${lineQuery}号线` || name.replace("号线", "") === lineQuery.replace("号线", "");
    });
    if (!matched) return json(res, 404, { error: "line_not_found" });
    const arcades = readArcades();
    // 用本地机厅名匹配站点 places
    const stations = (matched.stations || []).map((station) => {
      const places = (station.places || [])
        .map((p) => {
          const name = String(p.name || "");
          const exact = arcades.find((a) => a.name === name);
          const fuzzy = !exact && arcades.find((a) => a.name.includes(name) || name.includes(a.name));
          return exact || fuzzy || null;
        })
        .filter(Boolean)
        .map((a) => ({ id: a.id, name: a.name, lat: a.lat, lng: a.lng, distance: a.distance || "" }));
      return {
        name: station.name,
        nameEn: station.name_en || "",
        interchange: station.interchange || [],
        places
      };
    });
    return json(res, 200, { lineName: matched.line_name, stations });
  }

  // —— 收藏：列表（需登录）——
  if (pathname === "/api/favorites" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const store = readFavorites();
    const list = store.favorites.filter((f) => f.userId === session.userId);
    const arcades = readArcades();
    return json(res, 200, list.map((f) => {
      const arcade = arcades.find((a) => a.id === f.arcadeId);
      return {
        arcadeId: f.arcadeId,
        arcadeName: arcade?.name || f.arcadeId,
        createdAt: f.createdAt
      };
    }));
  }

  // —— 收藏：添加（需登录 + CSRF）——
  if (pathname === "/api/favorites" && req.method === "POST") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const body = await readJsonBody(req, {});
    const arcadeId = String(body.arcadeId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    if (!arcadeId) return json(res, 400, { error: "bad_arcade" });
    if (!readArcades().some((a) => a.id === arcadeId)) return json(res, 404, { error: "arcade_not_found" });
    const store = readFavorites();
    if (!store.favorites.some((f) => f.userId === session.userId && f.arcadeId === arcadeId)) {
      store.favorites.push({
        userId: session.userId,
        arcadeId,
        createdAt: new Date().toISOString()
      });
      writeFavorites(store);
    }
    return json(res, 200, { ok: true });
  }

  // —— 收藏：删除（需登录 + CSRF）——
  if (pathname === "/api/favorites" && req.method === "DELETE") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    if (!assertCsrf(req, session)) return json(res, 403, { error: "bad_csrf" });
    const arcadeId = String(url.searchParams.get("arcadeId") || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    if (!arcadeId) return json(res, 400, { error: "bad_arcade" });
    const store = readFavorites();
    store.favorites = store.favorites.filter((f) => !(f.userId === session.userId && f.arcadeId === arcadeId));
    writeFavorites(store);
    return json(res, 200, { ok: true });
  }

  // —— 用户统计（需登录）——
  if (pathname === "/api/me/stats" && req.method === "GET") {
    const session = requireSession(req);
    if (!session) return json(res, 401, { error: "login_required" });
    const favorites = readFavorites().favorites.filter((f) => f.userId === session.userId).length;
    const comments = ctx.readComments().comments.filter((c) => c.authorId === session.userId).length;
    const createdAt = session.user?.createdAt || "";
    const days = createdAt ? Math.max(0, Math.floor((Date.now() - Date.parse(createdAt)) / 86400000)) : 0;
    return json(res, 200, {
      favorites,
      comments,
      memberDays: days,
      username: session.username,
      role: session.role
    });
  }

  return json(res, 404, { error: "not_found" });
}

module.exports = { handle };
