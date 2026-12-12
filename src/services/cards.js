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

function placeId(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== "string") return "";
  const id = value.trim();
  return /^[a-zA-Z0-9_-]{1,96}$/.test(id) && id !== "0" ? id : "";
}

function venueKey(name) {
  return String(name || "").trim().toLowerCase();
}

// Keep ambiguous records out of both name sync and the shared count cache.
// A generic "id" may refer to a card update rather than the venue itself.
function matchVenues(existing, records) {
  const local = new Map();
  const owners = new Map();
  const incoming = new Map();
  const conflicts = new Set();
  for (const item of existing) {
    const key = venueKey(item.name);
    if (local.has(key)) conflicts.add(key);
    local.set(key, item);
    const id = placeId(item.maijPlaceId);
    if (id && owners.has(id)) {
      conflicts.add(key);
      conflicts.add(owners.get(id));
    }
    if (id) owners.set(id, key);
  }

  for (const record of records) {
    if (typeof record?.name !== "string") continue;
    const key = venueKey(record.name);
    if (!key || (!local.has(key) && !isValidMaiJVenueName(key))) continue;
    const item = local.get(key);
    const previous = incoming.get(key);
    const id = placeId(record.maijPlaceId);
    const address = venueKey(record.address);
    if (id && owners.has(id) && owners.get(id) !== key) {
      conflicts.add(key);
      conflicts.add(owners.get(id));
    }
    if (id) owners.set(id, key);
    for (const other of [item, previous]) {
      if (!other) continue;
      if (id && other.maijPlaceId && placeId(other.maijPlaceId) !== id) conflicts.add(key);
      if (address && other.address && venueKey(other.address) !== address) conflicts.add(key);
    }
    incoming.set(key, {
      ...(previous?.hasCardData ? previous : record),
      name: previous?.name || record.name.trim(),
      maijPlaceId: id || previous?.maijPlaceId || "",
      address: address || previous?.address || ""
    });
  }

  const matches = [];
  const review = [];
  for (const [key, record] of incoming) {
    if (conflicts.has(key)) review.push(record.name);
    else matches.push({ record, item: local.get(key) });
  }
  return { matches, review };
}

// The city response may be partial. Existing IDs link comments to local metadata.
function planArcadeSync(existing, records, username) {
  const { matches, review } = matchVenues(existing, records);
  const links = new Map();
  const additions = [];
  for (const { record, item } of matches) {
    const { name, maijPlaceId } = record;
    if (item) {
      if (!item.maijPlaceId && maijPlaceId && item.kind !== "other") links.set(item, maijPlaceId);
      continue;
    }
    additions.push({
      ...(maijPlaceId ? { maijPlaceId } : {}),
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
  const arcades = existing.map(item => links.has(item) ? { ...item, maijPlaceId: links.get(item) } : item);
  return { arcades: arcades.concat(additions), linkedCount: links.size, review };
}

function mergeArcadeNames(existing, records, username) {
  return planArcadeSync(existing, records, username).arcades;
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

  function isFresh(entry) {
    return Boolean(entry && Date.now() - entry.cachedAt <= CARD_CACHE_TTL_MS);
  }

  function getCached(item) {
    const direct = cardCache.get(item.id);
    if (isFresh(direct) && venueKey(direct.placeName) === venueKey(item.name)) return direct;
    return null;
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
    return entry;
  }

  function extractPlaceRecords(value) {
    const records = [];
    const venueListKeys = new Set([
      "data", "result", "places", "place", "placelist", "items", "list",
      "arcades", "venues", "locations", "updatedplaces", "nonupdatedplaceswithannouncements"
    ]);
    function addRecord(node, fromVenueList = false) {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      const place = node.place && typeof node.place === "object" ? node.place : node;
      const rawName = place.name || place.placeName || place.place_name || place.arcadeName || place.shopName;
      const name = typeof rawName === "string" ? rawName.trim() : "";
      const hasCardData = Array.isArray(place.placeGames) || place.cardCount !== undefined;
      if (!name || (!fromVenueList && !hasCardData)) return;
      records.push({
        name, hasCardData, breakdown: extractCardBreakdown(place),
        maijPlaceId: placeId(place.placeId ?? place.place_id),
        address: typeof place.address === "string" ? place.address.trim() : ""
      });
    }
    function visit(node, depth = 0, fromVenueList = false) {
      if (!node || depth > 4) return;
      if (Array.isArray(node)) {
        node.forEach((item) => {
          if (fromVenueList) addRecord(item, true);
          else visit(item, depth + 1, false);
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

module.exports = { createCardService, parseCardUpdate, mergeArcadeNames, matchVenues, planArcadeSync, placeId };
