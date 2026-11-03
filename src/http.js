const crypto = require("crypto");

function securityHeaders(httpsOnly, extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-eval' https://unpkg.com https://api.map.baidu.com http://api.map.baidu.com https://*.baidu.com http://*.baidu.com; style-src 'self' 'unsafe-inline' https://unpkg.com https://api.map.baidu.com http://api.map.baidu.com https://*.baidu.com http://*.baidu.com; img-src 'self' data: https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://api.map.baidu.com http://api.map.baidu.com https://*.baidu.com http://*.baidu.com https://*.bdimg.com http://*.bdimg.com; connect-src 'self' https://api.map.baidu.com http://api.map.baidu.com https://*.baidu.com http://*.baidu.com; font-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
    ...(httpsOnly ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
    ...extra
  };
}

function send(res, status, body, httpsOnly, headers = {}) {
  res.writeHead(status, securityHeaders(httpsOnly, headers));
  res.end(body);
}

function json(res, status, payload, httpsOnly, headers = {}) {
  send(res, status, JSON.stringify(payload), httpsOnly, {
    "Content-Type": "application/json; charset=utf-8",
    ...headers
  });
}

function parseCookies(req) {
  const cookie = req.headers.cookie || "";
  const result = {};
  for (const item of cookie.split(";").filter(Boolean)) {
    const index = item.indexOf("=");
    const key = item.slice(0, index === -1 ? item.length : index).trim();
    if (!key) continue;
    const value = index === -1 ? "" : item.slice(index + 1).trim();
    try {
      result[decodeURIComponent(key)] = decodeURIComponent(value);
    } catch {
      // Ignore malformed cookies instead of failing the whole request.
    }
  }
  return result;
}

function collectBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        const error = new Error("payload_too_large");
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!failed) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

async function readJsonBody(req, fallback = {}) {
  const raw = await collectBody(req);
  if (!raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error("invalid_json");
    error.statusCode = 400;
    throw error;
  }
}

function safeEqualText(left, right) {
  const leftHash = crypto.createHash("sha256").update(String(left)).digest();
  const rightHash = crypto.createHash("sha256").update(String(right)).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

module.exports = {
  securityHeaders,
  send,
  json,
  parseCookies,
  collectBody,
  readJsonBody,
  safeEqualText
};
