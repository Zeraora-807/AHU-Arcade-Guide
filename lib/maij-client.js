// MaiJ 查卡器 API 通信层 + 人数表达式解析
// 仅负责与外部 MaiJ API 通信，不涉及 HTTP 路由 / 鉴权。

const https = require("https");

const MAIJ_BASE = "https://api.argonariod.tech/maij";
const MAIJ_CITY = "安徽省合肥市";
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 512 * 1024;

// 把机厅名做 URL 编码，MaiJ 路径里直接拼。
function encodePlace(name) {
  return encodeURIComponent(String(name || "").trim());
}

// 解析人数表达式：+2 / -1 / =5 / ++ / -- / 3卡 → { op, value }
// op: "add" | "set"；value: number
function parseExpression(input) {
  const raw = String(input || "").replace(/\s/g, "");
  if (!raw) return null;

  // ++ / --
  if (raw === "++") return { op: "add", value: 1, expr: "+1" };
  if (raw === "--") return { op: "add", value: -1, expr: "-1" };

  // 全角转半角
  const normalized = raw
    .replace(/[＋]/g, "+")
    .replace(/[－—‐]/g, "-")
    .replace(/[＝]/g, "=")
    .replace(/卡$/, "");

  const match = normalized.match(/^([+=-]?)(\d+)$/);
  if (!match) return null;

  const sign = match[1];
  const value = Number(match[2]);
  if (!Number.isFinite(value) || value < 0) return null;

  if (sign === "=" || sign === "") return { op: "set", value, expr: `=${value}` };
  if (sign === "+") return { op: "add", value, expr: `+${value}` };
  if (sign === "-") return { op: "add", value: -value, expr: `-${value}` };
  return null;
}

function request(method, path, token, body) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const headers = { Accept: "application/json" };
    if (token) headers["X-MaiJ-Token"] = token;
    const payload = body != null ? JSON.stringify(body) : null;
    if (payload) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }

    const req = https.request(
      `${MAIJ_BASE}${path}`,
      { method, headers, timeout: REQUEST_TIMEOUT_MS },
      (response) => {
        const status = Number(response.statusCode || 0);
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            settled = true;
            response.destroy();
            reject(new Error("maij_response_too_large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (settled) return;
          settled = true;
          const text = Buffer.concat(chunks).toString("utf8");
          if (status < 200 || status >= 300) {
            reject(new Error(`maij_http_${status}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error("maij_invalid_json"));
          }
        });
        response.on("error", (error) => {
          if (!settled) {
            settled = true;
            reject(error);
          }
        });
      }
    );

    req.on("timeout", () => req.destroy(new Error("maij_timeout")));
    req.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
    if (payload) req.write(payload);
    req.end();
  });
}

// 归一化机厅查询结果，给前端稳定字段
function normalizePlace(payload) {
  const games = Array.isArray(payload?.placeGames) ? payload.placeGames : [];
  const maimai = games.find((g) => /舞萌/.test(g?.game?.name || ""));
  const chunithm = games.find((g) => /中二/.test(g?.game?.name || ""));
  return {
    name: payload?.name || "",
    cardCount: Number(payload?.cardCount || 0),
    updateTime: payload?.updateTime || "",
    maimaiCount: Number(maimai?.cardCount || 0),
    chunithmCount: Number(chunithm?.cardCount || 0),
    announcements: Array.isArray(payload?.announcements)
      ? payload.announcements.map((a) => ({
          id: a?.id ?? a?.announcementId ?? null,
          content: String(a?.content || ""),
          expireTime: a?.expireTime || ""
        }))
      : []
  };
}

function normalizeCityCard(payload) {
  const updated = Array.isArray(payload?.updatedPlaces) ? payload.updatedPlaces : [];
  const nonUpdated = Array.isArray(payload?.nonUpdatedPlacesWithAnnouncements)
    ? payload.nonUpdatedPlacesWithAnnouncements
    : [];
  return {
    updatedPlaces: updated.map(normalizePlace),
    nonUpdatedPlacesWithAnnouncements: nonUpdated.map(normalizePlace)
  };
}

class MaijClient {
  constructor(token = "") {
    this.token = token;
  }
  setToken(token) {
    this.token = String(token || "");
  }
  ready() {
    return Boolean(this.token);
  }

  // GET /place/{city}/{place} — 单机厅查询
  async getPlace(placeName) {
    const data = await request("GET", `/place/${encodePlace(MAIJ_CITY)}/${encodePlace(placeName)}`, this.token);
    return normalizePlace(data);
  }

  // PUT /place/{city}/{place} — 增减 / 设置人数
  async updateCount(placeName, expr, uploaderId, uploaderGroupId) {
    const body = {
      updateExpression: expr,
      uploaderId: String(uploaderId || ""),
      uploaderGroupId: String(uploaderGroupId || "")
    };
    const data = await request(
      "PUT",
      `/place/${encodePlace(MAIJ_CITY)}/${encodePlace(placeName)}`,
      this.token,
      body
    );
    return normalizePlace(data);
  }

  // GET /city/{city}/card — 全市排行
  async getCityCard() {
    const data = await request("GET", `/city/${encodePlace(MAIJ_CITY)}/card`, this.token);
    return normalizeCityCard(data);
  }

  // POST /place/{city}/{place}/announcement — 发公告
  async addAnnouncement(placeName, content, uploaderId, uploaderGroupId) {
    const body = {
      content: String(content || "").slice(0, 200),
      uploaderId: String(uploaderId || ""),
      uploaderGroupId: String(uploaderGroupId || "")
    };
    const data = await request(
      "POST",
      `/place/${encodePlace(MAIJ_CITY)}/${encodePlace(placeName)}/announcement`,
      this.token,
      body
    );
    return data;
  }

  // POST /place/{city}/{place}/announcement/{id}/renewal — 续期
  async renewAnnouncement(placeName, announcementId) {
    const data = await request(
      "POST",
      `/place/${encodePlace(MAIJ_CITY)}/${encodePlace(placeName)}/announcement/${encodeURIComponent(announcementId)}/renewal`,
      this.token,
      {}
    );
    return data;
  }

  // GET /stat/{city}/{place} — 文本趋势数据
  async getStats(placeName) {
    const data = await request("GET", `/stat/${encodePlace(MAIJ_CITY)}/${encodePlace(placeName)}`, this.token);
    return {
      placeName: data?.placeName || placeName,
      data: Array.isArray(data?.data)
        ? data.data.map((item) => ({ time: item?.time || "", cnt: Number(item?.cnt || 0) }))
        : []
    };
  }
}

module.exports = { MaijClient, parseExpression, MAIJ_CITY };
