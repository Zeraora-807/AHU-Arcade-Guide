const crypto = require("node:crypto");
const https = require("https");
const zlib = require("zlib");
const {
  MAIJ_BASE_URL,
  MAIJ_CITY,
  CARD_QUERY_COOLDOWN_MS,
  CARD_CACHE_TTL_MS,
  readLocalConfig
} = require("../config");

function isValidMaiJVenueName(name) {
  const normalized = String(name || "").trim().toLowerCase();
  return normalized.length >= 2 && !new Set([
    "announcements", "placegames", "mai", "chu", "maimai", "chunithm", "舞萌", "中二节奏"
  ]).has(normalized);
}

// The city response may be partial. Existing IDs link comments to local metadata.
function mergeArcadeNames(existing, records, username) {
  const names = new Set(existing.map((item) => String(item.name || "").trim().toLowerCase()));
  const arcades = [...existing];
  for (const record of records) {
    const name = String(record.name || "").trim();
    const key = name.toLowerCase();
    if (!isValidMaiJVenueName(name) || names.has(key)) continue;
    names.add(key);
    arcades.push({
      id: `arcade-${crypto.randomUUID()}`,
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
      updatedBy: username,
      updatedAt: new Date().toISOString()
    });
  }
  return arcades;
}

function parseCardUpdate(body) {
  if (!["total", "mai", "chu"].includes(body?.type)) return null;
  const raw = body.count;
  if (typeof raw !== "number" && !(typeof raw === "string" && /^\d+$/.test(raw.trim()))) return null;
  const count = Number(raw);
  if (!Number.isSafeInteger(count) || count < 0 || count > 999) return null;
  return { type: body.type, count };
}

function createCardService({ cardCache, cardQueryAttempts }) {
  function cardCount(item) {
    return Number.isFinite(Number(item?.cardCount)) ? Number(item.cardCount) : -1;
  }

  function extractCardBreakdown(value) {
    const games = Array.isArray(value?.placeGames) ? value.placeGames : [];
    const findGame = (names) => games.find((entry) => {
      const gameNames = [
        entry?.game?.name,
        ...(Array.isArray(entry?.game?.aliases) ? entry.game.aliases.map((alias) => alias?.name) : [])
      ].map((name) => String(name || "").trim().toLowerCase());
      return gameNames.some((name) => names.includes(name));
    });
    const mai = findGame(["mai", "舞萌", "maimai"]);
    const chu = findGame(["chu", "中二节奏", "chunithm"]);
    return {
      maiCardCount: Number.isFinite(Number(mai?.cardCount)) ? Number(mai.cardCount) : 0,
      chuCardCount: Number.isFinite(Number(chu?.cardCount)) ? Number(chu.cardCount) : 0,
      cardCount: Number.isFinite(Number(value?.cardCount)) ? Number(value.cardCount) : 0
    };
  }

  async function fetchMaiJ(endpoint) {
    const token = process.env.MAIJ_TOKEN || readLocalConfig().maijToken || "";
    const requestUrl = `${MAIJ_BASE_URL}${endpoint}`;
    return new Promise((resolve) => {
      let settled = false;
      const request = https.get(requestUrl, {
        headers: { "Accept-Encoding": "gzip", ...(token ? { "X-MaiJ-Token": token } : {}) }
      }, (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > 512 * 1024) {
            settled = true;
            response.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (settled) return;
          settled = true;
          if (response.statusCode !== 200) {
            console.error("MaiJ request rejected", {
              endpoint,
              statusCode: response.statusCode,
              tokenConfigured: Boolean(token),
              body: Buffer.concat(chunks).toString("utf8").slice(0, 240)
            });
            return resolve(null);
          }
          try {
            const raw = Buffer.concat(chunks);
            const decoded = String(response.headers["content-encoding"] || "").includes("gzip")
              ? zlib.gunzipSync(raw).toString("utf8")
              : raw.toString("utf8");
            resolve(JSON.parse(decoded));
          } catch (error) {
            console.error("MaiJ response was not valid JSON", { endpoint, message: error.message });
            resolve(null);
          }
        });
        response.on("error", (error) => {
          if (!settled) { settled = true; console.error("MaiJ response stream failed", { endpoint, message: error.message }); resolve(null); }
        });
      });
      request.setTimeout(15000, () => {
        request.destroy();
        if (!settled) { settled = true; console.error("MaiJ request timed out", { endpoint }); resolve(null); }
      });
      request.on("error", (error) => {
        if (!settled) { settled = true; console.error("MaiJ request failed", { endpoint, message: error.message }); resolve(null); }
      });
    });
  }

  async function updateMaiJ(endpoint, payload) {
    const token = process.env.MAIJ_TOKEN || readLocalConfig().maijToken || "";
    const body = JSON.stringify(payload);
    return new Promise((resolve) => {
      let settled = false;
      const request = https.request(`${MAIJ_BASE_URL}${endpoint}`, {
        method: "PUT",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "Accept-Encoding": "gzip",
          ...(token ? { "X-MaiJ-Token": token } : {})
        }
      }, (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > 512 * 1024) {
            settled = true;
            response.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (settled) return;
          settled = true;
          if (response.statusCode < 200 || response.statusCode >= 300) {
            console.error("MaiJ card update rejected", {
              endpoint,
              statusCode: response.statusCode,
              tokenConfigured: Boolean(token),
              body: Buffer.concat(chunks).toString("utf8").slice(0, 240)
            });
            return resolve(null);
          }
          try {
            const raw = Buffer.concat(chunks);
            const decoded = String(response.headers["content-encoding"] || "").includes("gzip")
              ? zlib.gunzipSync(raw).toString("utf8")
              : raw.toString("utf8");
            resolve(JSON.parse(decoded));
          } catch (error) {
            console.error("MaiJ card update response was not valid JSON", { endpoint, message: error.message });
            resolve(null);
          }
        });
        response.on("error", () => { if (!settled) { settled = true; resolve(null); } });
      });
      request.setTimeout(15000, () => {
        request.destroy();
        if (!settled) { settled = true; resolve(null); }
      });
      request.on("error", () => { if (!settled) { settled = true; resolve(null); } });
      request.write(body);
      request.end();
    });
  }

  function withCardCache(items) {
    return items.map((item) => {
      const cached = getCached(item);
      return cached ? { ...item, ...cached.breakdown, cardUpdatedAt: cached.cachedAtIso, cardCached: true } : item;
    });
  }

  function cacheKeyForName(name) {
    return `name:${String(name || "").trim().toLowerCase()}`;
  }

  function isFresh(entry) {
    return Boolean(entry && Date.now() - entry.cachedAt <= CARD_CACHE_TTL_MS);
  }

  function getCached(item) {
    const direct = cardCache.get(item.id);
    if (isFresh(direct)) return direct;
    const byName = cardCache.get(cacheKeyForName(item.name));
    return isFresh(byName) ? byName : null;
  }

  function saveCardCache(item, breakdown) {
    const entry = {
      arcadeId: item.id || "",
      placeName: String(item.name || item.placeName || "").trim(),
      ...breakdown,
      breakdown,
      cachedAt: Date.now(),
      cachedAtIso: new Date().toISOString()
    };
    if (item.id) cardCache.set(item.id, entry);
    if (entry.placeName) cardCache.set(cacheKeyForName(entry.placeName), entry);
    return entry;
  }

  function extractPlaceRecords(value) {
    const records = [];
    const seen = new Set();
    const venueListKeys = new Set([
      "data", "result", "places", "place", "placelist", "items", "list",
      "arcades", "venues", "locations", "updatedplaces", "nonupdatedplaceswithannouncements"
    ]);
    function addRecord(node, fromVenueList = false) {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      const place = node.place && typeof node.place === "object" ? node.place : node;
      const name = String(place.name || place.placeName || place.place_name || place.arcadeName || place.shopName || "").trim();
      const hasCardData = Array.isArray(place.placeGames) || place.cardCount !== undefined;
      if (!name || (!fromVenueList && !hasCardData)) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      records.push({ name, hasCardData, breakdown: extractCardBreakdown(place) });
    }
    function visit(node, depth = 0, fromVenueList = false) {
      if (!node || depth > 4) return;
      if (Array.isArray(node)) {
        node.forEach((item) => {
          addRecord(item, fromVenueList);
          if (!fromVenueList) visit(item, depth + 1, false);
        });
        return;
      }
      if (typeof node !== "object") return;
      addRecord(node, fromVenueList);
      for (const [key, child] of Object.entries(node)) {
        if (venueListKeys.has(key.toLowerCase())) visit(child, depth + 1, true);
      }
    }
    visit(value);
    return records;
  }

  function latestCardCacheAt() {
    const values = [...cardCache.values()];
    return values.length ? new Date(Math.max(...values.map((entry) => entry.cachedAt))).toISOString() : null;
  }

  function nextCardQueryAt(userId, cooldownMs = CARD_QUERY_COOLDOWN_MS) {
    const last = cardQueryAttempts.get(userId) || 0;
    return last ? new Date(last + cooldownMs).toISOString() : null;
  }

  return {
    cardCount,
    extractCardBreakdown,
    fetchMaiJ,
    updateMaiJ,
    withCardCache,
    getCached,
    saveCardCache,
    extractPlaceRecords,
    latestCardCacheAt,
    nextCardQueryAt,
    cardCacheTtlMs: CARD_CACHE_TTL_MS,
    cardQueryCooldownMs: CARD_QUERY_COOLDOWN_MS,
    maijCity: MAIJ_CITY
  };
}

module.exports = { createCardService, parseCardUpdate, mergeArcadeNames };
